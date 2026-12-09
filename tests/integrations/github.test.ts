import { describe, expect, it } from 'vitest';
import {
  GitHubClient,
  GitHubIntegrationError,
  encodeRepoPathSegments,
  parsePublicGitHubPrUrl,
  sanitizeRepoRelativePath,
} from '@/integrations/github/client';

describe('parsePublicGitHubPrUrl (SSRF protection)', () => {
  it('accepts valid public GitHub PR URLs', () => {
    const parsed = parsePublicGitHubPrUrl('https://github.com/vercel/next.js/pull/12345/');
    expect(parsed).toEqual({
      owner: 'vercel',
      repo: 'next.js',
      pullNumber: 12345,
      canonicalUrl: 'https://github.com/vercel/next.js/pull/12345',
    });
  });

  it('blocks SSRF attempts and dot-segment owner/repo paths (., ..)', () => {
    const malicious = [
      'http://github.com/a/b/pull/1',
      'https://169.254.169.254/latest/meta-data/',
      'https://127.0.0.1/owner/repo/pull/1',
      'https://user:pass@github.com/owner/repo/pull/1',
      'https://evil-github.com/owner/repo/pull/1',
      'https://github.com:8443/owner/repo/pull/1',
      'https://github.com/owner/repo/issues/1',
      'https://github.com/./repo/pull/1',
      'https://github.com/../repo/pull/1',
      'https://github.com/owner/./pull/1',
      'https://github.com/owner/../pull/1',
    ];

    for (const url of malicious) {
      expect(() => parsePublicGitHubPrUrl(url)).toThrow(GitHubIntegrationError);
    }
  });
});

describe('GitHubClient', () => {
  it('fetches PR metadata, changed files, encodes path segments, and decodes contents', async () => {
    const beforeB64 = Buffer.from('export const x = 1;\n', 'utf8').toString('base64');
    const afterB64 = Buffer.from('export const x = 2;\n', 'utf8').toString('base64');
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      requestedUrls.push(url);
      expect(init?.redirect).toBe('error');

      const headers = new Headers({
        'x-ratelimit-limit': '60',
        'x-ratelimit-remaining': '57',
        'x-ratelimit-reset': '1796800000',
      });

      if (url === 'https://api.github.com/repos/acme/app/pulls/7') {
        return new Response(
          JSON.stringify({
            title: 'Update x',
            state: 'open',
            html_url: 'https://github.com/acme/app/pull/7',
            base: { sha: 'aaaaaaa1111111' },
            head: { sha: 'bbbbbbb2222222' },
          }),
          { status: 200, headers },
        );
      }
      if (url === 'https://api.github.com/repos/acme/app/pulls/7/files?per_page=100') {
        return new Response(
          JSON.stringify([
            {
              filename: 'src/my folder/index file.ts',
              status: 'modified',
              patch: '@@ -1 +1 @@\n-export const x = 1;\n+export const x = 2;',
            },
          ]),
          { status: 200, headers },
        );
      }
      if (url.includes('/contents/src/my%20folder/index%20file.ts?ref=aaaaaaa1111111')) {
        return new Response(
          JSON.stringify({ type: 'file', size: 20, encoding: 'base64', content: beforeB64 }),
          { status: 200, headers },
        );
      }
      if (url.includes('/contents/src/my%20folder/index%20file.ts?ref=bbbbbbb2222222')) {
        return new Response(
          JSON.stringify({ type: 'file', size: 20, encoding: 'base64', content: afterB64 }),
          { status: 200, headers },
        );
      }
      return new Response('Not found', { status: 404, headers });
    };

    const client = new GitHubClient({ fetchImpl: mockFetch });
    const snapshot = await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/7');

    expect(snapshot.metadata.title).toBe('Update x');
    expect(snapshot.files).toHaveLength(1);
    expect(snapshot.files[0]?.beforeContent).toBe('export const x = 1;\n');
    expect(snapshot.files[0]?.afterContent).toBe('export const x = 2;\n');
    expect(snapshot.rateLimit.remaining).toBe(57);
    expect(snapshot.rateLimit.authenticated).toBe(false);
    expect(requestedUrls.some((u) => u.includes('/contents/src/my%20folder/index%20file.ts?ref='))).toBe(true);
  });

  it('rejects . and .. path traversal inside PR file paths and encodes safe path segments', async () => {
    expect(() => sanitizeRepoRelativePath('src/./a.ts')).toThrow(GitHubIntegrationError);
    expect(() => sanitizeRepoRelativePath('src/../a.ts')).toThrow(GitHubIntegrationError);
    expect(encodeRepoPathSegments('src/dir name/file#1.ts')).toBe('src/dir%20name/file%231.ts');

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/pulls/1')) {
        return new Response(
          JSON.stringify({
            title: 'Bad',
            state: 'open',
            base: { sha: 'aaaaaaa1' },
            head: { sha: 'bbbbbbb2' },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify([{ filename: '../../etc/passwd', status: 'added' }]),
        { status: 200 },
      );
    };

    const client = new GitHubClient({ fetchImpl: mockFetch });
    await expect(
      client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/1'),
    ).rejects.toMatchObject({
      code: 'GITHUB_INVALID_RESPONSE',
    });
  });

  it('caps changed files to at most 15 even if a higher maxFiles option is passed', async () => {
    const manyFiles = Array.from({ length: 20 }, (_, i) => ({
      filename: `src/file-${i}.ts`,
      status: 'added',
    }));

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/pulls/9')) {
        return new Response(
          JSON.stringify({
            title: 'Many files',
            state: 'open',
            base: { sha: 'aaaaaaa1' },
            head: { sha: 'bbbbbbb2' },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/pulls/9/files?per_page=100')) {
        return new Response(JSON.stringify(manyFiles), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          type: 'file',
          size: 10,
          encoding: 'base64',
          content: Buffer.from('const a=1;', 'utf8').toString('base64'),
        }),
        { status: 200 },
      );
    };

    const client = new GitHubClient({ fetchImpl: mockFetch, maxFiles: 40 });
    const snapshot = await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/9');
    expect(snapshot.files).toHaveLength(15);
    expect(snapshot.metadata.totalChangedFiles).toBe(20);
    expect(snapshot.metadata.truncatedFilesCount).toBe(5);
  });

  it('surfaces rate limit errors with safe guidance and no token leakage', async () => {
    const secretToken = 'ghp_super_secret_token_value_12345';
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1796800000' },
      });

    const client = new GitHubClient({ fetchImpl: mockFetch, token: secretToken });
    try {
      await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/1');
      expect.unreachable('Expected GitHubIntegrationError');
    } catch (err) {
      expect(err).toBeInstanceOf(GitHubIntegrationError);
      expect((err as GitHubIntegrationError).code).toBe('GITHUB_RATE_LIMITED');
      expect((err as GitHubIntegrationError).message).not.toContain(secretToken);
    }
  });
});

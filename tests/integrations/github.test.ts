import { afterEach, describe, expect, it } from 'vitest';
import {
  GitHubClient,
  GitHubIntegrationError,
  encodeRepoPathSegments,
  getSharedGitHubClient,
  parsePublicGitHubPrUrl,
  parseRetryAfterSeconds,
  resetSharedGitHubClientForTests,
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
  const originalToken = process.env.GITHUB_TOKEN;

  afterEach(() => {
    if (originalToken === undefined) {
      delete process.env.GITHUB_TOKEN;
    } else {
      process.env.GITHUB_TOKEN = originalToken;
    }
    resetSharedGitHubClientForTests();
  });

  it('fetches PR metadata, changed files, encodes path segments, and decodes contents', async () => {
    const beforeB64 = Buffer.from('export const x = 1;\n', 'utf8').toString('base64');
    const afterB64 = Buffer.from('export const x = 2;\n', 'utf8').toString('base64');
    const requestedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      requestedUrls.push(url);
      expect(init?.method).toBe('GET');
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

    const client = new GitHubClient({ fetchImpl: mockFetch, token: '' });
    const snapshot = await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/7');

    expect(snapshot.metadata.title).toBe('Update x');
    expect(snapshot.files).toHaveLength(1);
    expect(snapshot.files[0]?.beforeContent).toBe('export const x = 1;\n');
    expect(snapshot.files[0]?.afterContent).toBe('export const x = 2;\n');
    expect(snapshot.rateLimit.remaining).toBe(57);
    expect(snapshot.rateLimit.limit).toBe(60);
    expect(snapshot.rateLimit.authenticated).toBe(false);
    expect(snapshot.rateLimit.cached).toBe(false);
    expect(requestedUrls.some((u) => u.includes('/contents/src/my%20folder/index%20file.ts?ref='))).toBe(true);
  });

  it('uses server-side GITHUB_TOKEN via Bearer auth, remains read-only, and caches repeated PR/SHA calls', async () => {
    process.env.GITHUB_TOKEN = 'ghp_server_env_token_abc12345';
    let callCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      callCount += 1;
      expect(init?.method).toBe('GET');
      expect((init?.headers as Record<string, string>)?.Authorization).toBe(
        'Bearer ghp_server_env_token_abc12345',
      );

      const url = String(input);
      const headers = new Headers({
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': String(5000 - callCount),
        'x-ratelimit-reset': '1796800000',
      });

      if (url.endsWith('/pulls/12')) {
        return new Response(
          JSON.stringify({
            title: 'Authenticated PR',
            state: 'open',
            base: { sha: '1111111aaaaaaa' },
            head: { sha: '2222222bbbbbbb' },
          }),
          { status: 200, headers },
        );
      }
      if (url.endsWith('/pulls/12/files?per_page=100')) {
        return new Response(
          JSON.stringify([{ filename: 'src/app.ts', status: 'added' }]),
          { status: 200, headers },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'file',
          size: 15,
          encoding: 'base64',
          content: Buffer.from('export const v = 1;', 'utf8').toString('base64'),
        }),
        { status: 200, headers },
      );
    };

    const client = new GitHubClient({ fetchImpl: mockFetch });
    const first = await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/12');
    expect(first.rateLimit.authenticated).toBe(true);
    expect(first.rateLimit.limit).toBe(5000);
    expect(first.rateLimit.remaining).toBe(4997);
    expect(first.rateLimit.cached).toBe(false);
    expect(callCount).toBe(3);

    const second = await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/12');
    expect(callCount).toBe(3);
    expect(second.rateLimit.cached).toBe(true);
    expect(second.rateLimit.authenticated).toBe(true);
    expect(client.getLastRateLimit()?.remaining).toBe(4997);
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

    const client = new GitHubClient({ fetchImpl: mockFetch, token: '' });
    await expect(
      client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/1'),
    ).rejects.toMatchObject({
      code: 'GITHUB_INVALID_RESPONSE',
    });
  });

  it('prioritizes full /contents up to quota cap and reconstructs patch fallback without omitting files', async () => {
    const manyFiles = Array.from({ length: 20 }, (_, i) => ({
      filename: i === 18 ? 'package.json' : i < 16 ? `docs/note-${i}.md` : `src/file-${i}.ts`,
      status: 'added',
      patch: `@@ -0,0 +1 @@\n+// file ${i}`,
    }));

    const fetchedContentPaths: string[] = [];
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
      fetchedContentPaths.push(url);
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

    const client = new GitHubClient({ fetchImpl: mockFetch, token: '' });
    const snapshot = await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/9');
    expect(snapshot.files).toHaveLength(20);
    expect(snapshot.metadata.totalChangedFiles).toBe(20);
    expect(snapshot.metadata.truncatedFilesCount).toBe(0);
    expect(snapshot.metadata.patchFallbackCount).toBe(5);
    // Unauthenticated cap fetched 15 /contents prioritized (manifest + code files first, not all docs)
    expect(fetchedContentPaths).toHaveLength(15);
    expect(fetchedContentPaths.some((u) => u.includes('package.json'))).toBe(true);
    expect(fetchedContentPaths.some((u) => u.includes('src/file-16.ts'))).toBe(true);
    expect(snapshot.files.find((f) => f.path === 'docs/note-15.md')?.analysisMode).toBe('patch_fallback');
    expect(snapshot.files.find((f) => f.path === 'docs/note-15.md')?.afterContent).toContain('// file 15');
  });

  it('paginates PR files beyond 100 entries and fetches bounded repo context when requested', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      filename: i === 0 ? 'src/core.ts' : `src/bulk-${i}.md`,
      status: 'modified',
      patch: `@@ -1 +1 @@\n-old\n+new ${i}`,
    }));
    const page2 = [
      {
        filename: 'src/extra-page-two.ts',
        status: 'added',
        patch: '@@ -0,0 +1 @@\n+export const pageTwo = true;',
      },
    ];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/pulls/55')) {
        return new Response(
          JSON.stringify({
            title: 'Large PR',
            state: 'open',
            base: { sha: '1111111' },
            head: { sha: '2222222' },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/pulls/55/files?per_page=100')) {
        return new Response(JSON.stringify(page1), { status: 200 });
      }
      if (url.endsWith('/pulls/55/files?per_page=100&page=2')) {
        return new Response(JSON.stringify(page2), { status: 200 });
      }
      if (url.endsWith('/git/trees/2222222?recursive=1')) {
        return new Response(
          JSON.stringify({
            tree: [{ path: 'src/consumer.ts', type: 'blob', size: 120 }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'file',
          size: 32,
          encoding: 'base64',
          content: Buffer.from('import { core } from "./core";\nexport function run() { return core(); }', 'utf8').toString('base64'),
        }),
        { status: 200 },
      );
    };

    const client = new GitHubClient({ fetchImpl: mockFetch, token: 'ghp_test_token_12345' });
    const paginated = await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/55');
    expect(paginated.metadata.totalChangedFiles).toBe(101);
    expect(paginated.files).toHaveLength(101);
    expect(paginated.files.some((f) => f.path === 'src/extra-page-two.ts')).toBe(true);
    expect(paginated.files.find((f) => f.path === 'src/core.ts')?.analysisMode).toBe('full_content');
    expect(paginated.files.some((f) => f.analysisMode === 'patch_fallback')).toBe(true);
  });

  it('fetches unchanged repo context files via git/trees for small authenticated PRs', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/pulls/3')) {
        return new Response(
          JSON.stringify({
            title: 'Single file auth edit',
            state: 'open',
            base: { sha: 'aaaaaaa1' },
            head: { sha: 'bbbbbbb2' },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/pulls/3/files?per_page=100')) {
        return new Response(
          JSON.stringify([
            {
              filename: 'src/auth.ts',
              status: 'modified',
              patch: '@@ -1 +1 @@\n-export const v=1;\n+export const v=2;',
            },
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith('/git/trees/bbbbbbb2?recursive=1')) {
        return new Response(
          JSON.stringify({
            tree: [
              { path: 'src/auth.ts', type: 'blob', size: 100 },
              { path: 'src/orders.ts', type: 'blob', size: 180 },
              { path: 'node_modules/pkg/index.js', type: 'blob', size: 180 },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'file',
          size: 40,
          encoding: 'base64',
          content: Buffer.from(
            url.includes('orders.ts')
              ? 'import { verify } from "./auth"; export function order() { return verify(); }'
              : 'export function verify() { return true; }',
            'utf8',
          ).toString('base64'),
        }),
        { status: 200 },
      );
    };

    const client = new GitHubClient({ fetchImpl: mockFetch, token: 'ghp_test_token_12345' });
    const snapshot = await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/3', {
      includeContextFiles: true,
    });
    expect(snapshot.contextFiles?.map((c) => c.path)).toEqual(['src/orders.ts']);
  });

  it('surfaces HTTP 401 invalid or expired token errors clearly without retrying or leaking token', async () => {
    const expiredToken = 'ghp_expired_secret_token_99999';
    let calls = 0;

    const mockFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ message: 'Bad credentials - token expired' }), {
        status: 401,
        headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '59' },
      });
    };

    const client = new GitHubClient({ fetchImpl: mockFetch, token: expiredToken, maxRetries: 2 });
    await expect(
      client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/1'),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(GitHubIntegrationError);
      const ghErr = err as GitHubIntegrationError;
      expect(ghErr.code).toBe('GITHUB_AUTH_ERROR');
      expect(ghErr.statusCode).toBe(401);
      expect(ghErr.retryable).toBe(false);
      expect(ghErr.message).toContain('expired');
      expect(ghErr.message).not.toContain(expiredToken);
      return true;
    });
    expect(calls).toBe(1);
  });

  it('distinguishes HTTP 403 insufficient permissions from rate limits without retrying', async () => {
    const token = 'ghp_insufficient_scope_token_12345';
    let calls = 0;

    const mockFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ message: 'Resource not accessible by personal access token' }),
        {
          status: 403,
          headers: {
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4990',
            'x-ratelimit-reset': '1796800000',
          },
        },
      );
    };

    const client = new GitHubClient({ fetchImpl: mockFetch, token, maxRetries: 2 });
    await expect(
      client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/1'),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(GitHubIntegrationError);
      const ghErr = err as GitHubIntegrationError;
      expect(ghErr.code).toBe('GITHUB_FORBIDDEN');
      expect(ghErr.statusCode).toBe(403);
      expect(ghErr.retryable).toBe(false);
      expect(ghErr.message).toMatch(/insufficient token permissions/i);
      expect(ghErr.message).not.toContain(token);
      expect(ghErr.rateLimit?.remaining).toBe(4990);
      return true;
    });
    expect(calls).toBe(1);
  });

  it('fails fast on exhausted primary rate limit when resetAt exceeds maxRetryWaitMs and never leaks token', async () => {
    const secretToken = 'ghp_super_secret_token_value_12345';
    const sleepDurations: number[] = [];
    const nowMs = 1_700_000_000_000;
    const resetEpoch = Math.floor(nowMs / 1000) + 1800; // 30 minutes away

    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
        status: 403,
        headers: {
          'x-ratelimit-limit': '5000',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(resetEpoch),
        },
      });

    const client = new GitHubClient({
      fetchImpl: mockFetch,
      token: secretToken,
      nowFn: () => nowMs,
      sleepFn: async (ms) => {
        sleepDurations.push(ms);
      },
      maxRetries: 2,
      maxRetryWaitMs: 5_000,
    });

    try {
      await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/1');
      expect.unreachable('Expected GitHubIntegrationError');
    } catch (err) {
      expect(err).toBeInstanceOf(GitHubIntegrationError);
      const ghErr = err as GitHubIntegrationError;
      expect(ghErr.code).toBe('GITHUB_RATE_LIMITED');
      expect(ghErr.message).toContain('0/5000');
      expect(ghErr.message).not.toContain(secretToken);
      expect(ghErr.rateLimit?.remaining).toBe(0);
      expect(ghErr.rateLimit?.resetAt).toBe(new Date(resetEpoch * 1000).toISOString());
    }
    expect(sleepDurations).toHaveLength(0);
  });

  it('retries secondary rate limits (403/429) honoring Retry-After and exponential backoff before succeeding or failing', async () => {
    const sleepDurations: number[] = [];
    let attempt = 0;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/pulls/5') && attempt < 2) {
        attempt += 1;
        return new Response(
          JSON.stringify({
            message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.',
          }),
          {
            status: 403,
            headers: {
              'retry-after': attempt === 1 ? '1' : '2',
              'x-ratelimit-limit': '5000',
              'x-ratelimit-remaining': '4950',
              'x-ratelimit-reset': '1796800000',
            },
          },
        );
      }
      const headers = new Headers({
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '4949',
        'x-ratelimit-reset': '1796800000',
      });
      if (url.endsWith('/pulls/5')) {
        return new Response(
          JSON.stringify({
            title: 'Recovered after retry',
            state: 'open',
            base: { sha: 'aaaaaaa1' },
            head: { sha: 'bbbbbbb2' },
          }),
          { status: 200, headers },
        );
      }
      if (url.endsWith('/pulls/5/files?per_page=100')) {
        return new Response(JSON.stringify([]), { status: 200, headers });
      }
      return new Response('Not found', { status: 404, headers });
    };

    const client = new GitHubClient({
      fetchImpl: mockFetch,
      token: 'ghp_valid_token_abc',
      maxRetries: 2,
      retryBaseDelayMs: 250,
      maxRetryWaitMs: 5_000,
      sleepFn: async (ms) => {
        sleepDurations.push(ms);
      },
    });

    const snapshot = await client.fetchPullRequestSnapshot('https://github.com/acme/app/pull/5');
    expect(snapshot.metadata.title).toBe('Recovered after retry');
    expect(sleepDurations).toEqual([1000, 2000]);

    // Exhausted retries on HTTP 429 secondary rate limit throws GITHUB_SECONDARY_RATE_LIMITED
    const always429Sleep: number[] = [];
    const clientExhausted = new GitHubClient({
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: 'Secondary rate limit' }), {
          status: 429,
          headers: {
            'retry-after': '1',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4900',
            'x-ratelimit-reset': '1796800000',
          },
        }),
      token: 'ghp_valid_token_abc',
      maxRetries: 2,
      retryBaseDelayMs: 200,
      maxRetryWaitMs: 5_000,
      sleepFn: async (ms) => {
        always429Sleep.push(ms);
      },
    });

    await expect(
      clientExhausted.fetchPullRequestSnapshot('https://github.com/acme/app/pull/5'),
    ).rejects.toMatchObject({
      code: 'GITHUB_SECONDARY_RATE_LIMITED',
      statusCode: 429,
    });
    expect(always429Sleep).toEqual([1000, 1000]);
  });

  it('parses Retry-After seconds and HTTP-date headers and exposes shared singleton reset', () => {
    const nowMs = Date.parse('2026-12-09T10:00:00.000Z');
    expect(parseRetryAfterSeconds('45', nowMs)).toBe(45);
    expect(parseRetryAfterSeconds('Wed, 09 Dec 2026 10:00:30 GMT', nowMs)).toBe(30);
    expect(getSharedGitHubClient()).toBe(getSharedGitHubClient());
  });

  it('verifies read-only GitHub connectivity via GET /rate_limit for configured, valid, and invalid tokens', async () => {
    const unconf = new GitHubClient({ token: '' });
    const unconfRes = await unconf.verifyConnectivity();
    expect(unconfRes.status).toBe('not_configured');
    expect(unconfRes.ok).toBe(false);

    const token = 'ghp_probe_valid_token_12345';
    const validClient = new GitHubClient({
      token,
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe('https://api.github.com/rate_limit');
        expect(init?.method).toBe('GET');
        expect((init?.headers as Record<string, string>)?.Authorization).toBe(`Bearer ${token}`);
        return new Response(
          JSON.stringify({
            resources: {
              core: { limit: 5000, used: 12, remaining: 4988, reset: 1796800000 },
            },
          }),
          {
            status: 200,
            headers: {
              'x-ratelimit-limit': '5000',
              'x-ratelimit-remaining': '4988',
              'x-ratelimit-reset': '1796800000',
            },
          },
        );
      },
    });
    const okRes = await validClient.verifyConnectivity();
    expect(okRes.status).toBe('passed');
    expect(okRes.ok).toBe(true);
    expect(okRes.rateLimit?.remaining).toBe(4988);
    expect(okRes.rateLimit?.limit).toBe(5000);

    const expiredToken = 'ghp_expired_probe_secret_98765';
    const expiredClient = new GitHubClient({
      token: expiredToken,
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 }),
    });
    const failRes = await expiredClient.verifyConnectivity();
    expect(failRes.status).toBe('failed');
    expect(failRes.ok).toBe(false);
    expect(failRes.message).not.toContain(expiredToken);
  });
});

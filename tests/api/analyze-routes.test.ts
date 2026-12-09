import { afterEach, describe, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  handleAnalyzeDemo,
  handleAnalyzeGithub,
  handleAnalyzeUpload,
} from '@/lib/api/analyze-handlers';
import { GET as getSelfCheck } from '@/app/api/selfcheck/route';
import { GitHubClient } from '@/integrations/github/client';
import { OsvClient } from '@/integrations/osv/client';
import { RESOURCE_LIMITS } from '@/lib/limits';
import {
  ApiErrorEnvelopeSchema,
  EngineeringImpactReportSchema,
  SelfCheckResponseDataSchema,
  createSuccessEnvelopeSchema,
} from '@/lib/validation';

const ReportEnvelopeSchema = createSuccessEnvelopeSchema(EngineeringImpactReportSchema);
const SelfCheckEnvelopeSchema = createSuccessEnvelopeSchema(SelfCheckResponseDataSchema);

function createOfflineMockOsvClient(): Pick<OsvClient, 'queryBatch'> {
  return {
    queryBatch: async (queries) => ({
      status: 'complete',
      cachedCount: 0,
      liveQueriedCount: queries.length,
      degraded: false,
      results: queries.map((query) => ({
        query,
        vulnerabilities:
          query.name === 'lodash'
            ? [
                {
                  id: 'GHSA-35jh-r3h4-6jhm',
                  aliases: ['CVE-2021-23337'],
                  severity: 'high',
                  summary: 'Command Injection in lodash',
                  fixedVersions: ['4.17.21'],
                  references: ['https://github.com/advisories/GHSA-35jh-r3h4-6jhm'],
                },
              ]
            : [],
      })),
    }),
  };
}

describe('Analyze & SelfCheck API Routes (Fully Offline)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs controlled demo scenario live through unified pipeline without real network fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Unexpected real network fetch during offline test');
    });

    const req = new Request('http://localhost/api/analyze/demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenarioId: 'polyglot-auth-billing-change',
        includeAiExplanation: false,
      }),
    });

    const res = await handleAnalyzeDemo(req, {
      osvClient: createOfflineMockOsvClient(),
    });
    expect(res.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();

    const json = ReportEnvelopeSchema.parse(await res.json());
    expect(json.data.sourceType).toBe('demo_fixture');
    expect(json.data.dependencies.status).toBe('complete');
    expect(json.data.dependencies.vulnerabilities[0]?.osvId).toBe('GHSA-35jh-r3h4-6jhm');
    expect(json.data.diff.files.length).toBeGreaterThanOrEqual(3);
    expect(json.data.impact.affectedModulesCount).toBeGreaterThanOrEqual(2);
    expect(json.data.security.secretsRedactedCount).toBeGreaterThanOrEqual(1);
    expect(json.data.security.findings.some((f) => f.category === 'command_injection')).toBe(true);
    expect(json.meta.stageDurationsMs?.dependencyAnalysisMs).toBeGreaterThanOrEqual(0);
  });

  it('analyzes JSON dual-snippet and zip multipart uploads and enforces 4 MB cap', async () => {
    const mockOsv = createOfflineMockOsvClient();

    const snippetReq = new Request('http://localhost/api/analyze/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectName: 'snippet-check',
        inputMode: 'snippet',
        includeAiExplanation: false,
        beforeFiles: [
          { path: 'math.ts', content: 'export function add(a: number, b: number) { return a + b; }' },
        ],
        afterFiles: [
          {
            path: 'math.ts',
            content: 'export function add(a: number, b: number) { return a + b + 1; }',
          },
        ],
      }),
    });

    const snippetRes = await handleAnalyzeUpload(snippetReq, { osvClient: mockOsv });
    expect(snippetRes.status).toBe(200);
    const snippetJson = ReportEnvelopeSchema.parse(await snippetRes.json());
    expect(snippetJson.data.sourceType).toBe('snippet');
    expect(snippetJson.data.diff.files[0]?.changedFunctions).toContain('add');

    const beforeZip = zipSync({ 'a.py': strToU8('def run():\n    return 1\n') });
    const afterZip = zipSync({
      'a.py': strToU8('import subprocess\ndef run():\n    subprocess.run("id", shell=True)\n'),
    });
    const form = new FormData();
    form.set('projectName', 'zip-test');
    form.set('includeAiExplanation', 'false');
    form.set(
      'beforeArchive',
      new File([new Uint8Array(beforeZip)], 'before.zip', { type: 'application/zip' }),
    );
    form.set(
      'afterArchive',
      new File([new Uint8Array(afterZip)], 'after.zip', { type: 'application/zip' }),
    );

    const zipRes = await handleAnalyzeUpload(
      new Request('http://localhost/api/analyze/upload', { method: 'POST', body: form }),
      { osvClient: mockOsv },
    );
    expect(zipRes.status).toBe(200);
    const zipJson = ReportEnvelopeSchema.parse(await zipRes.json());
    expect(zipJson.data.security.findings.some((f) => f.category === 'command_injection')).toBe(true);

    const oversizedReq = new Request('http://localhost/api/analyze/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'content-length': String(RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES + 10),
      },
      body: JSON.stringify({ beforeFiles: [], afterFiles: [] }),
    });
    const oversizedRes = await handleAnalyzeUpload(oversizedReq, { osvClient: mockOsv });
    expect(oversizedRes.status).toBe(413);
  });

  it('blocks SSRF GitHub URLs at the API boundary without network calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Unexpected real network fetch during SSRF test');
    });

    const req = new Request('http://localhost/api/analyze/github', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prUrl: 'https://169.254.169.254/latest/meta-data/' }),
    });
    const res = await handleAnalyzeGithub(req, { osvClient: createOfflineMockOsvClient() });
    expect(res.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();

    const body = (await res.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('SSRF_BLOCKED');
  });

  it('analyzes authenticated PR snapshots and surfaces quota, auth, permission, and rate-limit errors cleanly', async () => {
    const secretToken = 'ghp_secret_route_token_987654';
    const resetEpoch = 1796800000;
    const expectedResetIso = new Date(resetEpoch * 1000).toISOString();

    const okGithubClient = new GitHubClient({
      token: secretToken,
      fetchImpl: async (input, init) => {
        expect(init?.method).toBe('GET');
        expect((init?.headers as Record<string, string>)?.Authorization).toBe(
          `Bearer ${secretToken}`,
        );
        const url = String(input);
        const headers = new Headers({
          'x-ratelimit-limit': '5000',
          'x-ratelimit-remaining': '4988',
          'x-ratelimit-reset': String(resetEpoch),
        });
        if (url.endsWith('/pulls/42')) {
          return new Response(
            JSON.stringify({
              title: 'Auth PR',
              state: 'open',
              base: { sha: 'aaaaaaa1' },
              head: { sha: 'bbbbbbb2' },
            }),
            { status: 200, headers },
          );
        }
        if (url.endsWith('/pulls/42/files?per_page=100')) {
          return new Response(
            JSON.stringify([{ filename: 'src/util.ts', status: 'modified' }]),
            { status: 200, headers },
          );
        }
        if (url.includes('ref=aaaaaaa1')) {
          return new Response(
            JSON.stringify({
              type: 'file',
              size: 30,
              encoding: 'base64',
              content: Buffer.from('export function calc(x: number) { return x; }\n').toString('base64'),
            }),
            { status: 200, headers },
          );
        }
        return new Response(
          JSON.stringify({
            type: 'file',
            size: 35,
            encoding: 'base64',
            content: Buffer.from('export function calc(x: number) { return x * 2; }\n').toString('base64'),
          }),
          { status: 200, headers },
        );
      },
    });

    const okRes = await handleAnalyzeGithub(
      new Request('http://localhost/api/analyze/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prUrl: 'https://github.com/acme/repo/pull/42',
          includeAiExplanation: false,
        }),
      }),
      { githubClient: okGithubClient, osvClient: createOfflineMockOsvClient() },
    );
    expect(okRes.status).toBe(200);
    const okText = await okRes.text();
    expect(okText).not.toContain(secretToken);
    const okJson = ReportEnvelopeSchema.parse(JSON.parse(okText));
    expect(okJson.data.sourceType).toBe('github_pr');
    expect(okJson.meta.githubRateLimit).toMatchObject({
      authenticated: true,
      limit: 5000,
      remaining: 4988,
      resetAt: expectedResetIso,
    });

    // 401 Invalid / expired token
    const invalidTokenClient = new GitHubClient({
      token: secretToken,
      maxRetries: 0,
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 }),
    });
    const authRes = await handleAnalyzeGithub(
      new Request('http://localhost/api/analyze/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prUrl: 'https://github.com/acme/repo/pull/42' }),
      }),
      { githubClient: invalidTokenClient, osvClient: createOfflineMockOsvClient() },
    );
    expect(authRes.status).toBe(401);
    const authJson = ApiErrorEnvelopeSchema.parse(await authRes.json());
    expect(authJson.error.code).toBe('GITHUB_AUTH_ERROR');
    expect(JSON.stringify(authJson)).not.toContain(secretToken);

    // 403 Insufficient permissions
    const forbiddenClient = new GitHubClient({
      token: secretToken,
      maxRetries: 0,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ message: 'Resource not accessible by personal access token' }),
          {
            status: 403,
            headers: {
              'x-ratelimit-limit': '5000',
              'x-ratelimit-remaining': '4980',
              'x-ratelimit-reset': String(resetEpoch),
            },
          },
        ),
    });
    const forbiddenRes = await handleAnalyzeGithub(
      new Request('http://localhost/api/analyze/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prUrl: 'https://github.com/acme/repo/pull/42' }),
      }),
      { githubClient: forbiddenClient, osvClient: createOfflineMockOsvClient() },
    );
    expect(forbiddenRes.status).toBe(403);
    const forbiddenJson = ApiErrorEnvelopeSchema.parse(await forbiddenRes.json());
    expect(forbiddenJson.error.code).toBe('GITHUB_FORBIDDEN');
    expect(forbiddenJson.meta.githubRateLimit?.remaining).toBe(4980);

    // 403 Primary rate limit exhausted -> 429 GITHUB_RATE_LIMITED
    const primaryLimitClient = new GitHubClient({
      token: secretToken,
      maxRetries: 0,
      fetchImpl: async () =>
        new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: {
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(resetEpoch),
          },
        }),
    });
    const primaryRes = await handleAnalyzeGithub(
      new Request('http://localhost/api/analyze/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prUrl: 'https://github.com/acme/repo/pull/42' }),
      }),
      { githubClient: primaryLimitClient, osvClient: createOfflineMockOsvClient() },
    );
    expect(primaryRes.status).toBe(429);
    const primaryJson = ApiErrorEnvelopeSchema.parse(await primaryRes.json());
    expect(primaryJson.error.code).toBe('GITHUB_RATE_LIMITED');
    expect(primaryJson.meta.githubRateLimit?.remaining).toBe(0);
    expect(primaryJson.meta.githubRateLimit?.resetAt).toBe(expectedResetIso);

    // 429 Secondary rate limit with Retry-After exceeding wait budget -> 429 GITHUB_SECONDARY_RATE_LIMITED
    const secondaryLimitClient = new GitHubClient({
      token: secretToken,
      maxRetryWaitMs: 1_000,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }),
          {
            status: 429,
            headers: {
              'retry-after': '120',
              'x-ratelimit-limit': '5000',
              'x-ratelimit-remaining': '4950',
              'x-ratelimit-reset': String(resetEpoch),
            },
          },
        ),
    });
    const secondaryRes = await handleAnalyzeGithub(
      new Request('http://localhost/api/analyze/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prUrl: 'https://github.com/acme/repo/pull/42' }),
      }),
      { githubClient: secondaryLimitClient, osvClient: createOfflineMockOsvClient() },
    );
    expect(secondaryRes.status).toBe(429);
    expect(secondaryRes.headers.get('retry-after')).toBe('120');
    const secondaryJson = ApiErrorEnvelopeSchema.parse(await secondaryRes.json());
    expect(secondaryJson.error.code).toBe('GITHUB_SECONDARY_RATE_LIMITED');
    expect(secondaryJson.meta.githubRateLimit?.retryAfterSeconds).toBe(120);
  });

  it('returns genuine SelfCheck status from build-time manifest, live connectivity, and E2E toggles', async () => {
    const res = await getSelfCheck(new Request('http://localhost/api/selfcheck'));
    expect(res.status).toBe(200);
    const json = SelfCheckEnvelopeSchema.parse(await res.json());
    expect(json.data.criteria.length).toBe(6);

    const liveRes = await getSelfCheck(new Request('http://localhost/api/selfcheck?verify=live'));
    expect(liveRes.status).toBe(200);
    const liveJson = SelfCheckEnvelopeSchema.parse(await liveRes.json());
    const secChecks = liveJson.data.criteria.find((c) => c.criterion === 'B. Security')?.checks ?? [];
    expect(secChecks.some((c) => c.id === 'gemini-connectivity')).toBe(true);
    expect(secChecks.some((c) => c.id === 'github-connectivity')).toBe(true);
    expect(secChecks.some((c) => c.id === 'rate-limit-readiness')).toBe(true);

    const e2eRes = await getSelfCheck(new Request('http://localhost/api/selfcheck?verify=e2e'));
    expect(e2eRes.status).toBe(200);
    const e2eJson = SelfCheckEnvelopeSchema.parse(await e2eRes.json());
    const testChecks = e2eJson.data.criteria.find((c) => c.criterion === 'D. Testing')?.checks ?? [];
    expect(testChecks.some((c) => c.id === 'e2e-gemini-generation')).toBe(true);
    expect(testChecks.some((c) => c.id === 'e2e-github-pr-retrieval')).toBe(true);
    expect(testChecks.some((c) => c.id === 'e2e-pipeline-and-evidence')).toBe(true);
  });

  it('rejects malformed JSON, empty snapshots, corrupted archives, and oversized single files cleanly', async () => {
    const mockOsv = createOfflineMockOsvClient();

    const badJsonUpload = await handleAnalyzeUpload(
      new Request('http://localhost/api/analyze/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{broken-json',
      }),
      { osvClient: mockOsv },
    );
    expect(badJsonUpload.status).toBe(400);

    const emptyUpload = await handleAnalyzeUpload(
      new Request('http://localhost/api/analyze/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beforeFiles: [], afterFiles: [] }),
      }),
      { osvClient: mockOsv },
    );
    expect(emptyUpload.status).toBe(400);

    const oversizedSingleFile = await handleAnalyzeUpload(
      new Request('http://localhost/api/analyze/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beforeFiles: [],
          afterFiles: [{ path: 'big.ts', content: 'x'.repeat(RESOURCE_LIMITS.MAX_SINGLE_FILE_BYTES + 1) }],
        }),
      }),
      { osvClient: mockOsv },
    );
    expect(oversizedSingleFile.status).toBe(413);

    const badZipForm = new FormData();
    badZipForm.set(
      'afterArchive',
      new File([new Uint8Array([9, 8, 7, 6])], 'corrupt.zip', { type: 'application/zip' }),
    );
    const corruptZipRes = await handleAnalyzeUpload(
      new Request('http://localhost/api/analyze/upload', { method: 'POST', body: badZipForm }),
      { osvClient: mockOsv },
    );
    expect(corruptZipRes.status).toBe(400);
    const corruptBody = ApiErrorEnvelopeSchema.parse(await corruptZipRes.json());
    expect(corruptBody.error.code).toBe('ARCHIVE_UNSAFE');

    const badDemoJson = await handleAnalyzeDemo(
      new Request('http://localhost/api/analyze/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid',
      }),
      { osvClient: mockOsv },
    );
    expect(badDemoJson.status).toBe(400);

    const badGithubJson = await handleAnalyzeGithub(
      new Request('http://localhost/api/analyze/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid',
      }),
      { osvClient: mockOsv },
    );
    expect(badGithubJson.status).toBe(400);
  });
});

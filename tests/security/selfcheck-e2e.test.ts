import { afterEach, describe, expect, it } from 'vitest';
import {
  buildSelfCheckReport,
  buildSelfCheckReportAsync,
  resetSelfCheckCacheForTests,
} from '@/engines/selfcheck';
import { GeminiClient } from '@/integrations/gemini/client';
import { GitHubClient, resetSharedGitHubClientForTests } from '@/integrations/github/client';
import { OsvClient } from '@/integrations/osv/client';

function getTestingChecks(report: ReturnType<typeof buildSelfCheckReport>) {
  const testing = report.criteria.find((c) => c.criterion === 'D. Testing');
  expect(testing).toBeDefined();
  return new Map(testing!.checks.map((c) => [c.id, c]));
}

function getSecurityChecks(report: ReturnType<typeof buildSelfCheckReport>) {
  const security = report.criteria.find((c) => c.criterion === 'B. Security');
  expect(security).toBeDefined();
  return new Map(security!.checks.map((c) => [c.id, c]));
}

function createOfflineOsvMock(): Pick<OsvClient, 'queryBatch'> {
  return {
    queryBatch: async (queries) => ({
      status: 'complete',
      cachedCount: 0,
      liveQueriedCount: queries.length,
      degraded: false,
      results: queries.map((q) => ({ query: q, vulnerabilities: [] })),
    }),
  };
}

function createControlledPrGithubClient(token: string) {
  return new GitHubClient({
    token,
    fetchImpl: async (input) => {
      const url = String(input);
      const headers = new Headers({
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '4995',
        'x-ratelimit-reset': '1796800000',
      });

      if (url.endsWith('/pulls/1')) {
        return new Response(
          JSON.stringify({
            title: 'Controlled E2E test PR',
            state: 'open',
            base: { sha: 'aaaaaaa1111111' },
            head: { sha: 'bbbbbbb2222222' },
          }),
          { status: 200, headers },
        );
      }
      if (url.endsWith('/pulls/1/files?per_page=100')) {
        return new Response(
          JSON.stringify([{ filename: 'src/auth.ts', status: 'modified' }]),
          { status: 200, headers },
        );
      }
      if (url.includes('ref=aaaaaaa1111111')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            size: 64,
            encoding: 'base64',
            content: Buffer.from(
              'export function verify(token: string) { return token.length > 5; }\n',
            ).toString('base64'),
          }),
          { status: 200, headers },
        );
      }
      if (url.includes('ref=bbbbbbb2222222')) {
        return new Response(
          JSON.stringify({
            type: 'file',
            size: 80,
            encoding: 'base64',
            content: Buffer.from(
              'export function verify(token: string) { return token.startsWith("v2_"); }\n',
            ).toString('base64'),
          }),
          { status: 200, headers },
        );
      }
      return new Response('Not found', { status: 404, headers });
    },
  });
}

describe('SelfCheck End-to-End Integration Readiness', () => {
  afterEach(() => {
    resetSelfCheckCacheForTests();
    resetSharedGitHubClientForTests();
  });

  it('shows not_configured when creds are missing and keeps E2E checks not_tested even after connectivity probes pass', async () => {
    const unconfigured = buildSelfCheckReport({});
    const unconfTesting = getTestingChecks(unconfigured);
    expect(unconfTesting.get('e2e-gemini-generation')?.status).toBe('not_configured');
    expect(unconfTesting.get('e2e-github-pr-retrieval')?.status).toBe('not_configured');
    expect(unconfTesting.get('e2e-pipeline-and-evidence')?.status).toBe('not_configured');

    const geminiKey = 'AIzaTestConnectivityOnly123';
    const githubToken = 'ghp_test_connectivity_only_123';

    const afterConnectivityOnly = await buildSelfCheckReportAsync({
      verifyLive: true,
      verifyE2E: false,
      rawEnv: {
        GEMINI_API_KEY: geminiKey,
        GEMINI_MODEL: 'gemini-explicit-model',
        GITHUB_TOKEN: githubToken,
      },
      geminiClient: new GeminiClient({
        apiKey: geminiKey,
        model: 'gemini-explicit-model',
        getModelImpl: async ({ model }) => ({ name: `models/${model}` }),
      }),
      githubClient: new GitHubClient({
        token: githubToken,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              resources: {
                core: { limit: 5000, used: 1, remaining: 4999, reset: 1796800000 },
              },
            }),
            { status: 200 },
          ),
      }),
    });

    const secChecks = getSecurityChecks(afterConnectivityOnly);
    const testingChecks = getTestingChecks(afterConnectivityOnly);

    // Connectivity checks pass, while E2E checks strictly remain NOT TESTED until E2E runs
    expect(secChecks.get('gemini-connectivity')?.status).toBe('passed');
    expect(secChecks.get('github-connectivity')?.status).toBe('passed');
    expect(testingChecks.get('e2e-gemini-generation')?.status).toBe('not_tested');
    expect(testingChecks.get('e2e-github-pr-retrieval')?.status).toBe('not_tested');
    expect(testingChecks.get('e2e-pipeline-and-evidence')?.status).toBe('not_tested');
  });

  it('verifies full 5-step E2E readiness (GitHub PR -> Pipeline -> Gemini JSON -> Evidence -> Grounded Report)', async () => {
    const geminiKey = 'AIzaE2ETestKey999';
    const githubToken = 'ghp_e2e_test_token_999';

    const report = await buildSelfCheckReportAsync({
      verifyLive: false,
      verifyE2E: true,
      prUrl: 'https://github.com/octocat/Hello-World/pull/1',
      rawEnv: {
        GEMINI_API_KEY: geminiKey,
        GEMINI_MODEL: 'gemini-explicit-model',
        GITHUB_TOKEN: githubToken,
      },
      geminiClient: new GeminiClient({
        apiKey: geminiKey,
        model: 'gemini-explicit-model',
        generateContentImpl: async () => ({
          text: JSON.stringify({
            changeSummary: 'verify() now enforces v2_ prefix.',
            impactExplanations: [
              {
                title: 'verify behavior tightened',
                affectedFile: 'src/auth.ts',
                affectedSymbol: 'verify',
                rationale: 'Tokens without v2_ prefix are rejected.',
                confidence: 'high',
              },
            ],
            securityExplanation: 'No secrets detected in diff.',
            regressionTests: [
              {
                title: 'Verify v2_ prefix enforcement',
                targetFile: 'src/auth.ts',
                targetSymbol: 'verify',
                priority: 'high',
                rationale: 'Confirms legacy tokens are rejected.',
              },
            ],
            improvements: ['Add unit tests for malformed token strings.'],
          }),
        }),
      }),
      githubClient: createControlledPrGithubClient(githubToken),
      osvClient: createOfflineOsvMock(),
    });

    const secChecks = getSecurityChecks(report);
    const testingChecks = getTestingChecks(report);

    // Connectivity check (verifyLive was false) remains separate from E2E check!
    expect(secChecks.get('gemini-connectivity')?.status).toBe('needs_attention');

    // All 5 E2E steps pass cleanly with grounded evidence
    expect(testingChecks.get('e2e-gemini-generation')?.status).toBe('passed');
    expect(testingChecks.get('e2e-github-pr-retrieval')?.status).toBe('passed');
    expect(testingChecks.get('e2e-pipeline-and-evidence')?.status).toBe('passed');
    expect(testingChecks.get('e2e-pipeline-and-evidence')?.details).toContain('octocat/Hello-World#1');
    expect(JSON.stringify(report)).not.toContain(geminiKey);
    expect(JSON.stringify(report)).not.toContain(githubToken);
  });

  it('reports FAILED accurately when GitHub PR retrieval fails or Gemini structured output fails', async () => {
    const geminiKey = 'AIzaE2EFailingTest999';
    const githubToken = 'ghp_e2e_failing_token_999';

    const report = await buildSelfCheckReportAsync({
      verifyE2E: true,
      rawEnv: {
        GEMINI_API_KEY: geminiKey,
        GEMINI_MODEL: 'gemini-explicit-model',
        GITHUB_TOKEN: githubToken,
      },
      geminiClient: new GeminiClient({
        apiKey: geminiKey,
        model: 'gemini-explicit-model',
        generateContentImpl: async () => ({
          text: '{ invalid json output }',
        }),
      }),
      githubClient: new GitHubClient({
        token: githubToken,
        maxRetries: 0,
        fetchImpl: async () =>
          new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 }),
      }),
      osvClient: createOfflineOsvMock(),
    });

    const testingChecks = getTestingChecks(report);
    expect(testingChecks.get('e2e-github-pr-retrieval')?.status).toBe('failed');
    expect(testingChecks.get('e2e-gemini-generation')?.status).toBe('failed');
    expect(testingChecks.get('e2e-pipeline-and-evidence')?.status).toBe('failed');
    expect(report.overallReadiness).toBe('incomplete');
    expect(JSON.stringify(report)).not.toContain(geminiKey);
    expect(JSON.stringify(report)).not.toContain(githubToken);
  });
});

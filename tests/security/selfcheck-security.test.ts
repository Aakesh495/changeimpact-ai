import { afterEach, describe, expect, it } from 'vitest';
import {
  buildSelfCheckReport,
  buildSelfCheckReportAsync,
  resetSelfCheckCacheForTests,
} from '@/engines/selfcheck';
import { GeminiClient } from '@/integrations/gemini/client';
import { GitHubClient, resetSharedGitHubClientForTests } from '@/integrations/github/client';

function getSecurityCheckMap(report: ReturnType<typeof buildSelfCheckReport>) {
  const secGroup = report.criteria.find((c) => c.criterion === 'B. Security');
  expect(secGroup).toBeDefined();
  return new Map(secGroup!.checks.map((c) => [c.id, c]));
}

describe('SelfCheck Security & API Readiness Verification', () => {
  afterEach(() => {
    resetSelfCheckCacheForTests();
    resetSharedGitHubClientForTests();
  });

  it('reports not_configured and needs_attention when Gemini and GitHub credentials are absent', () => {
    const report = buildSelfCheckReport({});
    const checks = getSecurityCheckMap(report);

    expect(checks.get('server-only-keys')?.status).toBe('passed');
    expect(checks.get('gemini-env-readiness')?.status).toBe('not_configured');
    expect(checks.get('gemini-connectivity')?.status).toBe('not_configured');
    expect(checks.get('github-token-readiness')?.status).toBe('not_configured');
    expect(checks.get('github-connectivity')?.status).toBe('not_configured');
    expect(checks.get('rate-limit-readiness')?.status).toBe('needs_attention');
    expect(report.overallReadiness).toBe('attention_required');
  });

  it('never marks APIs as connected merely because keys exist before live probe runs', () => {
    const report = buildSelfCheckReport({
      GEMINI_API_KEY: 'AIzaTestFakeKeyOnly',
      GEMINI_MODEL: 'gemini-explicit-model',
      GITHUB_TOKEN: 'ghp_test_token_only',
    });
    const checks = getSecurityCheckMap(report);

    expect(checks.get('gemini-env-readiness')?.status).toBe('passed');
    expect(checks.get('github-token-readiness')?.status).toBe('passed');
    expect(checks.get('gemini-connectivity')?.status).toBe('needs_attention');
    expect(checks.get('github-connectivity')?.status).toBe('needs_attention');
    expect(checks.get('rate-limit-readiness')?.status).toBe('needs_attention');
    expect(JSON.stringify(report)).not.toContain('AIzaTestFakeKeyOnly');
    expect(JSON.stringify(report)).not.toContain('ghp_test_token_only');
  });

  it('verifies live connectivity safely with minimal probes and marks all checks passed when healthy', async () => {
    const geminiKey = 'AIzaHealthyFakeKey12345';
    const githubToken = 'ghp_healthy_fake_token_12345';

    const report = await buildSelfCheckReportAsync({
      verifyLive: true,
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
                core: { limit: 5000, used: 10, remaining: 4990, reset: 1796800000 },
              },
            }),
            { status: 200 },
          ),
      }),
    });

    const checks = getSecurityCheckMap(report);
    expect(checks.get('server-only-keys')?.status).toBe('passed');
    expect(checks.get('gemini-env-readiness')?.status).toBe('passed');
    expect(checks.get('gemini-connectivity')?.status).toBe('passed');
    expect(checks.get('github-token-readiness')?.status).toBe('passed');
    expect(checks.get('github-connectivity')?.status).toBe('passed');
    expect(checks.get('rate-limit-readiness')?.status).toBe('passed');
    expect(JSON.stringify(report)).not.toContain(geminiKey);
    expect(JSON.stringify(report)).not.toContain(githubToken);
  });

  it('marks connectivity checks failed when invalid credentials are probed and flags NEXT_PUBLIC_ leaks', async () => {
    const badGemini = 'AIzaInvalidGeminiSecret99';
    const badGithub = 'ghp_invalid_github_secret_99';

    const report = await buildSelfCheckReportAsync({
      verifyLive: true,
      rawEnv: {
        GEMINI_API_KEY: badGemini,
        GEMINI_MODEL: 'gemini-explicit-model',
        GITHUB_TOKEN: badGithub,
        NEXT_PUBLIC_GEMINI_API_KEY: 'exposed_public_value',
      },
      geminiClient: new GeminiClient({
        apiKey: badGemini,
        model: 'gemini-explicit-model',
        getModelImpl: async () => {
          const err = new Error(`Invalid key ${badGemini}`) as Error & { status?: number };
          err.status = 401;
          throw err;
        },
      }),
      githubClient: new GitHubClient({
        token: badGithub,
        fetchImpl: async () =>
          new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 }),
      }),
    });

    const checks = getSecurityCheckMap(report);
    expect(checks.get('server-only-keys')?.status).toBe('failed');
    expect(checks.get('gemini-connectivity')?.status).toBe('failed');
    expect(checks.get('github-connectivity')?.status).toBe('failed');
    expect(report.overallReadiness).toBe('incomplete');
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(badGemini);
    expect(serialized).not.toContain(badGithub);
    expect(serialized).not.toContain('exposed_public_value');
  });
});

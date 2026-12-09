import { afterEach, describe, expect, it } from 'vitest';
import { GET } from '@/app/api/health/route';
import { resetSharedGitHubClientForTests } from '@/integrations/github/client';
import { HealthResponseDataSchema, createSuccessEnvelopeSchema } from '@/lib/validation';

const HealthEnvelopeSchema = createSuccessEnvelopeSchema(HealthResponseDataSchema);

describe('GET /api/health', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetSharedGitHubClientForTests();
  });

  it('returns 200 with boolean-only capabilities and geminiConfigured=false when model is unset', async () => {
    process.env.GEMINI_API_KEY = 'AIzaFakeSecretValueDoNotLeak';
    delete process.env.GEMINI_MODEL;
    delete process.env.GITHUB_TOKEN;

    const response = await GET();
    expect(response.status).toBe(200);

    const rawText = await response.text();
    expect(rawText).not.toContain('AIzaFakeSecretValueDoNotLeak');

    const json = HealthEnvelopeSchema.parse(JSON.parse(rawText));
    expect(json.data.status).toBe('healthy');
    expect(json.data.capabilities.geminiKeyConfigured).toBe(true);
    expect(json.data.capabilities.geminiModelConfigured).toBe(false);
    expect(json.data.capabilities.geminiConfigured).toBe(false);
    expect(json.data.capabilities.githubTokenConfigured).toBe(false);
    expect(json.data.capabilities.osvEnabled).toBe(true);
  });

  it('reports geminiConfigured=true only when both GEMINI_API_KEY and GEMINI_MODEL are set', async () => {
    process.env.GEMINI_API_KEY = 'AIzaFakeSecretValueDoNotLeak';
    process.env.GEMINI_MODEL = 'gemini-explicit-model';
    process.env.GITHUB_TOKEN = 'ghp_secret_value_do_not_leak';

    const response = await GET();
    expect(response.status).toBe(200);

    const rawText = await response.text();
    expect(rawText).not.toContain('AIzaFakeSecretValueDoNotLeak');
    expect(rawText).not.toContain('ghp_secret_value_do_not_leak');

    const json = HealthEnvelopeSchema.parse(JSON.parse(rawText));
    expect(json.data.capabilities.geminiConfigured).toBe(true);
    expect(json.data.capabilities.githubTokenConfigured).toBe(true);
  });
});

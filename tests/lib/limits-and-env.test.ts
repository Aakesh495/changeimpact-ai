import { describe, expect, it } from 'vitest';
import { getEnvPresence, getServerEnv } from '@/lib/env';
import { RESOURCE_LIMITS } from '@/lib/limits';
import { AppError, toSafeErrorPayload } from '@/lib/validation';

describe('RESOURCE_LIMITS & Server Env Validation', () => {
  it('enforces a 4 MB max request body cap (under Vercel 4.5 MB limit) and bounded GitHub caps', () => {
    expect(RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES).toBe(4 * 1024 * 1024);
    expect(RESOURCE_LIMITS.GITHUB_MAX_FILES).toBe(200);
    expect(RESOURCE_LIMITS.GITHUB_UNAUTH_CONTENT_FILES).toBe(15);
    expect(RESOURCE_LIMITS.GITHUB_AUTH_CONTENT_FILES).toBe(40);
  });

  it('requires both geminiKeyConfigured and geminiModelConfigured for geminiConfigured', () => {
    expect(getEnvPresence({ GEMINI_API_KEY: 'key-only' }).geminiConfigured).toBe(false);
    expect(getEnvPresence({ GEMINI_MODEL: 'model-only' }).geminiConfigured).toBe(false);
    expect(
      getEnvPresence({ GEMINI_API_KEY: 'key', GEMINI_MODEL: 'model-x' }).geminiConfigured,
    ).toBe(true);
  });

  it('rejects non-HTTPS OSV_API_BASE_URL in env validation', () => {
    expect(() => getServerEnv({ OSV_API_BASE_URL: 'http://api.osv.dev' })).toThrow();
  });

  it('serializes unexpected errors safely without leaking internal details', () => {
    const safeUnexpected = toSafeErrorPayload(new Error('secret db string leaked'), 'req_1');
    expect(safeUnexpected.status).toBe(500);
    expect(safeUnexpected.body.error.code).toBe('INTERNAL_ERROR');
    expect(safeUnexpected.body.error.message).not.toContain('secret db string');

    const safeApp = toSafeErrorPayload(new AppError('SSRF_BLOCKED', 'Blocked host', 403), 'req_2');
    expect(safeApp.status).toBe(403);
    expect(safeApp.body.error.code).toBe('SSRF_BLOCKED');
  });
});

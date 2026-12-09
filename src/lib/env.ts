import 'server-only';
import { z } from 'zod';

const ServerEnvSchema = z.object({
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]*$/, 'GEMINI_MODEL must contain only valid model identifier characters.')
    .optional(),
  GITHUB_TOKEN: z.string().trim().optional(),
  OSV_API_BASE_URL: z
    .string()
    .trim()
    .url()
    .refine((val) => val.startsWith('https://'), 'OSV_API_BASE_URL must use https://')
    .optional(),
});

export interface ServerEnvConfig {
  geminiApiKey?: string;
  geminiModel?: string;
  githubToken?: string;
  osvApiBaseUrl: string;
}

export interface EnvPresenceSummary {
  geminiConfigured: boolean;
  geminiKeyConfigured: boolean;
  geminiModelConfigured: boolean;
  githubTokenConfigured: boolean;
  osvEnabled: boolean;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function getServerEnv(rawEnv: Record<string, string | undefined> = process.env): ServerEnvConfig {
  const osvCandidate = nonEmpty(rawEnv.OSV_API_BASE_URL);
  const parsed = ServerEnvSchema.parse({
    GEMINI_API_KEY: nonEmpty(rawEnv.GEMINI_API_KEY),
    GEMINI_MODEL: nonEmpty(rawEnv.GEMINI_MODEL),
    GITHUB_TOKEN: nonEmpty(rawEnv.GITHUB_TOKEN),
    OSV_API_BASE_URL: osvCandidate,
  });

  return {
    geminiApiKey: nonEmpty(parsed.GEMINI_API_KEY),
    geminiModel: nonEmpty(parsed.GEMINI_MODEL),
    githubToken: nonEmpty(parsed.GITHUB_TOKEN),
    osvApiBaseUrl: parsed.OSV_API_BASE_URL ?? 'https://api.osv.dev',
  };
}

export function getEnvPresence(rawEnv: Record<string, string | undefined> = process.env): EnvPresenceSummary {
  const env = getServerEnv(rawEnv);
  const geminiKeyConfigured = Boolean(env.geminiApiKey);
  const geminiModelConfigured = Boolean(env.geminiModel);

  return {
    geminiConfigured: geminiKeyConfigured && geminiModelConfigured,
    geminiKeyConfigured,
    geminiModelConfigured,
    githubTokenConfigured: Boolean(env.githubToken),
    osvEnabled: Boolean(env.osvApiBaseUrl),
  };
}

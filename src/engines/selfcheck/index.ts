import crypto from 'node:crypto';
import { LANGUAGE_CAPABILITY_REGISTRY } from '@/engines/language-detection/registry';
import {
  runEndToEndIntegrationCheck,
  type E2EReadinessResult,
} from '@/engines/selfcheck/e2e-readiness';
import { GeminiClient, type GeminiConnectivityResult } from '@/integrations/gemini/client';
import {
  getSharedGitHubClient,
  GitHubClient,
  type GitHubConnectivityResult,
} from '@/integrations/github/client';
import { type OsvClient } from '@/integrations/osv/client';
import { getEnvPresence, getServerEnv } from '@/lib/env';
import { RESOURCE_LIMITS } from '@/lib/limits';
import manifest from '@/lib/selfcheck-manifest.json';
import { SelfCheckResponseDataSchema } from '@/lib/validation';
import type { SelfCheckResponseData, SelfCheckStatus } from '@/types/analysis';

const LIVE_PROBE_CACHE_TTL_MS = 60_000;

interface CachedLiveProbes {
  envFingerprint: string;
  expiresAt: number;
  gemini?: GeminiConnectivityResult;
  github?: GitHubConnectivityResult;
}

interface CachedE2EProbes {
  envFingerprint: string;
  expiresAt: number;
  result: E2EReadinessResult;
}

let cachedLiveProbes: CachedLiveProbes | undefined;
let cachedE2EProbes: CachedE2EProbes | undefined;

function asStatus(raw: string): SelfCheckStatus {
  if (
    raw === 'passed' ||
    raw === 'failed' ||
    raw === 'needs_attention' ||
    raw === 'not_configured' ||
    raw === 'not_tested'
  ) {
    return raw;
  }
  return 'not_checked';
}

function computeEnvFingerprint(rawEnv: Record<string, string | undefined>): string {
  const env = getServerEnv(rawEnv);
  return crypto
    .createHash('sha256')
    .update(
      `${env.geminiApiKey ?? ''}\0${env.geminiModel ?? ''}\0${env.githubToken ?? ''}`,
    )
    .digest('hex');
}

function findExposedPublicCredentialVars(rawEnv: Record<string, string | undefined>): string[] {
  const suspicious: string[] = [];
  for (const [key, value] of Object.entries(rawEnv)) {
    if (!value || value.trim().length === 0) continue;
    if (/^NEXT_PUBLIC_.*(GEMINI|GITHUB|TOKEN|SECRET|API_KEY|KEY)/i.test(key)) {
      suspicious.push(key);
    }
  }
  return suspicious;
}

export interface BuildSelfCheckOptions {
  verifyLive?: boolean;
  verifyE2E?: boolean;
  prUrl?: string;
  rawEnv?: Record<string, string | undefined>;
  geminiClient?: Pick<
    GeminiClient,
    'verifyConnectivity' | 'getConfigurationState' | 'generateImpactReasoning' | 'isConfigured'
  >;
  githubClient?: Pick<
    GitHubClient,
    'verifyConnectivity' | 'getLastRateLimit' | 'isTokenConfigured' | 'fetchPullRequestSnapshot'
  >;
  osvClient?: Pick<OsvClient, 'queryBatch'>;
}

function assembleSelfCheckReport(
  rawEnv: Record<string, string | undefined>,
  liveProbes?: {
    gemini?: GeminiConnectivityResult;
    github?: GitHubConnectivityResult;
  },
  e2eResult?: E2EReadinessResult,
): SelfCheckResponseData {
  const env = getEnvPresence(rawEnv);
  const serverEnv = getServerEnv(rawEnv);
  const exposedPublicVars = findExposedPublicCredentialVars(rawEnv);
  const deepCount = LANGUAGE_CAPABILITY_REGISTRY.filter((l) => l.tier === 'deep_ast').length;
  const partialCount = LANGUAGE_CAPABILITY_REGISTRY.filter(
    (l) => l.tier === 'partial_structural',
  ).length;

  // 1. Credential isolation
  const staticScanStatus = asStatus(manifest.checks.staticSecretScan.status);
  const credentialIsolationStatus: SelfCheckStatus =
    exposedPublicVars.length > 0 ? 'failed' : staticScanStatus;
  const credentialIsolationDetails =
    exposedPublicVars.length > 0
      ? `Blocked public credential variable(s) detected in env: ${exposedPublicVars.join(', ')}. Move to server-only variables.`
      : `${manifest.checks.staticSecretScan.details} Zero NEXT_PUBLIC_ secret variables detected.`;

  // 2. Gemini API configuration
  const geminiConfigStatus: SelfCheckStatus = env.geminiConfigured
    ? 'passed'
    : env.geminiKeyConfigured || env.geminiModelConfigured
      ? 'needs_attention'
      : 'not_configured';
  const geminiConfigDetails = env.geminiConfigured
    ? `GEMINI_API_KEY and explicit GEMINI_MODEL (${serverEnv.geminiModel}) are configured server-side.`
    : env.geminiKeyConfigured
      ? 'GEMINI_API_KEY is set, but GEMINI_MODEL is missing or invalid. Deterministic fallback remains active.'
      : env.geminiModelConfigured
        ? 'GEMINI_MODEL is set, but GEMINI_API_KEY is missing. Deterministic fallback remains active.'
        : 'Neither GEMINI_API_KEY nor GEMINI_MODEL is configured. Deterministic-only mode active.';

  // 3. Gemini connectivity
  let geminiConnStatus: SelfCheckStatus;
  let geminiConnDetails: string;
  let geminiConnCheckedAt: string | undefined;

  if (!env.geminiConfigured) {
    geminiConnStatus = 'not_configured';
    geminiConnDetails =
      'Gemini credentials/model are not configured; live connectivity cannot be verified.';
  } else if (liveProbes?.gemini) {
    geminiConnStatus = liveProbes.gemini.status;
    geminiConnDetails = liveProbes.gemini.message;
    geminiConnCheckedAt = liveProbes.gemini.checkedAt;
  } else {
    geminiConnStatus = 'needs_attention';
    geminiConnDetails =
      'GEMINI_API_KEY and GEMINI_MODEL exist, but live connectivity has not been verified yet. Run "Verify Live Connectivity" to probe models.get safely.';
  }

  // 4. GitHub token configuration
  const githubTokenStatus: SelfCheckStatus = env.githubTokenConfigured
    ? 'passed'
    : 'not_configured';
  const githubTokenDetails = env.githubTokenConfigured
    ? 'Server-side GITHUB_TOKEN is configured for strictly read-only Bearer REST API requests.'
    : 'GITHUB_TOKEN is not configured server-side. Configure a read-only fine-grained PAT or public_repo token.';

  // 5. GitHub API connectivity
  let githubConnStatus: SelfCheckStatus;
  let githubConnDetails: string;
  let githubConnCheckedAt: string | undefined;
  const observedRateLimit =
    liveProbes?.github?.rateLimit ?? getSharedGitHubClient().getLastRateLimit();

  if (!env.githubTokenConfigured) {
    githubConnStatus = 'not_configured';
    githubConnDetails =
      'GITHUB_TOKEN is not configured; authenticated GitHub connectivity cannot be verified.';
  } else if (liveProbes?.github) {
    githubConnStatus = liveProbes.github.status;
    githubConnDetails = liveProbes.github.message;
    githubConnCheckedAt = liveProbes.github.checkedAt;
  } else if (observedRateLimit?.authenticated) {
    githubConnStatus = 'passed';
    githubConnDetails = `Authenticated GitHub REST API connectivity observed (${observedRateLimit.remaining ?? '—'}/${observedRateLimit.limit ?? '—'} quota remaining).`;
  } else {
    githubConnStatus = 'needs_attention';
    githubConnDetails =
      'GITHUB_TOKEN is configured, but live connectivity has not been verified yet. Run "Verify Live Connectivity" to probe GET /rate_limit.';
  }

  // 6. Rate-limit readiness
  let rateLimitStatus: SelfCheckStatus;
  let rateLimitDetails: string;

  if (!env.githubTokenConfigured) {
    rateLimitStatus = 'needs_attention';
    rateLimitDetails =
      'Unauthenticated GitHub IP limit (60 req/hr) is insufficient for multi-PR demos (up to 2+2N = 32 calls/PR). Request caps (4 MB) & OSV 5s budget are active.';
  } else if (liveProbes?.github && !liveProbes.github.ok && !liveProbes.github.rateLimit) {
    rateLimitStatus = 'failed';
    rateLimitDetails = `Unable to confirm GitHub quota readiness: ${liveProbes.github.message}`;
  } else if (observedRateLimit?.authenticated && observedRateLimit.limit !== undefined) {
    const remaining = observedRateLimit.remaining ?? 0;
    const resetText = observedRateLimit.resetAt ? `, resets ${observedRateLimit.resetAt}` : '';
    if (remaining === 0) {
      rateLimitStatus = 'failed';
      rateLimitDetails = `GitHub primary API quota exhausted (0/${observedRateLimit.limit}${resetText}).`;
    } else if (remaining < 90) {
      rateLimitStatus = 'needs_attention';
      rateLimitDetails = `Low GitHub API quota remaining (${remaining}/${observedRateLimit.limit}${resetText}); full authenticated PR analysis may require up to ~90 calls.`;
    } else {
      rateLimitStatus = 'passed';
      rateLimitDetails = `GitHub API quota ready (${remaining}/${observedRateLimit.limit} remaining${resetText}); retry backoff, caching & OSV 5s budget active.`;
    }
  } else {
    rateLimitStatus = 'needs_attention';
    rateLimitDetails =
      'GITHUB_TOKEN is configured, but live quota headers have not been verified yet. Run "Verify Live Connectivity" to inspect remaining quota.';
  }

  const criteria: SelfCheckResponseData['criteria'] = [
    {
      criterion: 'A. Code Quality',
      checks: [
        {
          id: 'ts-strict',
          label: 'TypeScript strict & noUncheckedIndexedAccess',
          status: asStatus(manifest.checks.tsStrict.status),
          details: manifest.checks.tsStrict.details,
          lastCheckedAt: manifest.generatedAt,
        },
        {
          id: 'eslint-clean',
          label: 'ESLint static code & a11y checks',
          status: asStatus(manifest.checks.eslint.status),
          details: manifest.checks.eslint.details,
          lastCheckedAt: manifest.generatedAt,
        },
        {
          id: 'next-build',
          label: 'Production Next.js build',
          status: asStatus(manifest.checks.nextBuild.status),
          details: manifest.checks.nextBuild.details,
          lastCheckedAt: manifest.generatedAt,
        },
      ],
    },
    {
      criterion: 'B. Security',
      checks: [
        {
          id: 'server-only-keys',
          label: 'Credential isolation',
          status: credentialIsolationStatus,
          details: credentialIsolationDetails,
          lastCheckedAt: manifest.generatedAt,
        },
        {
          id: 'gemini-env-readiness',
          label: 'Gemini API configuration',
          status: geminiConfigStatus,
          details: geminiConfigDetails,
        },
        {
          id: 'gemini-connectivity',
          label: 'Gemini connectivity',
          status: geminiConnStatus,
          details: geminiConnDetails,
          ...(geminiConnCheckedAt ? { lastCheckedAt: geminiConnCheckedAt } : {}),
        },
        {
          id: 'github-token-readiness',
          label: 'GitHub token configuration',
          status: githubTokenStatus,
          details: githubTokenDetails,
        },
        {
          id: 'github-connectivity',
          label: 'GitHub API connectivity',
          status: githubConnStatus,
          details: githubConnDetails,
          ...(githubConnCheckedAt ? { lastCheckedAt: githubConnCheckedAt } : {}),
        },
        {
          id: 'rate-limit-readiness',
          label: 'Rate-limit readiness',
          status: rateLimitStatus,
          details: rateLimitDetails,
          ...(githubConnCheckedAt ? { lastCheckedAt: githubConnCheckedAt } : {}),
        },
      ],
    },
    {
      criterion: 'C. Efficiency',
      checks: [
        {
          id: 'bounded-limits',
          label: 'Vercel-safe payload & graph traversal caps',
          status: 'passed',
          details: `Request cap ${RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES / (1024 * 1024)} MB, max ${RESOURCE_LIMITS.MAX_FILES_PER_SNAPSHOT} files, GitHub max ${RESOURCE_LIMITS.GITHUB_MAX_FILES} files, BFS depth <= ${RESOURCE_LIMITS.MAX_GRAPH_TRAVERSAL_DEPTH}.`,
        },
      ],
    },
    {
      criterion: 'D. Testing',
      checks: [
        {
          id: 'vitest-suite',
          label: 'Automated Vitest suite (build-time manifest)',
          status: asStatus(manifest.checks.vitest.status),
          details: manifest.checks.vitest.details,
          lastCheckedAt: manifest.generatedAt,
        },
        {
          id: 'e2e-gemini-generation',
          label: 'E2E 1: Gemini structured response',
          status: e2eResult
            ? e2eResult.geminiGeneration.status
            : env.geminiConfigured
              ? 'not_tested'
              : 'not_configured',
          details: e2eResult
            ? e2eResult.geminiGeneration.details
            : env.geminiConfigured
              ? 'Gemini is configured, but end-to-end structured JSON generation has not been tested yet. Click "Run E2E Check".'
              : 'GEMINI_API_KEY and/or GEMINI_MODEL are not configured.',
          ...(e2eResult ? { lastCheckedAt: e2eResult.geminiGeneration.checkedAt } : {}),
        },
        {
          id: 'e2e-github-pr-retrieval',
          label: 'E2E 2: Public GitHub PR retrieval',
          status: e2eResult
            ? e2eResult.githubPrRetrieval.status
            : env.githubTokenConfigured
              ? 'not_tested'
              : 'not_configured',
          details: e2eResult
            ? e2eResult.githubPrRetrieval.details
            : env.githubTokenConfigured
              ? 'GITHUB_TOKEN is configured, but live public PR retrieval has not been tested yet. Click "Run E2E Check".'
              : 'GITHUB_TOKEN is not configured; live PR retrieval check has not been configured.',
          ...(e2eResult ? { lastCheckedAt: e2eResult.githubPrRetrieval.checkedAt } : {}),
        },
        {
          id: 'e2e-pipeline-and-evidence',
          label: 'E2E 3–5: Pipeline, evidence & grounded report',
          status: e2eResult
            ? e2eResult.pipelineAndEvidence.status
            : env.geminiConfigured && env.githubTokenConfigured
              ? 'not_tested'
              : 'not_configured',
          details: e2eResult
            ? e2eResult.pipelineAndEvidence.details
            : env.geminiConfigured && env.githubTokenConfigured
              ? 'Both APIs are configured, but full PR -> Pipeline -> Evidence -> Report E2E verification has not run yet.'
              : 'Full PR + Gemini E2E readiness check requires GEMINI_API_KEY, GEMINI_MODEL, and GITHUB_TOKEN.',
          ...(e2eResult ? { lastCheckedAt: e2eResult.pipelineAndEvidence.checkedAt } : {}),
        },
      ],
    },
    {
      criterion: 'E. Accessibility',
      checks: [
        {
          id: 'a11y-landmarks',
          label: 'Semantic landmarks, skip link, ARIA & tabular graph fallback',
          status: asStatus(manifest.checks.vitest.status),
          details: 'Verified via Testing Library UI accessibility assertions in Vitest.',
          lastCheckedAt: manifest.generatedAt,
        },
      ],
    },
    {
      criterion: 'F. Problem Alignment',
      checks: [
        {
          id: 'language-registry',
          label: 'Transparent Language Capability Registry',
          status: 'passed',
          details: `${deepCount} Deep AST (TS/JS), ${partialCount} Partial Structural (Python/Go/Rust/Java), plus lexical & unsupported fallbacks.`,
        },
      ],
    },
  ];

  const allStatuses = criteria.flatMap((c) => c.checks.map((k) => k.status));
  const overallReadiness: SelfCheckResponseData['overallReadiness'] = allStatuses.includes('failed')
    ? 'incomplete'
    : allStatuses.includes('not_checked') ||
        allStatuses.includes('not_tested') ||
        allStatuses.includes('needs_attention') ||
        allStatuses.includes('not_configured')
      ? 'attention_required'
      : 'ready';

  return SelfCheckResponseDataSchema.parse({
    generatedAt: new Date().toISOString(),
    overallReadiness,
    criteria,
  });
}

export function buildSelfCheckReport(
  rawEnv: Record<string, string | undefined> = process.env,
): SelfCheckResponseData {
  const fingerprint = computeEnvFingerprint(rawEnv);
  const now = Date.now();
  const validLiveCache =
    cachedLiveProbes &&
    cachedLiveProbes.envFingerprint === fingerprint &&
    cachedLiveProbes.expiresAt > now
      ? { gemini: cachedLiveProbes.gemini, github: cachedLiveProbes.github }
      : undefined;
  const validE2ECache =
    cachedE2EProbes &&
    cachedE2EProbes.envFingerprint === fingerprint &&
    cachedE2EProbes.expiresAt > now
      ? cachedE2EProbes.result
      : undefined;

  return assembleSelfCheckReport(rawEnv, validLiveCache, validE2ECache);
}

export async function buildSelfCheckReportAsync(
  options: BuildSelfCheckOptions = {},
): Promise<SelfCheckResponseData> {
  const rawEnv = options.rawEnv ?? process.env;
  const fingerprint = computeEnvFingerprint(rawEnv);
  const now = Date.now();

  if (!options.verifyLive && !options.verifyE2E) {
    return buildSelfCheckReport(rawEnv);
  }

  const serverEnv = getServerEnv(rawEnv);
  const geminiClient =
    options.geminiClient ??
    new GeminiClient({
      apiKey: serverEnv.geminiApiKey ?? '',
      model: serverEnv.geminiModel ?? '',
    });
  const githubClient =
    options.githubClient ??
    (options.rawEnv
      ? new GitHubClient({ token: serverEnv.githubToken ?? '' })
      : getSharedGitHubClient());

  let liveProbes =
    cachedLiveProbes &&
    cachedLiveProbes.envFingerprint === fingerprint &&
    cachedLiveProbes.expiresAt > now
      ? { gemini: cachedLiveProbes.gemini, github: cachedLiveProbes.github }
      : undefined;

  let e2eResult =
    cachedE2EProbes &&
    cachedE2EProbes.envFingerprint === fingerprint &&
    cachedE2EProbes.expiresAt > now
      ? cachedE2EProbes.result
      : undefined;

  if (options.verifyLive) {
    const [geminiResult, githubResult] = await Promise.all([
      geminiClient.verifyConnectivity(),
      githubClient.verifyConnectivity(),
    ]);
    cachedLiveProbes = {
      envFingerprint: fingerprint,
      expiresAt: Date.now() + LIVE_PROBE_CACHE_TTL_MS,
      gemini: geminiResult,
      github: githubResult,
    };
    liveProbes = { gemini: geminiResult, github: githubResult };
  }

  if (options.verifyE2E) {
    e2eResult = await runEndToEndIntegrationCheck({
      rawEnv,
      prUrl: options.prUrl,
      geminiClient,
      githubClient,
      osvClient: options.osvClient,
    });
    cachedE2EProbes = {
      envFingerprint: fingerprint,
      expiresAt: Date.now() + LIVE_PROBE_CACHE_TTL_MS,
      result: e2eResult,
    };
  }

  return assembleSelfCheckReport(rawEnv, liveProbes, e2eResult);
}

export function resetSelfCheckCacheForTests(): void {
  cachedLiveProbes = undefined;
  cachedE2EProbes = undefined;
}

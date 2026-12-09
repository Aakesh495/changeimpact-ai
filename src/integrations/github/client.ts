import 'server-only';
import { getServerEnv } from '@/lib/env';
import { RESOURCE_LIMITS } from '@/lib/limits';
import { shouldSkipRepoPath } from '@/lib/security/path';
import {
  GitHubContentFileResponseSchema,
  GitHubErrorResponseSchema,
  GitHubPrFilesResponseSchema,
  GitHubPrMetadataResponseSchema,
  GitHubRateLimitEndpointResponseSchema,
} from '@/lib/validation';

/**
 * Official GitHub REST API Client (Strictly Read-Only)
 * Docs: https://docs.github.com/en/rest
 * Endpoints (GET only):
 *   - GET https://api.github.com/repos/{owner}/{repo}/pulls/{pull_number}
 *   - GET https://api.github.com/repos/{owner}/{repo}/pulls/{pull_number}/files
 *   - GET https://api.github.com/repos/{owner}/{repo}/contents/{path}?ref={sha}
 *
 * Authentication: Server-side GITHUB_TOKEN via Authorization: Bearer <token>
 * (raises rate limit from 60 req/hr unauthenticated to 5,000 req/hr authenticated).
 *
 * Caching note: In-memory caches on the shared singleton (PR snapshots + immutable SHA blobs)
 * are best-effort per warm server instance and never store tokens or credentials.
 */

export interface ParsedGitHubPrUrl {
  owner: string;
  repo: string;
  pullNumber: number;
  canonicalUrl: string;
}

export interface GitHubPrFilePair {
  path: string;
  status: 'added' | 'modified' | 'removed' | 'renamed';
  previousPath?: string;
  patch?: string;
  beforeContent?: string;
  afterContent?: string;
  analysisMode?: 'full_content' | 'patch_fallback' | 'skipped';
  skippedReason?: string;
}

export interface FetchPullRequestOptions {
  includeContextFiles?: boolean;
}

export interface GitHubRateLimitInfo {
  limit?: number;
  remaining?: number;
  used?: number;
  resetAt?: string;
  retryAfterSeconds?: number;
  resource?: string;
  authenticated: boolean;
  cached?: boolean;
}

export interface GitHubPrSnapshot {
  metadata: {
    owner: string;
    repo: string;
    pullNumber: number;
    title: string;
    state: string;
    baseSha: string;
    headSha: string;
    htmlUrl: string;
    totalChangedFiles: number;
    truncatedFilesCount: number;
    patchFallbackCount?: number;
  };
  files: GitHubPrFilePair[];
  contextFiles?: Array<{ path: string; content: string }>;
  rateLimit: GitHubRateLimitInfo;
}

export type GitHubErrorCode =
  | 'INVALID_GITHUB_URL'
  | 'SSRF_BLOCKED'
  | 'GITHUB_AUTH_ERROR'
  | 'GITHUB_FORBIDDEN'
  | 'GITHUB_NOT_FOUND'
  | 'GITHUB_RATE_LIMITED'
  | 'GITHUB_SECONDARY_RATE_LIMITED'
  | 'GITHUB_TIMEOUT'
  | 'GITHUB_HTTP_ERROR'
  | 'GITHUB_INVALID_RESPONSE';

export class GitHubIntegrationError extends Error {
  readonly code: GitHubErrorCode;
  readonly statusCode?: number;
  readonly retryable: boolean;
  readonly rateLimit?: GitHubRateLimitInfo;

  constructor(
    code: GitHubErrorCode,
    message: string,
    statusCode?: number,
    retryable = false,
    rateLimit?: GitHubRateLimitInfo,
  ) {
    super(message);
    this.name = 'GitHubIntegrationError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
    this.rateLimit = rateLimit;
  }
}

export interface GitHubConnectivityResult {
  ok: boolean;
  status: 'passed' | 'failed' | 'not_configured';
  authenticated: boolean;
  message: string;
  checkedAt: string;
  rateLimit?: GitHubRateLimitInfo;
}

export interface GitHubClientOptions {
  token?: string;
  timeoutMs?: number;
  maxFiles?: number;
  maxFileBytes?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  maxRetryWaitMs?: number;
  prCacheTtlMs?: number;
  contentCacheTtlMs?: number;
  cacheMaxEntries?: number;
  fetchImpl?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
}

interface PrCacheEntry {
  expiresAt: number;
  snapshot: GitHubPrSnapshot;
}

interface ContentCacheEntry {
  expiresAt: number;
  value: { content?: string; skippedReason?: string };
}

const GITHUB_API_ORIGIN = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const OWNER_REPO_SEGMENT = /^[A-Za-z0-9_.-]+$/;

const MANIFEST_NAMES_PRIORITY = new Set([
  'package.json',
  'package-lock.json',
  'requirements.txt',
  'pyproject.toml',
  'go.mod',
  'cargo.toml',
]);

const CODE_EXTENSIONS_PRIORITY = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.pyw',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.h',
  '.cpp',
  '.cc',
  '.hpp',
  '.php',
  '.cs',
  '.kt',
  '.kts',
  '.swift',
]);

const DOC_STYLE_EXTENSIONS_PRIORITY = new Set(['.md', '.mdx', '.markdown', '.txt', '.rst', '.css', '.scss', '.sass', '.less']);

function fileFetchPriority(filePath: string): number {
  const lower = filePath.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (MANIFEST_NAMES_PRIORITY.has(base) || /^requirements[-_.].+\.txt$/.test(base)) {
    return 0;
  }
  const dot = base.lastIndexOf('.');
  const ext = dot >= 0 ? base.slice(dot) : '';
  if (CODE_EXTENSIONS_PRIORITY.has(ext)) return 1;
  if (DOC_STYLE_EXTENSIONS_PRIORITY.has(ext)) return 3;
  return 2;
}

function reconstructPatchSnapshots(
  patch: string,
  status: GitHubPrFilePair['status'],
): { beforeContent?: string; afterContent?: string } {
  const beforeLines: string[] = [];
  const afterLines: string[] = [];

  for (const rawLine of patch.split(/\r?\n/)) {
    if (rawLine.startsWith('@@') || rawLine.startsWith('\\ No newline at end of file')) {
      continue;
    }
    if (rawLine.startsWith('-')) {
      beforeLines.push(rawLine.slice(1));
    } else if (rawLine.startsWith('+')) {
      afterLines.push(rawLine.slice(1));
    } else if (rawLine.startsWith(' ')) {
      const line = rawLine.slice(1);
      beforeLines.push(line);
      afterLines.push(line);
    }
  }

  return {
    beforeContent: status !== 'added' && beforeLines.length > 0 ? beforeLines.join('\n') : undefined,
    afterContent: status !== 'removed' && afterLines.length > 0 ? afterLines.join('\n') : undefined,
  };
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let nextIdx = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < items.length) {
        const idx = nextIdx;
        nextIdx += 1;
        const item = items[idx];
        if (item !== undefined) {
          await worker(item);
        }
      }
    }),
  );
}

function sanitizeLogAndErrorText(raw: string, token?: string): string {
  let clean = raw;
  if (token && token.length >= 6) {
    clean = clean.split(token).join('[REDACTED_GITHUB_TOKEN]');
  }
  return clean
    .replace(/\b(gh[pous]_[A-Za-z0-9_]{6,}|github_pat_[A-Za-z0-9_]{6,})\b/g, '[REDACTED_GITHUB_TOKEN]')
    .slice(0, 300);
}

/**
 * Strict SSRF-safe GitHub Pull Request URL parser.
 * Rejects non-HTTPS, credentials, non-github.com hosts, private IPs, `.`/`..` segments, and non-PR paths.
 */
export function parsePublicGitHubPrUrl(rawUrl: string): ParsedGitHubPrUrl {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GitHubIntegrationError('INVALID_GITHUB_URL', 'Invalid URL format.');
  }

  if (parsed.protocol !== 'https:') {
    throw new GitHubIntegrationError('SSRF_BLOCKED', 'Only https:// GitHub URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new GitHubIntegrationError('SSRF_BLOCKED', 'Credentials inside GitHub URLs are not permitted.');
  }
  if (parsed.hostname.toLowerCase() !== 'github.com' || (parsed.port !== '' && parsed.port !== '443')) {
    throw new GitHubIntegrationError('SSRF_BLOCKED', 'Only public https://github.com URLs are allowed.');
  }

  const rawSegments = parsed.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  if (rawSegments.length !== 4 || rawSegments[2] !== 'pull') {
    throw new GitHubIntegrationError(
      'INVALID_GITHUB_URL',
      'URL must match https://github.com/<owner>/<repo>/pull/<number>.',
    );
  }

  const owner = rawSegments[0]!;
  const repo = rawSegments[1]!;
  const prSegment = rawSegments[3]!;

  if (
    !OWNER_REPO_SEGMENT.test(owner) ||
    !OWNER_REPO_SEGMENT.test(repo) ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..'
  ) {
    throw new GitHubIntegrationError('INVALID_GITHUB_URL', 'Invalid repository owner or name.');
  }
  if (!/^\d+$/.test(prSegment)) {
    throw new GitHubIntegrationError('INVALID_GITHUB_URL', 'Pull request number must be a positive integer.');
  }

  const pullNumber = Number.parseInt(prSegment, 10);
  if (!Number.isSafeInteger(pullNumber) || pullNumber <= 0) {
    throw new GitHubIntegrationError('INVALID_GITHUB_URL', 'Pull request number out of valid range.');
  }

  return {
    owner,
    repo,
    pullNumber,
    canonicalUrl: `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pull/${pullNumber}`,
  };
}

export function sanitizeRepoRelativePath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/');
  if (
    !normalized ||
    normalized.includes('\0') ||
    segments.some((seg) => seg.length === 0 || seg === '..' || seg === '.')
  ) {
    throw new GitHubIntegrationError('GITHUB_INVALID_RESPONSE', `Unsafe repository file path rejected: ${rawPath}`);
  }
  return normalized;
}

export function encodeRepoPathSegments(safeRelativePath: string): string {
  return safeRelativePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function parseRetryAfterSeconds(rawHeader: string | null, nowMs: number): number | undefined {
  if (!rawHeader) return undefined;
  const trimmed = rawHeader.trim();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, Math.ceil((parsedDate - nowMs) / 1000));
  }
  return undefined;
}

export function extractRateLimit(
  headers: Headers,
  authenticated: boolean,
  nowMs = Date.now(),
): GitHubRateLimitInfo {
  const limitRaw = headers.get('x-ratelimit-limit');
  const remainingRaw = headers.get('x-ratelimit-remaining');
  const usedRaw = headers.get('x-ratelimit-used');
  const resetRaw = headers.get('x-ratelimit-reset');
  const resourceRaw = headers.get('x-ratelimit-resource');
  const retryAfterSeconds = parseRetryAfterSeconds(headers.get('retry-after'), nowMs);

  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;
  const remaining = remainingRaw ? Number.parseInt(remainingRaw, 10) : undefined;
  const used = usedRaw ? Number.parseInt(usedRaw, 10) : undefined;
  const resetEpoch = resetRaw ? Number.parseInt(resetRaw, 10) : undefined;

  return {
    limit: limit !== undefined && Number.isFinite(limit) ? limit : undefined,
    remaining: remaining !== undefined && Number.isFinite(remaining) ? remaining : undefined,
    used: used !== undefined && Number.isFinite(used) ? used : undefined,
    resetAt:
      resetEpoch !== undefined && Number.isFinite(resetEpoch)
        ? new Date(resetEpoch * 1000).toISOString()
        : undefined,
    retryAfterSeconds,
    resource: resourceRaw?.trim() || undefined,
    authenticated,
  };
}

function formatQuotaSuffix(rateLimit: GitHubRateLimitInfo): string {
  const parts: string[] = [];
  if (rateLimit.remaining !== undefined && rateLimit.limit !== undefined) {
    parts.push(`Remaining quota: ${rateLimit.remaining}/${rateLimit.limit}`);
  } else if (rateLimit.remaining !== undefined) {
    parts.push(`Remaining quota: ${rateLimit.remaining}`);
  }
  if (rateLimit.resetAt) {
    parts.push(`Resets at ${rateLimit.resetAt}`);
  }
  if (rateLimit.retryAfterSeconds !== undefined) {
    parts.push(`Retry-After ${rateLimit.retryAfterSeconds}s`);
  }
  return parts.length > 0 ? ` (${parts.join(', ')}).` : '.';
}

function decodeContentResponse(raw: unknown, maxBytes: number): { content?: string; skippedReason?: string } {
  const parsed = GitHubContentFileResponseSchema.safeParse(raw);
  if (!parsed.success || parsed.data.type !== 'file') {
    return { skippedReason: 'Non-file GitHub content entry skipped.' };
  }
  const size = parsed.data.size ?? 0;
  if (size > maxBytes) {
    return { skippedReason: `File exceeds ${maxBytes} byte analysis cap.` };
  }
  if (parsed.data.encoding !== 'base64' || typeof parsed.data.content !== 'string') {
    return { skippedReason: 'Unsupported or omitted content encoding from GitHub API.' };
  }

  const cleanBase64 = parsed.data.content.replace(/\s+/g, '');
  const decoded = Buffer.from(cleanBase64, 'base64');
  if (decoded.byteLength > maxBytes) {
    return { skippedReason: `Decoded file exceeds ${maxBytes} byte analysis cap.` };
  }
  if (decoded.includes(0)) {
    return { skippedReason: 'Binary file skipped.' };
  }
  return { content: decoded.toString('utf8') };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class GitHubClient {
  private readonly hasExplicitToken: boolean;
  private readonly explicitToken?: string;
  private lastSeenEnvToken?: string;
  private readonly timeoutMs: number;
  private readonly maxFiles: number;
  private readonly maxFileBytes: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly maxRetryWaitMs: number;
  private readonly prCacheTtlMs: number;
  private readonly contentCacheTtlMs: number;
  private readonly cacheMaxEntries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;

  private readonly prCache = new Map<string, PrCacheEntry>();
  private readonly contentCache = new Map<string, ContentCacheEntry>();
  private readonly inFlightSnapshots = new Map<string, Promise<GitHubPrSnapshot>>();
  private lastRateLimit?: GitHubRateLimitInfo;

  constructor(options: GitHubClientOptions = {}) {
    this.hasExplicitToken = options.token !== undefined;
    if (options.token !== undefined) {
      const trimmed = options.token.trim();
      this.explicitToken = trimmed.length > 0 ? trimmed : undefined;
    }
    this.timeoutMs = options.timeoutMs ?? RESOURCE_LIMITS.GITHUB_TIMEOUT_MS;
    this.maxFiles = Math.min(options.maxFiles ?? RESOURCE_LIMITS.GITHUB_MAX_FILES, RESOURCE_LIMITS.GITHUB_MAX_FILES);
    this.maxFileBytes = options.maxFileBytes ?? RESOURCE_LIMITS.MAX_SINGLE_FILE_BYTES;
    this.maxRetries = Math.max(0, options.maxRetries ?? RESOURCE_LIMITS.GITHUB_MAX_RETRIES);
    this.retryBaseDelayMs = Math.max(0, options.retryBaseDelayMs ?? RESOURCE_LIMITS.GITHUB_RETRY_BASE_MS);
    this.maxRetryWaitMs = Math.max(0, options.maxRetryWaitMs ?? RESOURCE_LIMITS.GITHUB_MAX_RETRY_WAIT_MS);
    this.prCacheTtlMs = Math.max(0, options.prCacheTtlMs ?? RESOURCE_LIMITS.GITHUB_PR_CACHE_TTL_MS);
    this.contentCacheTtlMs = Math.max(0, options.contentCacheTtlMs ?? RESOURCE_LIMITS.GITHUB_CONTENT_CACHE_TTL_MS);
    this.cacheMaxEntries = Math.max(10, options.cacheMaxEntries ?? RESOURCE_LIMITS.GITHUB_CACHE_MAX_ENTRIES);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.nowFn = options.nowFn ?? Date.now;
  }

  private resolveActiveToken(): string | undefined {
    if (this.hasExplicitToken) {
      return this.explicitToken;
    }
    const envToken = getServerEnv().githubToken;
    if (envToken !== this.lastSeenEnvToken) {
      this.lastSeenEnvToken = envToken;
      // Clear PR cache if server token changed so auth behavior reflects current config immediately.
      this.prCache.clear();
    }
    return envToken;
  }

  getLastRateLimit(): GitHubRateLimitInfo | undefined {
    return this.lastRateLimit;
  }

  isTokenConfigured(): boolean {
    return Boolean(this.resolveActiveToken());
  }

  /**
   * Minimal strictly read-only connectivity verification via `GET /rate_limit`.
   * GitHub documents `/rate_limit` as not counting against core API rate limits.
   */
  async verifyConnectivity(): Promise<GitHubConnectivityResult> {
    const checkedAt = new Date().toISOString();
    const activeToken = this.resolveActiveToken();
    if (!activeToken) {
      return {
        ok: false,
        status: 'not_configured',
        authenticated: false,
        message: 'GITHUB_TOKEN is not configured; authenticated GitHub connectivity cannot be verified.',
        checkedAt,
      };
    }

    try {
      const { data, rateLimit } = await this.fetchJsonOnce('/rate_limit');
      const parsed = GitHubRateLimitEndpointResponseSchema.safeParse(data);
      const mergedRateLimit: GitHubRateLimitInfo = parsed.success
        ? {
            ...rateLimit,
            limit: parsed.data.resources.core.limit,
            remaining: parsed.data.resources.core.remaining,
            used: parsed.data.resources.core.used ?? rateLimit.used,
            resetAt: new Date(parsed.data.resources.core.reset * 1000).toISOString(),
            authenticated: true,
          }
        : { ...rateLimit, authenticated: true };

      this.lastRateLimit = mergedRateLimit;

      return {
        ok: true,
        status: 'passed',
        authenticated: true,
        rateLimit: mergedRateLimit,
        message: `Verified authenticated read-only GitHub API connectivity (${mergedRateLimit.remaining ?? '—'}/${mergedRateLimit.limit ?? '—'} core quota remaining).`,
        checkedAt,
      };
    } catch (error) {
      if (error instanceof GitHubIntegrationError) {
        return {
          ok: false,
          status: 'failed',
          authenticated: true,
          rateLimit: error.rateLimit,
          message: error.message,
          checkedAt,
        };
      }
      return {
        ok: false,
        status: 'failed',
        authenticated: true,
        message: 'Failed to verify GitHub REST API connectivity.',
        checkedAt,
      };
    }
  }

  clearCaches(): void {
    this.prCache.clear();
    this.contentCache.clear();
  }

  private buildHeaders(token?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
      'User-Agent': 'ChangeImpact-AI/0.1',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  private setBoundedCache<T>(map: Map<string, T>, key: string, value: T): void {
    if (map.has(key)) {
      map.delete(key);
    } else if (map.size >= this.cacheMaxEntries) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) {
        map.delete(oldestKey);
      }
    }
    map.set(key, value);
  }

  private async readSafeErrorDetails(
    response: Response,
    token?: string,
  ): Promise<{ message?: string; documentationUrl?: string }> {
    try {
      const raw = await response.json();
      const parsed = GitHubErrorResponseSchema.safeParse(raw);
      if (!parsed.success) return {};
      return {
        message: parsed.data.message ? sanitizeLogAndErrorText(parsed.data.message, token) : undefined,
        documentationUrl: parsed.data.documentation_url
          ? sanitizeLogAndErrorText(parsed.data.documentation_url, token)
          : undefined,
      };
    } catch {
      return {};
    }
  }

  private async fetchJsonOnce(path: string): Promise<{ data: unknown; rateLimit: GitHubRateLimitInfo }> {
    const activeToken = this.resolveActiveToken();
    const url = `${GITHUB_API_ORIGIN}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: 'GET',
          headers: this.buildHeaders(activeToken),
          redirect: 'error',
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          throw new GitHubIntegrationError(
            'GITHUB_TIMEOUT',
            `GitHub API timed out after ${this.timeoutMs}ms.`,
            undefined,
            true,
            this.lastRateLimit,
          );
        }
        throw new GitHubIntegrationError(
          'GITHUB_HTTP_ERROR',
          'Failed to connect to GitHub API.',
          undefined,
          true,
          this.lastRateLimit,
        );
      }

      const rateLimit = extractRateLimit(response.headers, Boolean(activeToken), this.nowFn());
      this.lastRateLimit = rateLimit;

      if (response.status === 401) {
        const details = await this.readSafeErrorDetails(response, activeToken);
        const expiredHint =
          details.message && /expired/i.test(details.message)
            ? 'The configured server GITHUB_TOKEN has expired.'
            : 'The configured server GITHUB_TOKEN is invalid, revoked, or expired.';
        throw new GitHubIntegrationError(
          'GITHUB_AUTH_ERROR',
          `GitHub authentication failed (HTTP 401): ${expiredHint} Rotate GITHUB_TOKEN on the server${formatQuotaSuffix(rateLimit)}`,
          401,
          false,
          rateLimit,
        );
      }

      if (response.status === 404) {
        throw new GitHubIntegrationError(
          'GITHUB_NOT_FOUND',
          'Pull request or repository was not found (note: only public repositories are supported).',
          404,
          false,
          rateLimit,
        );
      }

      if (response.status === 403 || response.status === 429) {
        const details = await this.readSafeErrorDetails(response, activeToken);
        const upstreamMsg = details.message ?? '';
        const docUrl = details.documentationUrl ?? '';
        const isPrimaryRateLimit =
          rateLimit.remaining === 0 ||
          /api rate limit exceeded|primary rate limit/i.test(upstreamMsg);
        const isSecondaryRateLimit =
          !isPrimaryRateLimit &&
          (response.status === 429 ||
            rateLimit.retryAfterSeconds !== undefined ||
            /secondary rate limit|abuse detection/i.test(upstreamMsg) ||
            /secondary-rate-limits/i.test(docUrl));

        const tokenHint = activeToken
          ? ''
          : ' Configure GITHUB_TOKEN on the server to raise limits from 60 to 5,000 req/hr.';

        if (isPrimaryRateLimit) {
          throw new GitHubIntegrationError(
            'GITHUB_RATE_LIMITED',
            `GitHub API primary rate limit exceeded (HTTP ${response.status})${formatQuotaSuffix(rateLimit)}${tokenHint}`,
            response.status,
            true,
            rateLimit,
          );
        }

        if (isSecondaryRateLimit) {
          throw new GitHubIntegrationError(
            'GITHUB_SECONDARY_RATE_LIMITED',
            `GitHub API secondary rate limit triggered (HTTP ${response.status})${formatQuotaSuffix(rateLimit)}${tokenHint}`,
            response.status,
            true,
            rateLimit,
          );
        }

        const reasonDetail = upstreamMsg ? ` (${upstreamMsg})` : '';
        throw new GitHubIntegrationError(
          'GITHUB_FORBIDDEN',
          `GitHub access forbidden due to insufficient token permissions or repository restrictions (HTTP 403)${reasonDetail}. Verify server GITHUB_TOKEN has read-only access to public repositories${formatQuotaSuffix(rateLimit)}`,
          403,
          false,
          rateLimit,
        );
      }

      if (!response.ok) {
        throw new GitHubIntegrationError(
          'GITHUB_HTTP_ERROR',
          `GitHub API returned HTTP ${response.status}.`,
          response.status,
          response.status >= 500,
          rateLimit,
        );
      }

      try {
        const data = await response.json();
        return { data, rateLimit };
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          throw new GitHubIntegrationError(
            'GITHUB_TIMEOUT',
            `GitHub API response body timed out after ${this.timeoutMs}ms.`,
            undefined,
            true,
            rateLimit,
          );
        }
        throw new GitHubIntegrationError(
          'GITHUB_INVALID_RESPONSE',
          'GitHub API returned invalid JSON.',
          undefined,
          false,
          rateLimit,
        );
      }
    } finally {
      clearTimeout(timer);
    }
  }

  private computeRetryDelayMs(error: GitHubIntegrationError, attempt: number): number | null {
    if (!error.retryable || attempt >= this.maxRetries) {
      return null;
    }

    const backoffMs = Math.min(this.maxRetryWaitMs, this.retryBaseDelayMs * 2 ** attempt);

    if (
      error.code === 'GITHUB_RATE_LIMITED' ||
      error.code === 'GITHUB_SECONDARY_RATE_LIMITED'
    ) {
      let headerWaitMs = 0;
      if (error.rateLimit?.retryAfterSeconds !== undefined) {
        headerWaitMs = error.rateLimit.retryAfterSeconds * 1000;
      } else if (error.rateLimit?.remaining === 0 && error.rateLimit.resetAt) {
        const resetMs = Date.parse(error.rateLimit.resetAt);
        if (Number.isFinite(resetMs)) {
          headerWaitMs = Math.max(0, resetMs - this.nowFn());
        }
      }

      // Never sleep through a long hourly quota reset; fail fast so the caller sees resetAt clearly.
      if (headerWaitMs > this.maxRetryWaitMs) {
        return null;
      }

      return Math.min(this.maxRetryWaitMs, Math.max(headerWaitMs, backoffMs));
    }

    return backoffMs;
  }

  private async requestJson(path: string): Promise<{ data: unknown; rateLimit: GitHubRateLimitInfo }> {
    let attempt = 0;
    while (true) {
      try {
        return await this.fetchJsonOnce(path);
      } catch (error) {
        if (!(error instanceof GitHubIntegrationError)) {
          throw error;
        }
        const delayMs = this.computeRetryDelayMs(error, attempt);
        if (delayMs === null) {
          throw error;
        }
        if (delayMs > 0) {
          await this.sleepFn(delayMs);
        }
        attempt += 1;
      }
    }
  }

  private async fetchFileAtRef(
    owner: string,
    repo: string,
    filePath: string,
    refSha: string,
  ): Promise<{ content?: string; skippedReason?: string; rateLimit?: GitHubRateLimitInfo }> {
    const safePath = sanitizeRepoRelativePath(filePath);
    const cacheKey = `${owner}/${repo}@${refSha}:${safePath}`;
    const now = this.nowFn();

    if (this.contentCacheTtlMs > 0) {
      const cached = this.contentCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return { ...cached.value };
      }
    }

    const encodedPath = encodeRepoPathSegments(safePath);
    const { data, rateLimit } = await this.requestJson(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(refSha)}`,
    );
    const decoded = decodeContentResponse(data, this.maxFileBytes);
    if (this.contentCacheTtlMs > 0) {
      this.setBoundedCache(this.contentCache, cacheKey, {
        expiresAt: this.nowFn() + this.contentCacheTtlMs,
        value: decoded,
      });
    }
    return { ...decoded, rateLimit };
  }

  async fetchPullRequestSnapshot(
    prUrl: string,
    options?: FetchPullRequestOptions,
  ): Promise<GitHubPrSnapshot> {
    const parsed = parsePublicGitHubPrUrl(prUrl);
    const activeToken = this.resolveActiveToken();
    const includeContext = Boolean(options?.includeContextFiles);
    const prCacheKey = `${parsed.canonicalUrl}#maxFiles=${this.maxFiles}#ctx=${includeContext ? 1 : 0}`;
    const now = this.nowFn();

    if (this.prCacheTtlMs > 0) {
      const cached = this.prCache.get(prCacheKey);
      if (cached && cached.expiresAt > now) {
        const currentQuota = this.lastRateLimit ?? cached.snapshot.rateLimit;
        return {
          ...cached.snapshot,
          rateLimit: {
            ...currentQuota,
            authenticated: Boolean(activeToken),
            cached: true,
          },
        };
      }
    }

    const existingInFlight = this.inFlightSnapshots.get(prCacheKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const fetchPromise = this.executeFetchPullRequestSnapshot(
      parsed,
      prCacheKey,
      Boolean(activeToken),
      includeContext,
    );
    this.inFlightSnapshots.set(prCacheKey, fetchPromise);
    try {
      return await fetchPromise;
    } finally {
      this.inFlightSnapshots.delete(prCacheKey);
    }
  }

  private async fetchRepoContextCandidates(
    owner: string,
    repo: string,
    headSha: string,
    changedPaths: Set<string>,
    deadlineMs: number,
  ): Promise<Array<{ path: string; content: string }>> {
    if (this.nowFn() >= deadlineMs - 2000) return [];
    const changedCodeFiles = Array.from(changedPaths).filter((p) => fileFetchPriority(p) === 1);
    if (changedCodeFiles.length === 0) return [];

    try {
      const { data } = await this.requestJson(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(headSha)}?recursive=1`,
      );
      const rawTree = (data as { tree?: unknown })?.tree;
      if (!Array.isArray(rawTree)) return [];

      const changedDirs = new Set(
        changedCodeFiles.map((p) => {
          const idx = p.lastIndexOf('/');
          return idx >= 0 ? p.slice(0, idx) : '';
        }),
      );
      const changedRoots = new Set(changedCodeFiles.map((p) => p.split('/')[0] ?? p));

      const scored: Array<{ path: string; score: number }> = [];
      for (const entry of rawTree) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as { path?: unknown; type?: unknown; size?: unknown };
        if (item.type !== 'blob' || typeof item.path !== 'string') continue;
        if (typeof item.size === 'number' && item.size > 100_000) continue;

        let safePath: string;
        try {
          safePath = sanitizeRepoRelativePath(item.path);
        } catch {
          continue;
        }
        if (changedPaths.has(safePath) || shouldSkipRepoPath(safePath)) continue;
        if (fileFetchPriority(safePath) !== 1) continue;

        const dirIdx = safePath.lastIndexOf('/');
        const dir = dirIdx >= 0 ? safePath.slice(0, dirIdx) : '';
        const root = safePath.split('/')[0] ?? safePath;
        let score = 0;
        if (changedDirs.has(dir)) score += 4;
        if (changedRoots.has(root)) score += 2;
        if (/(?:^|\/)(?:index|main|app|server|routes?|handlers?|api|controller|service)\./i.test(safePath)) {
          score += 3;
        }
        if (score > 0) {
          scored.push({ path: safePath, score });
        }
      }

      scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
      const targets = scored.slice(0, RESOURCE_LIMITS.GITHUB_MAX_CONTEXT_FILES);
      const collected: Array<{ path: string; content: string }> = [];

      await runWithConcurrency(targets, RESOURCE_LIMITS.GITHUB_CONTENT_CONCURRENCY, async (target) => {
        if (this.nowFn() >= deadlineMs) return;
        try {
          const res = await this.fetchFileAtRef(owner, repo, target.path, headSha);
          if (res.content !== undefined) {
            collected.push({ path: target.path, content: res.content });
          }
        } catch {
          // Optional repo context lookup must never block primary PR analysis
        }
      });

      return collected;
    } catch {
      return [];
    }
  }

  private async executeFetchPullRequestSnapshot(
    parsed: ParsedGitHubPrUrl,
    prCacheKey: string,
    isAuthenticated: boolean,
    includeContext: boolean,
  ): Promise<GitHubPrSnapshot> {
    const basePath = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/pulls/${parsed.pullNumber}`;
    const deadlineMs = this.nowFn() + RESOURCE_LIMITS.GITHUB_TOTAL_BUDGET_MS;

    const prRes = await this.requestJson(basePath);
    const prMetaParsed = GitHubPrMetadataResponseSchema.safeParse(prRes.data);
    if (!prMetaParsed.success) {
      throw new GitHubIntegrationError(
        'GITHUB_INVALID_RESPONSE',
        'GitHub PR metadata missing required fields or SHAs.',
        undefined,
        false,
        prRes.rateLimit,
      );
    }
    const prMeta = prMetaParsed.data;

    let latestRateLimit = prRes.rateLimit;
    const validatedFiles: Array<{
      filename: string;
      status: GitHubPrFilePair['status'];
      previousFilename?: string;
      patch?: string;
    }> = [];
    const seenPaths = new Set<string>();

    for (let page = 1; page <= RESOURCE_LIMITS.GITHUB_MAX_PR_PAGES; page += 1) {
      const filesPath = page === 1 ? `${basePath}/files?per_page=100` : `${basePath}/files?per_page=100&page=${page}`;
      const filesRes = await this.requestJson(filesPath);
      latestRateLimit = filesRes.rateLimit;
      const pageParsed = GitHubPrFilesResponseSchema.safeParse(filesRes.data);
      if (!pageParsed.success) {
        throw new GitHubIntegrationError(
          'GITHUB_INVALID_RESPONSE',
          'GitHub PR files response failed validation.',
          undefined,
          false,
          filesRes.rateLimit,
        );
      }

      for (const item of pageParsed.data) {
        const safeName = sanitizeRepoRelativePath(item.filename);
        if (seenPaths.has(safeName)) continue;
        seenPaths.add(safeName);
        const status: GitHubPrFilePair['status'] =
          item.status === 'added' || item.status === 'removed' || item.status === 'renamed'
            ? item.status
            : 'modified';
        validatedFiles.push({
          filename: safeName,
          status,
          previousFilename: item.previous_filename ? sanitizeRepoRelativePath(item.previous_filename) : undefined,
          patch: item.patch,
        });
      }

      if (pageParsed.data.length < 100 || validatedFiles.length >= this.maxFiles) {
        break;
      }
    }

    const boundedFiles = validatedFiles.slice(0, this.maxFiles);
    const fullContentCap = isAuthenticated
      ? Math.min(boundedFiles.length, RESOURCE_LIMITS.GITHUB_AUTH_CONTENT_FILES)
      : Math.min(boundedFiles.length, RESOURCE_LIMITS.GITHUB_UNAUTH_CONTENT_FILES);

    const prioritizedIndices = boundedFiles
      .map((f, idx) => ({ idx, priority: fileFetchPriority(f.filename) }))
      .sort((a, b) => a.priority - b.priority || a.idx - b.idx)
      .slice(0, fullContentCap)
      .map((item) => item.idx);
    const fullContentSet = new Set(prioritizedIndices);

    const results: Array<GitHubPrFilePair | undefined> = new Array(boundedFiles.length);
    let patchFallbackCount = 0;

    // Fetch prioritized full file pairs concurrently within budget
    await runWithConcurrency(prioritizedIndices, RESOURCE_LIMITS.GITHUB_CONTENT_CONCURRENCY, async (idx) => {
      const file = boundedFiles[idx]!;
      let beforeContent: string | undefined;
      let afterContent: string | undefined;
      let skippedReason: string | undefined;

      if (this.nowFn() < deadlineMs) {
        if (file.status !== 'added') {
          const beforePath =
            file.status === 'renamed' && file.previousFilename ? file.previousFilename : file.filename;
          try {
            const res = await this.fetchFileAtRef(parsed.owner, parsed.repo, beforePath, prMeta.base.sha);
            beforeContent = res.content;
            if (res.rateLimit) latestRateLimit = res.rateLimit;
            if (res.skippedReason) skippedReason = res.skippedReason;
          } catch (err) {
            if (
              err instanceof GitHubIntegrationError &&
              (err.code === 'GITHUB_RATE_LIMITED' ||
                err.code === 'GITHUB_SECONDARY_RATE_LIMITED' ||
                err.code === 'GITHUB_AUTH_ERROR' ||
                err.code === 'GITHUB_FORBIDDEN')
            ) {
              throw err;
            }
            skippedReason = 'Could not retrieve base file content.';
          }
        }

        if (file.status !== 'removed' && this.nowFn() < deadlineMs) {
          try {
            const res = await this.fetchFileAtRef(parsed.owner, parsed.repo, file.filename, prMeta.head.sha);
            afterContent = res.content;
            if (res.rateLimit) latestRateLimit = res.rateLimit;
            if (res.skippedReason) skippedReason = res.skippedReason;
          } catch (err) {
            if (
              err instanceof GitHubIntegrationError &&
              (err.code === 'GITHUB_RATE_LIMITED' ||
                err.code === 'GITHUB_SECONDARY_RATE_LIMITED' ||
                err.code === 'GITHUB_AUTH_ERROR' ||
                err.code === 'GITHUB_FORBIDDEN')
            ) {
              throw err;
            }
            skippedReason = skippedReason ?? 'Could not retrieve head file content.';
          }
        }
      }

      if (
        beforeContent === undefined &&
        afterContent === undefined &&
        file.patch
      ) {
        const reconstructed = reconstructPatchSnapshots(file.patch, file.status);
        beforeContent = reconstructed.beforeContent;
        afterContent = reconstructed.afterContent;
        patchFallbackCount += 1;
        results[idx] = {
          path: file.filename,
          status: file.status,
          previousPath: file.previousFilename,
          patch: file.patch,
          beforeContent,
          afterContent,
          analysisMode: 'patch_fallback',
          skippedReason,
        };
        return;
      }

      results[idx] = {
        path: file.filename,
        status: file.status,
        previousPath: file.previousFilename,
        patch: file.patch,
        beforeContent,
        afterContent,
        analysisMode: beforeContent !== undefined || afterContent !== undefined ? 'full_content' : 'skipped',
        skippedReason,
      };
    });

    // Apply unified patch fallback to remaining files so zero PR files are silently omitted
    for (let idx = 0; idx < boundedFiles.length; idx += 1) {
      if (fullContentSet.has(idx) && results[idx]) continue;
      const file = boundedFiles[idx]!;
      if (file.patch) {
        const reconstructed = reconstructPatchSnapshots(file.patch, file.status);
        patchFallbackCount += 1;
        results[idx] = {
          path: file.filename,
          status: file.status,
          previousPath: file.previousFilename,
          patch: file.patch,
          beforeContent: reconstructed.beforeContent,
          afterContent: reconstructed.afterContent,
          analysisMode: 'patch_fallback',
          skippedReason:
            'Analyzed from PR unified diff patch (beyond bounded full-contents cap or time budget).',
        };
      } else {
        results[idx] = {
          path: file.filename,
          status: file.status,
          previousPath: file.previousFilename,
          analysisMode: 'skipped',
          skippedReason: 'No unified diff patch returned by GitHub (binary or empty change).',
        };
      }
    }

    const files = results.filter((f): f is GitHubPrFilePair => Boolean(f));
    const contextFiles =
      includeContext && isAuthenticated && boundedFiles.length <= 35
        ? await this.fetchRepoContextCandidates(
            parsed.owner,
            parsed.repo,
            prMeta.head.sha,
            new Set(boundedFiles.map((f) => f.filename)),
            deadlineMs,
          )
        : undefined;

    const snapshot: GitHubPrSnapshot = {
      metadata: {
        owner: parsed.owner,
        repo: parsed.repo,
        pullNumber: parsed.pullNumber,
        title: prMeta.title,
        state: prMeta.state,
        baseSha: prMeta.base.sha,
        headSha: prMeta.head.sha,
        htmlUrl: prMeta.html_url || parsed.canonicalUrl,
        totalChangedFiles: validatedFiles.length,
        truncatedFilesCount: Math.max(0, validatedFiles.length - boundedFiles.length),
        patchFallbackCount,
      },
      files,
      ...(contextFiles && contextFiles.length > 0 ? { contextFiles } : {}),
      rateLimit: {
        ...latestRateLimit,
        cached: false,
      },
    };

    if (this.prCacheTtlMs > 0) {
      this.setBoundedCache(this.prCache, prCacheKey, {
        expiresAt: this.nowFn() + this.prCacheTtlMs,
        snapshot,
      });
    }

    return snapshot;
  }
}

let sharedGitHubClient: GitHubClient | undefined;

/**
 * Returns a lazily initialized module-level GitHubClient so immutable SHA blob caches,
 * short-TTL PR snapshot caches, and observed quota headers persist across warm requests
 * (best-effort on serverless platforms).
 */
export function getSharedGitHubClient(): GitHubClient {
  if (!sharedGitHubClient) {
    sharedGitHubClient = new GitHubClient();
  }
  return sharedGitHubClient;
}

export function resetSharedGitHubClientForTests(): void {
  sharedGitHubClient = undefined;
}

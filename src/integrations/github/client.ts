import 'server-only';
import { getServerEnv } from '@/lib/env';
import { RESOURCE_LIMITS } from '@/lib/limits';
import {
  GitHubContentFileResponseSchema,
  GitHubPrFilesResponseSchema,
  GitHubPrMetadataResponseSchema,
} from '@/lib/validation';

/**
 * Official GitHub REST API Client (Read-Only)
 * Docs: https://docs.github.com/en/rest
 * Endpoints:
 *   - GET https://api.github.com/repos/{owner}/{repo}/pulls/{pull_number}
 *   - GET https://api.github.com/repos/{owner}/{repo}/pulls/{pull_number}/files
 *   - GET https://api.github.com/repos/{owner}/{repo}/contents/{path}?ref={sha}
 * Authentication: GITHUB_TOKEN (required for reliable live demos: 2 + 2N calls vs. 60 req/hr unauth).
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
  skippedReason?: string;
}

export interface GitHubRateLimitInfo {
  limit?: number;
  remaining?: number;
  resetAt?: string;
  authenticated: boolean;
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
  };
  files: GitHubPrFilePair[];
  rateLimit: GitHubRateLimitInfo;
}

export type GitHubErrorCode =
  | 'INVALID_GITHUB_URL'
  | 'SSRF_BLOCKED'
  | 'GITHUB_NOT_FOUND'
  | 'GITHUB_RATE_LIMITED'
  | 'GITHUB_TIMEOUT'
  | 'GITHUB_HTTP_ERROR'
  | 'GITHUB_INVALID_RESPONSE';

export class GitHubIntegrationError extends Error {
  readonly code: GitHubErrorCode;
  readonly statusCode?: number;
  readonly retryable: boolean;

  constructor(code: GitHubErrorCode, message: string, statusCode?: number, retryable = false) {
    super(message);
    this.name = 'GitHubIntegrationError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

export interface GitHubClientOptions {
  token?: string;
  timeoutMs?: number;
  maxFiles?: number;
  maxFileBytes?: number;
  fetchImpl?: typeof fetch;
}

const GITHUB_API_ORIGIN = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const OWNER_REPO_SEGMENT = /^[A-Za-z0-9_.-]+$/;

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

function extractRateLimit(headers: Headers, authenticated: boolean): GitHubRateLimitInfo {
  const limitRaw = headers.get('x-ratelimit-limit');
  const remainingRaw = headers.get('x-ratelimit-remaining');
  const resetRaw = headers.get('x-ratelimit-reset');

  const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined;
  const remaining = remainingRaw ? Number.parseInt(remainingRaw, 10) : undefined;
  const resetEpoch = resetRaw ? Number.parseInt(resetRaw, 10) : undefined;

  return {
    limit: limit !== undefined && Number.isFinite(limit) ? limit : undefined,
    remaining: remaining !== undefined && Number.isFinite(remaining) ? remaining : undefined,
    resetAt: resetEpoch !== undefined && Number.isFinite(resetEpoch) ? new Date(resetEpoch * 1000).toISOString() : undefined,
    authenticated,
  };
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

export class GitHubClient {
  private readonly token?: string;
  private readonly timeoutMs: number;
  private readonly maxFiles: number;
  private readonly maxFileBytes: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GitHubClientOptions = {}) {
    const env = getServerEnv();
    const rawToken = options.token !== undefined ? options.token : env.githubToken ?? '';
    this.token = rawToken.trim().length > 0 ? rawToken.trim() : undefined;
    this.timeoutMs = options.timeoutMs ?? RESOURCE_LIMITS.GITHUB_TIMEOUT_MS;
    this.maxFiles = Math.min(options.maxFiles ?? RESOURCE_LIMITS.GITHUB_MAX_FILES, RESOURCE_LIMITS.GITHUB_MAX_FILES);
    this.maxFileBytes = options.maxFileBytes ?? RESOURCE_LIMITS.MAX_SINGLE_FILE_BYTES;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
      'User-Agent': 'ChangeImpact-AI/0.1',
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    return headers;
  }

  private async requestJson(path: string): Promise<{ data: unknown; rateLimit: GitHubRateLimitInfo }> {
    const url = `${GITHUB_API_ORIGIN}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: this.buildHeaders(),
        redirect: 'error',
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new GitHubIntegrationError('GITHUB_TIMEOUT', `GitHub API timed out after ${this.timeoutMs}ms.`, undefined, true);
      }
      throw new GitHubIntegrationError('GITHUB_HTTP_ERROR', 'Failed to connect to GitHub API.', undefined, true);
    } finally {
      clearTimeout(timer);
    }

    const rateLimit = extractRateLimit(response.headers, Boolean(this.token));

    if (response.status === 404) {
      throw new GitHubIntegrationError(
        'GITHUB_NOT_FOUND',
        'Pull request or repository was not found (note: only public repositories are supported).',
        404,
      );
    }
    if (response.status === 403 || response.status === 429) {
      const resetNote = rateLimit.resetAt ? ` Resets at ${rateLimit.resetAt}.` : '';
      const tokenNote = this.token
        ? ''
        : ' Configure GITHUB_TOKEN on the server to raise limits from 60 to 5,000 req/hr.';
      throw new GitHubIntegrationError(
        'GITHUB_RATE_LIMITED',
        `GitHub API rate limit or secondary limit reached (HTTP ${response.status}).${resetNote}${tokenNote}`,
        response.status,
        true,
      );
    }
    if (!response.ok) {
      throw new GitHubIntegrationError(
        'GITHUB_HTTP_ERROR',
        `GitHub API returned HTTP ${response.status}.`,
        response.status,
        response.status >= 500,
      );
    }

    try {
      const data = await response.json();
      return { data, rateLimit };
    } catch {
      throw new GitHubIntegrationError('GITHUB_INVALID_RESPONSE', 'GitHub API returned invalid JSON.');
    }
  }

  private async fetchFileAtRef(
    owner: string,
    repo: string,
    filePath: string,
    refSha: string,
  ): Promise<{ content?: string; skippedReason?: string; rateLimit: GitHubRateLimitInfo }> {
    const safePath = sanitizeRepoRelativePath(filePath);
    const encodedPath = encodeRepoPathSegments(safePath);
    const { data, rateLimit } = await this.requestJson(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(refSha)}`,
    );
    return { ...decodeContentResponse(data, this.maxFileBytes), rateLimit };
  }

  async fetchPullRequestSnapshot(prUrl: string): Promise<GitHubPrSnapshot> {
    const parsed = parsePublicGitHubPrUrl(prUrl);
    const basePath = `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/pulls/${parsed.pullNumber}`;

    const prRes = await this.requestJson(basePath);
    const prMetaParsed = GitHubPrMetadataResponseSchema.safeParse(prRes.data);
    if (!prMetaParsed.success) {
      throw new GitHubIntegrationError(
        'GITHUB_INVALID_RESPONSE',
        'GitHub PR metadata missing required fields or SHAs.',
      );
    }
    const prMeta = prMetaParsed.data;

    const filesRes = await this.requestJson(`${basePath}/files?per_page=100`);
    const allChangedParsed = GitHubPrFilesResponseSchema.safeParse(filesRes.data);
    if (!allChangedParsed.success) {
      throw new GitHubIntegrationError('GITHUB_INVALID_RESPONSE', 'GitHub PR files response failed validation.');
    }

    const validatedFiles = allChangedParsed.data.map((item) => {
      const status: GitHubPrFilePair['status'] =
        item.status === 'added' || item.status === 'removed' || item.status === 'renamed'
          ? item.status
          : 'modified';
      return {
        filename: sanitizeRepoRelativePath(item.filename),
        status,
        previousFilename: item.previous_filename ? sanitizeRepoRelativePath(item.previous_filename) : undefined,
        patch: item.patch,
      };
    });

    const boundedFiles = validatedFiles.slice(0, this.maxFiles);
    let latestRateLimit = filesRes.rateLimit;

    const files: GitHubPrFilePair[] = [];
    for (const file of boundedFiles) {
      let beforeContent: string | undefined;
      let afterContent: string | undefined;
      let skippedReason: string | undefined;

      if (file.status !== 'added') {
        const beforePath = file.status === 'renamed' && file.previousFilename ? file.previousFilename : file.filename;
        try {
          const res = await this.fetchFileAtRef(parsed.owner, parsed.repo, beforePath, prMeta.base.sha);
          beforeContent = res.content;
          latestRateLimit = res.rateLimit;
          if (res.skippedReason) skippedReason = res.skippedReason;
        } catch (err) {
          if (err instanceof GitHubIntegrationError && err.code === 'GITHUB_RATE_LIMITED') {
            throw err;
          }
          skippedReason = 'Could not retrieve base file content.';
        }
      }

      if (file.status !== 'removed') {
        try {
          const res = await this.fetchFileAtRef(parsed.owner, parsed.repo, file.filename, prMeta.head.sha);
          afterContent = res.content;
          latestRateLimit = res.rateLimit;
          if (res.skippedReason) skippedReason = res.skippedReason;
        } catch (err) {
          if (err instanceof GitHubIntegrationError && err.code === 'GITHUB_RATE_LIMITED') {
            throw err;
          }
          skippedReason = skippedReason ?? 'Could not retrieve head file content.';
        }
      }

      files.push({
        path: file.filename,
        status: file.status,
        previousPath: file.previousFilename,
        patch: file.patch,
        beforeContent,
        afterContent,
        skippedReason,
      });
    }

    return {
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
      },
      files,
      rateLimit: latestRateLimit,
    };
  }
}

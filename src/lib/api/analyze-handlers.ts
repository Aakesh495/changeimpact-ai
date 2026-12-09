import { NextResponse } from 'next/server';
import { analyzeCodeSnapshotPair, type PipelineDependencies } from '@/engines/pipeline';
import {
  getSharedGitHubClient,
  GitHubClient,
  GitHubIntegrationError,
} from '@/integrations/github/client';
import { getDemoScenario } from '@/lib/fixtures/demo-scenario';
import { RESOURCE_LIMITS } from '@/lib/limits';
import { analyzeRateLimiter, getClientKeyFromHeaders } from '@/lib/limits/rate-limit';
import { extractSafeZipFiles } from '@/lib/security/archive';
import { sanitizeUploadPath, shouldSkipRepoPath } from '@/lib/security/path';
import {
  AnalyzeDemoRequestSchema,
  AnalyzeGithubRequestSchema,
  AnalyzeUploadJsonRequestSchema,
  AppError,
  createRequestId,
  okEnvelope,
  toSafeErrorPayload,
} from '@/lib/validation';
import type { CodeFileEntry, EngineeringImpactReport, GitHubRateLimit } from '@/types/analysis';

function buildReportSuccessResponse(
  report: EngineeringImpactReport,
  requestId: string,
  startedAt: number,
  githubRateLimit?: GitHubRateLimit,
): NextResponse {
  return NextResponse.json(
    okEnvelope(
      report,
      requestId,
      report.meta?.totalMs ?? Date.now() - startedAt,
      report.meta?.stageDurationsMs,
      githubRateLimit,
    ),
    { status: 200 },
  );
}

function sanitizeFileEntries(entries: CodeFileEntry[]): CodeFileEntry[] {
  if (entries.length > RESOURCE_LIMITS.MAX_FILES_PER_SNAPSHOT) {
    throw new AppError(
      'FILE_LIMIT_EXCEEDED',
      `Snapshot exceeds maximum ${RESOURCE_LIMITS.MAX_FILES_PER_SNAPSHOT} files.`,
      413,
    );
  }

  const normalized: CodeFileEntry[] = [];
  for (const entry of entries) {
    const safePath = sanitizeUploadPath(entry.path);
    if (shouldSkipRepoPath(safePath)) continue;
    const byteLen = Buffer.byteLength(entry.content, 'utf8');
    if (byteLen > RESOURCE_LIMITS.MAX_SINGLE_FILE_BYTES) {
      throw new AppError(
        'FILE_LIMIT_EXCEEDED',
        `File ${safePath} exceeds ${RESOURCE_LIMITS.MAX_SINGLE_FILE_BYTES} byte limit.`,
        413,
      );
    }
    normalized.push({ path: safePath, content: entry.content });
  }
  return normalized;
}

async function extractFormSnapshot(
  form: FormData,
  archiveField: string,
  filesField: string,
): Promise<CodeFileEntry[]> {
  const archive = form.get(archiveField);
  if (archive instanceof File && archive.size > 0) {
    const bytes = new Uint8Array(await archive.arrayBuffer());
    return extractSafeZipFiles(bytes).files;
  }

  const rawFiles = form.getAll(filesField).filter((item): item is File => item instanceof File);
  if (rawFiles.length > RESOURCE_LIMITS.MAX_FILES_PER_SNAPSHOT) {
    throw new AppError(
      'FILE_LIMIT_EXCEEDED',
      `Snapshot exceeds maximum ${RESOURCE_LIMITS.MAX_FILES_PER_SNAPSHOT} files.`,
      413,
    );
  }

  const collected: CodeFileEntry[] = [];
  for (const file of rawFiles) {
    const safePath = sanitizeUploadPath(file.name);
    if (shouldSkipRepoPath(safePath)) continue;
    if (file.size > RESOURCE_LIMITS.MAX_SINGLE_FILE_BYTES) {
      throw new AppError(
        'FILE_LIMIT_EXCEEDED',
        `File ${safePath} exceeds ${RESOURCE_LIMITS.MAX_SINGLE_FILE_BYTES} byte limit.`,
        413,
      );
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.includes(0)) continue;
    collected.push({
      path: safePath,
      content: new TextDecoder('utf-8', { fatal: false }).decode(bytes),
    });
  }
  return collected;
}

export async function handleAnalyzeUpload(
  request: Request,
  deps?: PipelineDependencies,
): Promise<NextResponse> {
  const requestId = createRequestId();
  const startedAt = Date.now();

  try {
    analyzeRateLimiter.check(getClientKeyFromHeaders(request.headers));

    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredBytes = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(declaredBytes) && declaredBytes > RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES) {
        throw new AppError(
          'FILE_LIMIT_EXCEEDED',
          `Request body exceeds ${RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES} byte cap (4 MB).`,
          413,
        );
      }
    }

    const contentType = request.headers.get('content-type') ?? '';
    let projectName = 'uploaded-project';
    let sourceType: 'upload' | 'snippet' = 'upload';
    let beforeFiles: CodeFileEntry[] = [];
    let afterFiles: CodeFileEntry[] = [];
    let includeAiExplanation = true;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const rawName = form.get('projectName');
      if (typeof rawName === 'string' && rawName.trim().length > 0) {
        projectName = rawName.trim().slice(0, 120);
      }
      includeAiExplanation = form.get('includeAiExplanation') !== 'false';
      beforeFiles = await extractFormSnapshot(form, 'beforeArchive', 'beforeFiles');
      afterFiles = await extractFormSnapshot(form, 'afterArchive', 'afterFiles');
    } else {
      const rawBody = await request.text();
      if (Buffer.byteLength(rawBody, 'utf8') > RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES) {
        throw new AppError(
          'FILE_LIMIT_EXCEEDED',
          `Request body exceeds ${RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES} byte cap (4 MB).`,
          413,
        );
      }
      let json: unknown;
      try {
        json = JSON.parse(rawBody);
      } catch {
        throw new AppError('VALIDATION_ERROR', 'Invalid JSON request body.', 400);
      }
      const parsed = AnalyzeUploadJsonRequestSchema.parse(json);
      projectName = parsed.projectName ?? projectName;
      sourceType = parsed.inputMode === 'snippet' ? 'snippet' : 'upload';
      includeAiExplanation = parsed.includeAiExplanation ?? true;
      beforeFiles = sanitizeFileEntries(parsed.beforeFiles);
      afterFiles = sanitizeFileEntries(parsed.afterFiles);
    }

    if (beforeFiles.length === 0 && afterFiles.length === 0) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Provide at least one baseline or modified source file.',
        400,
      );
    }

    const report = await analyzeCodeSnapshotPair(
      {
        sourceType,
        projectName,
        beforeFiles,
        afterFiles,
      },
      { ...deps, includeAiExplanation },
    );

    return buildReportSuccessResponse(report, requestId, startedAt);
  } catch (error) {
    const safe = toSafeErrorPayload(error, requestId);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}

function mapGitHubError(err: GitHubIntegrationError): AppError {
  switch (err.code) {
    case 'INVALID_GITHUB_URL':
      return new AppError('INVALID_GITHUB_URL', err.message, 400, false);
    case 'SSRF_BLOCKED':
      return new AppError('SSRF_BLOCKED', err.message, 403, false);
    case 'GITHUB_AUTH_ERROR':
      return new AppError('GITHUB_AUTH_ERROR', err.message, 401, false);
    case 'GITHUB_FORBIDDEN':
      return new AppError('GITHUB_FORBIDDEN', err.message, 403, false);
    case 'GITHUB_NOT_FOUND':
      return new AppError('GITHUB_NOT_FOUND', err.message, 404, false);
    case 'GITHUB_RATE_LIMITED':
      return new AppError('GITHUB_RATE_LIMITED', err.message, 429, true);
    case 'GITHUB_SECONDARY_RATE_LIMITED':
      return new AppError('GITHUB_SECONDARY_RATE_LIMITED', err.message, 429, true);
    case 'GITHUB_TIMEOUT':
      return new AppError('ANALYSIS_TIMEOUT', err.message, 504, true);
    default:
      return new AppError('INTERNAL_ERROR', err.message, err.statusCode ?? 502, err.retryable);
  }
}

export async function handleAnalyzeGithub(
  request: Request,
  deps?: PipelineDependencies & { githubClient?: Pick<GitHubClient, 'fetchPullRequestSnapshot'> },
): Promise<NextResponse> {
  const requestId = createRequestId();
  const startedAt = Date.now();

  try {
    analyzeRateLimiter.check(getClientKeyFromHeaders(request.headers));

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new AppError('VALIDATION_ERROR', 'Invalid JSON request body.', 400);
    }

    const parsed = AnalyzeGithubRequestSchema.parse(body);
    const client = deps?.githubClient ?? getSharedGitHubClient();
    const prSnapshot = await client.fetchPullRequestSnapshot(parsed.prUrl, {
      includeContextFiles: true,
    });

    const beforeFiles: CodeFileEntry[] = [];
    const afterFiles: CodeFileEntry[] = [];

    for (const file of prSnapshot.files) {
      if (file.beforeContent !== undefined) {
        beforeFiles.push({ path: file.path, content: file.beforeContent });
      }
      if (file.afterContent !== undefined) {
        afterFiles.push({ path: file.path, content: file.afterContent });
      }
    }

    const report = await analyzeCodeSnapshotPair(
      {
        sourceType: 'github_pr',
        projectName: `${prSnapshot.metadata.owner}/${prSnapshot.metadata.repo}#${prSnapshot.metadata.pullNumber}`,
        beforeFiles,
        afterFiles,
      },
      {
        ...deps,
        contextFiles: prSnapshot.contextFiles,
        includeAiExplanation: parsed.includeAiExplanation ?? true,
      },
    );

    const patchFallbackFiles = prSnapshot.files.filter((f) => f.analysisMode === 'patch_fallback');
    if (patchFallbackFiles.length > 0) {
      report.confidenceAndLimitations.informationalNotes.unshift(
        `${patchFallbackFiles.length} PR file(s) analyzed from unified diff patch hunks (${patchFallbackFiles
          .slice(0, 5)
          .map((f) => f.path)
          .join(', ')}${patchFallbackFiles.length > 5 ? ', ...' : ''}).`,
      );
    }

    if (prSnapshot.contextFiles && prSnapshot.contextFiles.length > 0) {
      report.confidenceAndLimitations.informationalNotes.unshift(
        `Fetched ${prSnapshot.contextFiles.length} unchanged repository source file(s) from PR head tree to resolve downstream reverse dependencies.`,
      );
    }

    if (prSnapshot.metadata.truncatedFilesCount > 0) {
      report.confidenceAndLimitations.limitations.unshift(
        `GitHub PR modified ${prSnapshot.metadata.totalChangedFiles} files; bounded analysis to ${prSnapshot.files.length} files (${prSnapshot.metadata.truncatedFilesCount} omitted beyond 200-file snapshot limit).`,
      );
    }

    if (report.meta) {
      report.meta = {
        ...report.meta,
        githubRateLimit: prSnapshot.rateLimit,
      };
    }

    return buildReportSuccessResponse(
      report,
      requestId,
      startedAt,
      prSnapshot.rateLimit,
    );
  } catch (error) {
    const githubRateLimit =
      error instanceof GitHubIntegrationError ? error.rateLimit : undefined;
    const mapped = error instanceof GitHubIntegrationError ? mapGitHubError(error) : error;
    const safe = toSafeErrorPayload(mapped, requestId, githubRateLimit);
    const headers: Record<string, string> = {};
    if (
      safe.status === 429 &&
      githubRateLimit?.retryAfterSeconds !== undefined
    ) {
      headers['Retry-After'] = String(githubRateLimit.retryAfterSeconds);
    }
    return NextResponse.json(safe.body, { status: safe.status, headers });
  }
}

export async function handleAnalyzeDemo(
  request: Request,
  deps?: PipelineDependencies,
): Promise<NextResponse> {
  const requestId = createRequestId();
  const startedAt = Date.now();

  try {
    analyzeRateLimiter.check(getClientKeyFromHeaders(request.headers));

    let raw: unknown = {};
    const text = await request.text();
    if (text.trim().length > 0) {
      try {
        raw = JSON.parse(text);
      } catch {
        throw new AppError('VALIDATION_ERROR', 'Invalid JSON request body.', 400);
      }
    }

    const parsed = AnalyzeDemoRequestSchema.parse(raw);
    const snapshot = getDemoScenario(parsed.scenarioId ?? 'polyglot-auth-billing-change');
    const report = await analyzeCodeSnapshotPair(snapshot, {
      ...deps,
      includeAiExplanation: parsed.includeAiExplanation ?? deps?.includeAiExplanation ?? true,
    });

    return buildReportSuccessResponse(report, requestId, startedAt);
  } catch (error) {
    const safe = toSafeErrorPayload(error, requestId);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}

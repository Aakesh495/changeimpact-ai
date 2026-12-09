import { NextResponse } from 'next/server';
import { analyzeCodeSnapshotPair } from '@/engines/pipeline';
import { GitHubClient, GitHubIntegrationError } from '@/integrations/github/client';
import { analyzeRateLimiter, getClientKeyFromHeaders } from '@/lib/limits/rate-limit';
import {
  AnalyzeGithubRequestSchema,
  AppError,
  createRequestId,
  okEnvelope,
  toSafeErrorPayload,
} from '@/lib/validation';
import type { CodeFileEntry } from '@/types/analysis';

function mapGitHubError(err: GitHubIntegrationError): AppError {
  switch (err.code) {
    case 'INVALID_GITHUB_URL':
      return new AppError('INVALID_GITHUB_URL', err.message, 400, false);
    case 'SSRF_BLOCKED':
      return new AppError('SSRF_BLOCKED', err.message, 403, false);
    case 'GITHUB_NOT_FOUND':
      return new AppError('GITHUB_NOT_FOUND', err.message, 404, false);
    case 'GITHUB_RATE_LIMITED':
      return new AppError('GITHUB_RATE_LIMITED', err.message, 429, true);
    case 'GITHUB_TIMEOUT':
      return new AppError('ANALYSIS_TIMEOUT', err.message, 504, true);
    default:
      return new AppError('INTERNAL_ERROR', err.message, err.statusCode ?? 502, err.retryable);
  }
}

export async function POST(request: Request): Promise<NextResponse> {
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
    const client = new GitHubClient();
    const prSnapshot = await client.fetchPullRequestSnapshot(parsed.prUrl);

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
      { includeAiExplanation: parsed.includeAiExplanation ?? true },
    );

    if (prSnapshot.metadata.truncatedFilesCount > 0) {
      report.confidenceAndLimitations.notes.unshift(
        `GitHub PR modified ${prSnapshot.metadata.totalChangedFiles} files; bounded analysis to first ${prSnapshot.files.length} files (${prSnapshot.metadata.truncatedFilesCount} omitted).`,
      );
    }

    return NextResponse.json(okEnvelope(report, requestId, Date.now() - startedAt), {
      status: 200,
    });
  } catch (error) {
    const mapped = error instanceof GitHubIntegrationError ? mapGitHubError(error) : error;
    const safe = toSafeErrorPayload(mapped, requestId);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}

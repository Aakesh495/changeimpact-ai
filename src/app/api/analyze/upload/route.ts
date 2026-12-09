import { NextResponse } from 'next/server';
import { analyzeCodeSnapshotPair } from '@/engines/pipeline';
import { RESOURCE_LIMITS } from '@/lib/limits';
import { analyzeRateLimiter, getClientKeyFromHeaders } from '@/lib/limits/rate-limit';
import { extractSafeZipFiles } from '@/lib/security/archive';
import { sanitizeUploadPath, shouldSkipRepoPath } from '@/lib/security/path';
import {
  AnalyzeUploadJsonRequestSchema,
  AppError,
  createRequestId,
  okEnvelope,
  toSafeErrorPayload,
} from '@/lib/validation';
import type { CodeFileEntry } from '@/types/analysis';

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

export async function POST(request: Request): Promise<NextResponse> {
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
      { includeAiExplanation },
    );

    return NextResponse.json(okEnvelope(report, requestId, Date.now() - startedAt), {
      status: 200,
    });
  } catch (error) {
    const safe = toSafeErrorPayload(error, requestId);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}

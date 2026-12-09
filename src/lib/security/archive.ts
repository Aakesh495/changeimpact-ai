import { unzipSync } from 'fflate';
import { RESOURCE_LIMITS } from '@/lib/limits';
import { sanitizeUploadPath, shouldSkipRepoPath } from '@/lib/security/path';
import { AppError } from '@/lib/validation';
import type { CodeFileEntry } from '@/types/analysis';

export interface SafeZipResult {
  files: CodeFileEntry[];
  skippedFiles: string[];
}

export function extractSafeZipFiles(zipBytes: Uint8Array): SafeZipResult {
  if (zipBytes.byteLength > RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES) {
    throw new AppError(
      'FILE_LIMIT_EXCEEDED',
      `Archive exceeds ${RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES} byte limit.`,
      413,
    );
  }

  let rawUncompressedTotal = 0;
  let entryCount = 0;

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zipBytes, {
      filter(file) {
        entryCount += 1;
        if (entryCount > RESOURCE_LIMITS.MAX_FILES_PER_SNAPSHOT * 3) {
          return false;
        }
        rawUncompressedTotal += file.originalSize;
        if (rawUncompressedTotal > RESOURCE_LIMITS.MAX_UNCOMPRESSED_ARCHIVE_BYTES) {
          return false;
        }
        return !file.name.endsWith('/');
      },
    });
  } catch {
    throw new AppError('ARCHIVE_UNSAFE', 'Uploaded archive is corrupted or unreadable.', 400);
  }

  if (rawUncompressedTotal > RESOURCE_LIMITS.MAX_UNCOMPRESSED_ARCHIVE_BYTES) {
    throw new AppError(
      'FILE_LIMIT_EXCEEDED',
      `Uncompressed archive exceeds ${RESOURCE_LIMITS.MAX_UNCOMPRESSED_ARCHIVE_BYTES} bytes.`,
      413,
    );
  }

  const compressedBasis = Math.max(1, zipBytes.byteLength);
  if (rawUncompressedTotal / compressedBasis > RESOURCE_LIMITS.MAX_ARCHIVE_COMPRESSION_RATIO) {
    throw new AppError(
      'ARCHIVE_UNSAFE',
      'Archive compression ratio exceeds safe limits (potential zip bomb).',
      400,
    );
  }

  const files: CodeFileEntry[] = [];
  const skippedFiles: string[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: false });

  for (const [rawName, data] of Object.entries(entries)) {
    const safePath = sanitizeUploadPath(rawName);
    if (shouldSkipRepoPath(safePath)) {
      skippedFiles.push(`${safePath} (ignored directory)`);
      continue;
    }
    if (files.length >= RESOURCE_LIMITS.MAX_FILES_PER_SNAPSHOT) {
      throw new AppError(
        'FILE_LIMIT_EXCEEDED',
        `Snapshot exceeds maximum ${RESOURCE_LIMITS.MAX_FILES_PER_SNAPSHOT} files.`,
        413,
      );
    }
    if (data.byteLength > RESOURCE_LIMITS.MAX_SINGLE_FILE_BYTES) {
      skippedFiles.push(`${safePath} (exceeds 512 KB cap)`);
      continue;
    }
    if (data.includes(0)) {
      skippedFiles.push(`${safePath} (binary file skipped)`);
      continue;
    }

    files.push({
      path: safePath,
      content: decoder.decode(data),
    });
  }

  return { files, skippedFiles };
}

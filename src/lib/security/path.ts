import { AppError } from '@/lib/validation';

const SKIPPED_PREFIXES = ['node_modules/', '.git/', '__pycache__/', '.next/', 'dist/', 'coverage/'];

export function shouldSkipRepoPath(normalizedPath: string): boolean {
  return SKIPPED_PREFIXES.some(
    (prefix) => normalizedPath === prefix.slice(0, -1) || normalizedPath.startsWith(prefix) || normalizedPath.includes(`/${prefix}`),
  );
}

export function sanitizeUploadPath(rawPath: string): string {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new AppError('ARCHIVE_UNSAFE', 'File path cannot be empty.', 400);
  }
  if (rawPath.includes('\0')) {
    throw new AppError('ARCHIVE_UNSAFE', 'File path contains invalid null byte.', 400);
  }
  if (/^[A-Za-z]:/.test(rawPath) || rawPath.startsWith('/') || rawPath.startsWith('\\')) {
    throw new AppError('ARCHIVE_UNSAFE', `Absolute file paths are not allowed: ${rawPath}`, 400);
  }

  const normalized = rawPath.replace(/\\/g, '/').replace(/\/+/g, '/');
  const segments = normalized.split('/');
  if (segments.some((seg) => seg.length === 0 || seg === '.' || seg === '..')) {
    throw new AppError('ARCHIVE_UNSAFE', `Path traversal segment rejected: ${rawPath}`, 400);
  }

  return normalized;
}

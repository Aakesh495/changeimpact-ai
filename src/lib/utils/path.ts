/**
 * Normalizes path separators to POSIX forward slashes and strips leading slashes.
 */
export function toPosixPath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

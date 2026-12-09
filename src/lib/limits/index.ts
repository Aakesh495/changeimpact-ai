/**
 * Resource, payload, and timeout limits for ChangeImpact AI.
 *
 * NOTE: Any in-memory rate limiters or TTL caches built on top of these constants
 * are best-effort per warm serverless instance on Vercel and do not share state
 * across cold starts or concurrent function instances.
 */
export const RESOURCE_LIMITS = {
  /**
   * Max HTTP request body size (4 MB) to stay safely under Vercel's 4.5 MB
   * serverless function payload limit.
   */
  MAX_REQUEST_BODY_BYTES: 4 * 1024 * 1024,
  MAX_UNCOMPRESSED_ARCHIVE_BYTES: 25 * 1024 * 1024,
  MAX_FILES_PER_SNAPSHOT: 200,
  MAX_SINGLE_FILE_BYTES: 512 * 1024,
  MAX_ARCHIVE_COMPRESSION_RATIO: 100,
  MAX_AST_LINES_PER_FILE: 10_000,
  MAX_GRAPH_TRAVERSAL_DEPTH: 6,
  /**
   * GitHub PR changed-file cap and bounded fetching controls.
   * Paginates `/pulls/{n}/files` up to GITHUB_MAX_PR_PAGES * 100 entries (capped at 200 files).
   * Full `/contents` pairs are prioritized & capped (40 authenticated / 15 unauthenticated)
   * with unified-patch fallback for remaining files so zero changed files are silently omitted.
   */
  GITHUB_MAX_FILES: 200,
  GITHUB_MAX_PR_PAGES: 3,
  GITHUB_AUTH_CONTENT_FILES: 40,
  GITHUB_UNAUTH_CONTENT_FILES: 15,
  GITHUB_CONTENT_CONCURRENCY: 4,
  GITHUB_MAX_CONTEXT_FILES: 8,
  GITHUB_TOTAL_BUDGET_MS: 12_000,
  GITHUB_TIMEOUT_MS: 10_000,
  GITHUB_MAX_RETRIES: 2,
  GITHUB_RETRY_BASE_MS: 500,
  GITHUB_MAX_RETRY_WAIT_MS: 5_000,
  GITHUB_PR_CACHE_TTL_MS: 60_000,
  GITHUB_CONTENT_CACHE_TTL_MS: 10 * 60 * 1000,
  GITHUB_CACHE_MAX_ENTRIES: 200,
  GEMINI_TIMEOUT_MS: 18_000,
  OSV_TIMEOUT_MS: 4_500,
  OSV_TOTAL_BUDGET_MS: 5_000,
  OSV_DETAIL_CONCURRENCY: 5,
  OSV_CACHE_TTL_MS: 5 * 60 * 1000,
  ANALYSIS_TIMEOUT_MS: 25_000,
} as const;

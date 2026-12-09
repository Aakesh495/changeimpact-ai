import 'server-only';
import { getServerEnv } from '@/lib/env';
import { RESOURCE_LIMITS } from '@/lib/limits';
import {
  OsvQueryBatchResponseSchema,
  OsvVulnerabilityDetailResponseSchema,
} from '@/lib/validation';

/**
 * Official OSV.dev REST API v1 Client
 * Docs: https://google.github.io/osv.dev/api/
 * Endpoints:
 *   - POST https://api.osv.dev/v1/querybatch (max 1,000 queries per batch)
 *   - GET  https://api.osv.dev/v1/vulns/{id}
 * Authentication: None required.
 * Note: In-memory TTL cache is best-effort per warm serverless instance.
 */

export type OsvEcosystem =
  | 'npm'
  | 'PyPI'
  | 'Go'
  | 'crates.io'
  | 'Maven'
  | 'Packagist'
  | 'NuGet'
  | 'RubyGems'
  | 'Pub';

export interface OsvPackageQuery {
  ecosystem: OsvEcosystem;
  name: string;
  version: string;
}

export interface OsvVulnerabilitySummary {
  id: string;
  modified?: string;
  summary?: string;
  severity?: 'critical' | 'high' | 'medium' | 'low' | 'unknown';
  fixedVersions: string[];
  references: string[];
}

export interface OsvQueryResult {
  query: OsvPackageQuery;
  vulnerabilities: OsvVulnerabilitySummary[];
}

export interface OsvBatchResponse {
  results: OsvQueryResult[];
  cachedCount: number;
  liveQueriedCount: number;
  degraded: boolean;
  warning?: string;
}

export class OsvIntegrationError extends Error {
  readonly code: 'OSV_TIMEOUT' | 'OSV_HTTP_ERROR' | 'OSV_INVALID_RESPONSE' | 'OSV_NETWORK_ERROR';
  readonly statusCode?: number;

  constructor(
    code: 'OSV_TIMEOUT' | 'OSV_HTTP_ERROR' | 'OSV_INVALID_RESPONSE' | 'OSV_NETWORK_ERROR',
    message: string,
    statusCode?: number,
  ) {
    super(message);
    this.name = 'OsvIntegrationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface OsvClientOptions {
  baseUrl?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  fetchFullDetails?: boolean;
  maxDetailLookups?: number;
}

const MAX_QUERIES_PER_BATCH = 1000;
const DEFAULT_MAX_DETAIL_LOOKUPS = 15;

interface CacheEntry {
  expiresAt: number;
  vulnerabilities: OsvVulnerabilitySummary[];
}

function mapSeverity(rawSeverity: string | undefined): OsvVulnerabilitySummary['severity'] {
  if (!rawSeverity) return 'unknown';
  const sev = rawSeverity.toLowerCase();
  if (sev === 'critical' || sev === 'high' || sev === 'medium' || sev === 'low') {
    return sev;
  }
  if (sev === 'moderate') return 'medium';
  return 'unknown';
}

export class OsvClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly fetchFullDetails: boolean;
  private readonly maxDetailLookups: number;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: OsvClientOptions = {}) {
    const rawBase = options.baseUrl ?? getServerEnv().osvApiBaseUrl;
    const parsedBase = new URL(rawBase);
    if (parsedBase.protocol !== 'https:') {
      throw new Error('OSV_API_BASE_URL must use https://');
    }
    this.baseUrl = parsedBase.origin;
    this.timeoutMs = options.timeoutMs ?? RESOURCE_LIMITS.OSV_TIMEOUT_MS;
    this.cacheTtlMs = options.cacheTtlMs ?? RESOURCE_LIMITS.OSV_CACHE_TTL_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.fetchFullDetails = options.fetchFullDetails ?? true;
    this.maxDetailLookups = options.maxDetailLookups ?? DEFAULT_MAX_DETAIL_LOOKUPS;
  }

  private getCacheKey(query: OsvPackageQuery): string {
    return `${query.ecosystem}:${query.name}@${query.version}`;
  }

  private async fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new OsvIntegrationError('OSV_TIMEOUT', `OSV.dev request timed out after ${this.timeoutMs}ms.`);
      }
      throw new OsvIntegrationError(
        'OSV_NETWORK_ERROR',
        error instanceof Error ? `OSV.dev network error: ${error.message}` : 'OSV.dev network error.',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async getVulnerabilityById(vulnId: string): Promise<OsvVulnerabilitySummary> {
    const encodedId = encodeURIComponent(vulnId.trim());
    const response = await this.fetchWithTimeout(`${this.baseUrl}/v1/vulns/${encodedId}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) {
      throw new OsvIntegrationError(
        'OSV_HTTP_ERROR',
        `OSV.dev returned HTTP ${response.status} for vulnerability ${vulnId}.`,
        response.status,
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      throw new OsvIntegrationError('OSV_INVALID_RESPONSE', 'OSV.dev returned non-JSON vulnerability detail.');
    }

    const parsed = OsvVulnerabilityDetailResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new OsvIntegrationError('OSV_INVALID_RESPONSE', 'OSV vulnerability detail failed schema validation.');
    }

    const fixed = new Set<string>();
    for (const affected of parsed.data.affected ?? []) {
      for (const range of affected.ranges ?? []) {
        for (const evt of range.events ?? []) {
          if (evt.fixed && evt.fixed.trim().length > 0) {
            fixed.add(evt.fixed);
          }
        }
      }
    }

    const references: string[] = [];
    for (const ref of parsed.data.references ?? []) {
      if (!ref.url) continue;
      try {
        const parsedUrl = new URL(ref.url);
        if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
          references.push(parsedUrl.toString());
        }
      } catch {
        // Ignore malformed external reference URLs
      }
      if (references.length >= 5) break;
    }

    return {
      id: parsed.data.id,
      modified: parsed.data.modified,
      summary: parsed.data.summary ?? parsed.data.details?.slice(0, 280),
      severity: mapSeverity(parsed.data.database_specific?.severity),
      fixedVersions: Array.from(fixed),
      references,
    };
  }

  async queryBatch(queries: OsvPackageQuery[]): Promise<OsvBatchResponse> {
    if (queries.length === 0) {
      return { results: [], cachedCount: 0, liveQueriedCount: 0, degraded: false };
    }

    const now = Date.now();
    const resultsMap = new Map<string, OsvVulnerabilitySummary[]>();
    const uncachedQueries: OsvPackageQuery[] = [];
    let cachedCount = 0;

    for (const q of queries) {
      const key = this.getCacheKey(q);
      const cached = this.cache.get(key);
      if (cached && cached.expiresAt > now) {
        resultsMap.set(key, cached.vulnerabilities);
        cachedCount += 1;
      } else if (!resultsMap.has(key)) {
        resultsMap.set(key, []);
        uncachedQueries.push(q);
      }
    }

    let liveQueriedCount = 0;
    const detailCache = new Map<string, OsvVulnerabilitySummary>();

    for (let offset = 0; offset < uncachedQueries.length; offset += MAX_QUERIES_PER_BATCH) {
      const chunk = uncachedQueries.slice(offset, offset + MAX_QUERIES_PER_BATCH);
      const response = await this.fetchWithTimeout(`${this.baseUrl}/v1/querybatch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          queries: chunk.map((q) => ({
            package: {
              name: q.name,
              ecosystem: q.ecosystem,
            },
            version: q.version,
          })),
        }),
      });

      if (!response.ok) {
        throw new OsvIntegrationError(
          'OSV_HTTP_ERROR',
          `OSV.dev querybatch returned HTTP ${response.status}.`,
          response.status,
        );
      }

      let rawJson: unknown;
      try {
        rawJson = await response.json();
      } catch {
        throw new OsvIntegrationError('OSV_INVALID_RESPONSE', 'OSV.dev querybatch returned invalid JSON.');
      }

      const parsedBatch = OsvQueryBatchResponseSchema.safeParse(rawJson);
      if (!parsedBatch.success || parsedBatch.data.results.length !== chunk.length) {
        throw new OsvIntegrationError(
          'OSV_INVALID_RESPONSE',
          'OSV.dev querybatch response failed schema or length validation.',
        );
      }

      liveQueriedCount += chunk.length;

      for (let idx = 0; idx < chunk.length; idx += 1) {
        const query = chunk[idx]!;
        const matchedStubs = parsedBatch.data.results[idx]?.vulns ?? [];
        const summaries: OsvVulnerabilitySummary[] = [];

        for (const stub of matchedStubs) {
          if (this.fetchFullDetails && detailCache.size < this.maxDetailLookups) {
            let detail = detailCache.get(stub.id);
            if (!detail) {
              try {
                detail = await this.getVulnerabilityById(stub.id);
              } catch {
                detail = {
                  id: stub.id,
                  modified: stub.modified,
                  severity: 'unknown',
                  fixedVersions: [],
                  references: [],
                };
              }
              detailCache.set(stub.id, detail);
            }
            summaries.push(detail);
          } else {
            summaries.push({
              id: stub.id,
              modified: stub.modified,
              severity: 'unknown',
              fixedVersions: [],
              references: [],
            });
          }
        }

        const cacheKey = this.getCacheKey(query);
        resultsMap.set(cacheKey, summaries);
        this.cache.set(cacheKey, {
          expiresAt: Date.now() + this.cacheTtlMs,
          vulnerabilities: summaries,
        });
      }
    }

    return {
      results: queries.map((query) => ({
        query,
        vulnerabilities: resultsMap.get(this.getCacheKey(query)) ?? [],
      })),
      cachedCount,
      liveQueriedCount,
      degraded: false,
    };
  }
}

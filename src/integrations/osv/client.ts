import 'server-only';
import { getServerEnv } from '@/lib/env';
import { RESOURCE_LIMITS } from '@/lib/limits';
import {
  OsvQueryBatchResponseSchema,
  OsvVulnerabilityDetailResponseSchema,
} from '@/lib/validation';
import type { DependencyStatus } from '@/types/analysis';

/**
 * Official OSV.dev REST API v1 Client
 * Docs: https://google.github.io/osv.dev/api/
 * Endpoints:
 *   - POST https://api.osv.dev/v1/querybatch (max 1,000 queries per batch)
 *   - GET  https://api.osv.dev/v1/vulns/{id}
 * Authentication: None required.
 *
 * Caching note: The module-level shared OsvClient uses an in-memory TTL cache that
 * survives across requests on a warm instance. On serverless platforms (e.g., Vercel),
 * this cache is best-effort per instance because separate instances do not share memory.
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
  aliases: string[];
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
  status: DependencyStatus;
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
  totalBudgetMs?: number;
  detailConcurrency?: number;
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
  fetchFullDetails?: boolean;
  maxDetailLookups?: number;
}

interface RawOsvAffectedRange {
  type?: string;
  events?: Array<{ fixed?: string }>;
}

interface RawOsvAffectedEntry {
  package?: {
    ecosystem?: string;
    name?: string;
  };
  ranges?: RawOsvAffectedRange[];
}

interface RawOsvDetail {
  id: string;
  modified?: string;
  aliases: string[];
  summary?: string;
  severity: NonNullable<OsvVulnerabilitySummary['severity']>;
  affected: RawOsvAffectedEntry[];
  references: string[];
  expiresAt: number;
}

interface QueryCacheEntry {
  expiresAt: number;
  vulnerabilities: OsvVulnerabilitySummary[];
}

const MAX_QUERIES_PER_BATCH = 1000;
const DEFAULT_MAX_DETAIL_LOOKUPS = 40;
const SEVERITY_RANK: Record<NonNullable<OsvVulnerabilitySummary['severity']>, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  unknown: 0,
};

function mapSeverity(rawSeverity: string | undefined): NonNullable<OsvVulnerabilitySummary['severity']> {
  if (!rawSeverity) return 'unknown';
  const sev = rawSeverity.toLowerCase();
  if (sev === 'critical' || sev === 'high' || sev === 'medium' || sev === 'low') {
    return sev;
  }
  if (sev === 'moderate') return 'medium';
  return 'unknown';
}

function isLikelyGitCommitHash(value: string): boolean {
  return /^[0-9a-f]{7,64}$/i.test(value) && !value.includes('.');
}

export function extractPackageFixedVersions(
  affected: RawOsvAffectedEntry[],
  query: Pick<OsvPackageQuery, 'ecosystem' | 'name'>,
): string[] {
  const fixed = new Set<string>();
  const targetEco = query.ecosystem.toLowerCase();
  const targetName = query.name.toLowerCase();

  for (const entry of affected) {
    if (entry.package) {
      if (entry.package.ecosystem && entry.package.ecosystem.toLowerCase() !== targetEco) {
        continue;
      }
      if (entry.package.name && entry.package.name.toLowerCase() !== targetName) {
        continue;
      }
    }

    for (const range of entry.ranges ?? []) {
      const rangeType = (range.type ?? '').toUpperCase();
      if (rangeType !== 'ECOSYSTEM' && rangeType !== 'SEMVER') {
        continue;
      }
      for (const evt of range.events ?? []) {
        const candidate = evt.fixed?.trim();
        if (!candidate || isLikelyGitCommitHash(candidate)) {
          continue;
        }
        fixed.add(candidate);
      }
    }
  }

  return Array.from(fixed);
}

/**
 * Merges advisories that share any identifier (`id` or `aliases`) into one canonical entry.
 */
export function mergeAliasAdvisories(vulns: OsvVulnerabilitySummary[]): OsvVulnerabilitySummary[] {
  if (vulns.length <= 1) return vulns;

  const parent = vulns.map((_, i) => i);
  const find = (x: number): number => {
    let curr = x;
    while (parent[curr] !== curr) {
      parent[curr] = parent[parent[curr]!]!;
      curr = parent[curr]!;
    }
    return curr;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const idOwner = new Map<string, number>();
  vulns.forEach((v, idx) => {
    const identifiers = [v.id, ...v.aliases].map((s) => s.trim()).filter(Boolean);
    for (const ident of identifiers) {
      const prev = idOwner.get(ident);
      if (prev === undefined) {
        idOwner.set(ident, idx);
      } else {
        union(prev, idx);
      }
    }
  });

  const clusters = new Map<number, OsvVulnerabilitySummary[]>();
  vulns.forEach((v, idx) => {
    const root = find(idx);
    const list = clusters.get(root) ?? [];
    list.push(v);
    clusters.set(root, list);
  });

  const merged: OsvVulnerabilitySummary[] = [];
  for (const group of clusters.values()) {
    const allIds = Array.from(
      new Set(group.flatMap((g) => [g.id, ...g.aliases]).filter((s) => s.trim().length > 0)),
    );
    const canonicalId =
      allIds.find((id) => id.startsWith('GHSA-')) ??
      allIds.find((id) => id.startsWith('CVE-')) ??
      group[0]!.id;
    const aliases = allIds.filter((id) => id !== canonicalId).sort();

    let bestSeverity: NonNullable<OsvVulnerabilitySummary['severity']> = 'unknown';
    for (const item of group) {
      const sev = item.severity ?? 'unknown';
      if (SEVERITY_RANK[sev] > SEVERITY_RANK[bestSeverity]) {
        bestSeverity = sev;
      }
    }

    const fixedVersions = Array.from(new Set(group.flatMap((g) => g.fixedVersions)));
    const references = Array.from(new Set(group.flatMap((g) => g.references))).slice(0, 5);
    const summary = group.find((g) => g.summary)?.summary;
    const modified = group.find((g) => g.modified)?.modified;

    merged.push({
      id: canonicalId,
      aliases,
      modified,
      summary,
      severity: bestSeverity,
      fixedVersions,
      references,
    });
  }

  return merged;
}

export class OsvClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly totalBudgetMs: number;
  private readonly detailConcurrency: number;
  private readonly cacheTtlMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly fetchFullDetails: boolean;
  private readonly maxDetailLookups: number;
  private readonly queryCache = new Map<string, QueryCacheEntry>();
  private readonly rawDetailCache = new Map<string, RawOsvDetail>();

  constructor(options: OsvClientOptions = {}) {
    const rawBase = options.baseUrl ?? getServerEnv().osvApiBaseUrl;
    const parsedBase = new URL(rawBase);
    if (parsedBase.protocol !== 'https:') {
      throw new Error('OSV_API_BASE_URL must use https://');
    }
    this.baseUrl = parsedBase.origin;
    this.timeoutMs = options.timeoutMs ?? RESOURCE_LIMITS.OSV_TIMEOUT_MS;
    this.totalBudgetMs = options.totalBudgetMs ?? RESOURCE_LIMITS.OSV_TOTAL_BUDGET_MS;
    this.detailConcurrency = Math.max(
      1,
      Math.min(
        RESOURCE_LIMITS.OSV_DETAIL_CONCURRENCY,
        options.detailConcurrency ?? RESOURCE_LIMITS.OSV_DETAIL_CONCURRENCY,
      ),
    );
    this.cacheTtlMs = options.cacheTtlMs ?? RESOURCE_LIMITS.OSV_CACHE_TTL_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.fetchFullDetails = options.fetchFullDetails ?? true;
    this.maxDetailLookups = options.maxDetailLookups ?? DEFAULT_MAX_DETAIL_LOOKUPS;
  }

  private getCacheKey(query: OsvPackageQuery): string {
    return `${query.ecosystem}:${query.name}@${query.version}`;
  }

  /**
   * Executes fetch AND reads/parses response.json() under a single AbortController timer,
   * ensuring slow or stalled response bodies are bounded by the timeout too.
   */
  private async fetchJsonWithTimeout(
    url: string,
    init: RequestInit,
    budgetRemainingMs: number,
    httpErrorPrefix: string,
  ): Promise<unknown> {
    const effectiveTimeoutMs = Math.max(1, Math.min(this.timeoutMs, budgetRemainingMs));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

    try {
      const response = await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new OsvIntegrationError(
          'OSV_HTTP_ERROR',
          `${httpErrorPrefix} HTTP ${response.status}.`,
          response.status,
        );
      }

      try {
        return await response.json();
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw new OsvIntegrationError(
            'OSV_TIMEOUT',
            `OSV.dev response body read timed out after ${effectiveTimeoutMs}ms.`,
          );
        }
        throw new OsvIntegrationError('OSV_INVALID_RESPONSE', 'OSV.dev returned invalid JSON.');
      }
    } catch (error) {
      if (error instanceof OsvIntegrationError) throw error;
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw new OsvIntegrationError(
          'OSV_TIMEOUT',
          `OSV.dev request timed out after ${effectiveTimeoutMs}ms.`,
        );
      }
      throw new OsvIntegrationError(
        'OSV_NETWORK_ERROR',
        error instanceof Error ? `OSV.dev network error: ${error.message}` : 'OSV.dev network error.',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async getRawVulnerabilityById(
    vulnId: string,
    budgetRemainingMs: number,
  ): Promise<RawOsvDetail> {
    const trimmedId = vulnId.trim();
    const now = Date.now();
    const cached = this.rawDetailCache.get(trimmedId);
    if (cached && cached.expiresAt > now) {
      return cached;
    }

    const encodedId = encodeURIComponent(trimmedId);
    const rawJson = await this.fetchJsonWithTimeout(
      `${this.baseUrl}/v1/vulns/${encodedId}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
      budgetRemainingMs,
      `OSV.dev vulnerability ${trimmedId} returned`,
    );

    const parsed = OsvVulnerabilityDetailResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new OsvIntegrationError(
        'OSV_INVALID_RESPONSE',
        'OSV vulnerability detail failed schema validation.',
      );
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

    const detail: RawOsvDetail = {
      id: parsed.data.id,
      modified: parsed.data.modified,
      aliases: (parsed.data.aliases ?? []).filter((a) => a.trim().length > 0),
      summary: parsed.data.summary ?? parsed.data.details?.slice(0, 280),
      severity: mapSeverity(parsed.data.database_specific?.severity),
      affected: parsed.data.affected ?? [],
      references,
      expiresAt: Date.now() + this.cacheTtlMs,
    };

    this.rawDetailCache.set(trimmedId, detail);
    return detail;
  }

  async getVulnerabilityById(
    vulnId: string,
    targetPackage?: Pick<OsvPackageQuery, 'ecosystem' | 'name'>,
  ): Promise<OsvVulnerabilitySummary> {
    const raw = await this.getRawVulnerabilityById(vulnId, this.timeoutMs);
    return {
      id: raw.id,
      aliases: raw.aliases,
      modified: raw.modified,
      summary: raw.summary,
      severity: raw.severity,
      fixedVersions: targetPackage ? extractPackageFixedVersions(raw.affected, targetPackage) : [],
      references: raw.references,
    };
  }

  async queryBatch(queries: OsvPackageQuery[]): Promise<OsvBatchResponse> {
    if (queries.length === 0) {
      return {
        status: 'complete',
        results: [],
        cachedCount: 0,
        liveQueriedCount: 0,
        degraded: false,
      };
    }

    const deadline = Date.now() + this.totalBudgetMs;
    const now = Date.now();
    const resultsMap = new Map<string, OsvVulnerabilitySummary[]>();
    const uncachedQueries: OsvPackageQuery[] = [];
    let cachedCount = 0;

    for (const q of queries) {
      const key = this.getCacheKey(q);
      const cached = this.queryCache.get(key);
      if (cached && cached.expiresAt > now) {
        resultsMap.set(key, cached.vulnerabilities);
        cachedCount += 1;
      } else if (!resultsMap.has(key)) {
        resultsMap.set(key, []);
        uncachedQueries.push(q);
      }
    }

    let liveQueriedCount = 0;
    let budgetExceeded = false;
    let detailFailuresCount = 0;
    let detailsSkippedByCap = 0;

    // 1. Run batch query chunks within overall time budget
    const batchStubsByQueryKey = new Map<string, Array<{ id: string; modified?: string }>>();
    const uniqueDetailIds = new Set<string>();

    for (let offset = 0; offset < uncachedQueries.length; offset += MAX_QUERIES_PER_BATCH) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        budgetExceeded = true;
        break;
      }

      const chunk = uncachedQueries.slice(offset, offset + MAX_QUERIES_PER_BATCH);
      const rawJson = await this.fetchJsonWithTimeout(
        `${this.baseUrl}/v1/querybatch`,
        {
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
        },
        remaining,
        'OSV.dev querybatch returned',
      );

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
        const stubs = parsedBatch.data.results[idx]?.vulns ?? [];
        const key = this.getCacheKey(query);
        batchStubsByQueryKey.set(key, stubs);
        for (const stub of stubs) {
          uniqueDetailIds.add(stub.id);
        }
      }
    }

    // 2. Fetch unique advisory details in parallel (bounded concurrency <= 5 & shared budget)
    const resolvedDetails = new Map<string, RawOsvDetail>();
    if (this.fetchFullDetails && uniqueDetailIds.size > 0) {
      const allUniqueIds = Array.from(uniqueDetailIds);
      const idsToFetch = allUniqueIds.slice(0, this.maxDetailLookups);
      detailsSkippedByCap = Math.max(0, allUniqueIds.length - idsToFetch.length);

      let cursor = 0;
      const workerCount = Math.min(this.detailConcurrency, idsToFetch.length);

      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (cursor < idsToFetch.length) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
              budgetExceeded = true;
              break;
            }
            const currentIdx = cursor;
            cursor += 1;
            const vulnId = idsToFetch[currentIdx]!;

            try {
              const rawDetail = await this.getRawVulnerabilityById(vulnId, remaining);
              resolvedDetails.set(vulnId, rawDetail);
            } catch (err) {
              detailFailuresCount += 1;
              if (err instanceof OsvIntegrationError && err.code === 'OSV_TIMEOUT') {
                budgetExceeded = true;
              }
            }
          }
        }),
      );
    }

    // 3. Assemble per-query advisories, filter fixedVersions, and deduplicate alias clusters
    for (const query of uncachedQueries) {
      const cacheKey = this.getCacheKey(query);
      const stubs = batchStubsByQueryKey.get(cacheKey);
      if (!stubs) {
        continue;
      }

      let queryHadIncompleteDetail = false;
      const rawEntries: OsvVulnerabilitySummary[] = [];

      for (const stub of stubs) {
        const detail = resolvedDetails.get(stub.id);
        if (detail) {
          rawEntries.push({
            id: detail.id,
            aliases: detail.aliases,
            modified: detail.modified ?? stub.modified,
            summary: detail.summary,
            severity: detail.severity,
            fixedVersions: extractPackageFixedVersions(detail.affected, query),
            references: detail.references,
          });
        } else {
          if (this.fetchFullDetails) {
            queryHadIncompleteDetail = true;
          }
          rawEntries.push({
            id: stub.id,
            aliases: [],
            modified: stub.modified,
            severity: 'unknown',
            fixedVersions: [],
            references: [],
          });
        }
      }

      const merged = mergeAliasAdvisories(rawEntries);
      resultsMap.set(cacheKey, merged);

      // Only cache complete query resolutions so partial failures don't poison warm instance cache
      if (!queryHadIncompleteDetail) {
        this.queryCache.set(cacheKey, {
          expiresAt: Date.now() + this.cacheTtlMs,
          vulnerabilities: merged,
        });
      }
    }

    const degraded = budgetExceeded || detailFailuresCount > 0 || detailsSkippedByCap > 0;
    const status: DependencyStatus = degraded ? 'partial' : 'complete';
    const warningParts: string[] = [];
    if (budgetExceeded) {
      warningParts.push(`OSV.dev ${this.totalBudgetMs}ms budget reached before all details resolved`);
    }
    if (detailFailuresCount > 0) {
      warningParts.push(`${detailFailuresCount} advisory detail lookup(s) failed`);
    }
    if (detailsSkippedByCap > 0) {
      warningParts.push(`${detailsSkippedByCap} advisory detail lookup(s) skipped by maxDetailLookups cap`);
    }

    return {
      status,
      results: queries.map((query) => ({
        query,
        vulnerabilities: resultsMap.get(this.getCacheKey(query)) ?? [],
      })),
      cachedCount,
      liveQueriedCount,
      degraded,
      warning: warningParts.length > 0 ? `${warningParts.join('; ')}.` : undefined,
    };
  }
}

let sharedOsvClient: OsvClient | undefined;

/**
 * Returns a lazily initialized module-level OsvClient so the TTL cache persists
 * across requests on a warm server instance (best-effort on serverless).
 */
export function getSharedOsvClient(): OsvClient {
  if (!sharedOsvClient) {
    sharedOsvClient = new OsvClient();
  }
  return sharedOsvClient;
}

export function resetSharedOsvClientForTests(): void {
  sharedOsvClient = undefined;
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OsvClient,
  OsvIntegrationError,
  extractPackageFixedVersions,
  mergeAliasAdvisories,
  resetSharedOsvClientForTests,
} from '@/integrations/osv/client';
import { analyzeDependencies } from '@/engines/dependency-analysis';
import { analyzeCodeSnapshotPair } from '@/engines/pipeline';
import { deriveOverallConfidence } from '@/engines/report-generator';

describe('OsvClient (Performance, Budget, Aliases, Ranges, Caching)', () => {
  afterEach(() => {
    resetSharedOsvClientForTests();
    vi.restoreAllMocks();
  });

  it('queries querybatch + vuln detail, deduplicates unique IDs, and caches repeated queries', async () => {
    let batchCalls = 0;
    let detailCalls = 0;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === 'https://api.osv.dev/v1/querybatch') {
        batchCalls += 1;
        return new Response(
          JSON.stringify({
            results: [
              { vulns: [{ id: 'GHSA-35jh-r3h4-6jhm', modified: '2024-01-01T00:00:00Z' }] },
              { vulns: [] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://api.osv.dev/v1/vulns/GHSA-35jh-r3h4-6jhm') {
        detailCalls += 1;
        return new Response(
          JSON.stringify({
            id: 'GHSA-35jh-r3h4-6jhm',
            aliases: ['CVE-2021-23337'],
            summary: 'Command Injection in lodash',
            database_specific: { severity: 'HIGH' },
            affected: [
              {
                package: { ecosystem: 'npm', name: 'lodash' },
                ranges: [
                  { type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] },
                ],
              },
            ],
            references: [
              { url: 'https://github.com/advisories/GHSA-35jh-r3h4-6jhm' },
              { url: 'javascript:alert(1)' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const client = new OsvClient({ fetchImpl: mockFetch });
    const queries = [
      { ecosystem: 'npm' as const, name: 'lodash', version: '4.17.20' },
      { ecosystem: 'npm' as const, name: 'zod', version: '3.23.8' },
    ];

    const first = await client.queryBatch(queries);
    expect(first.status).toBe('complete');
    expect(first.degraded).toBe(false);
    expect(first.liveQueriedCount).toBe(2);
    expect(first.cachedCount).toBe(0);
    expect(first.results[0]?.vulnerabilities[0]?.id).toBe('GHSA-35jh-r3h4-6jhm');
    expect(first.results[0]?.vulnerabilities[0]?.aliases).toEqual(['CVE-2021-23337']);
    expect(first.results[0]?.vulnerabilities[0]?.severity).toBe('high');
    expect(first.results[0]?.vulnerabilities[0]?.fixedVersions).toEqual(['4.17.21']);
    expect(first.results[0]?.vulnerabilities[0]?.references).toEqual([
      'https://github.com/advisories/GHSA-35jh-r3h4-6jhm',
    ]);
    expect(first.results[1]?.vulnerabilities).toHaveLength(0);

    const second = await client.queryBatch(queries);
    expect(second.cachedCount).toBe(2);
    expect(second.liveQueriedCount).toBe(0);
    expect(batchCalls).toBe(1);
    expect(detailCalls).toBe(1);
  });

  it('fetches advisory details in parallel with concurrency <= 5 and fetches each unique ID once', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchedIds: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === 'https://api.osv.dev/v1/querybatch') {
        const ids = Array.from({ length: 12 }, (_, i) => ({ id: `GHSA-0000-0000-00${i}` }));
        // Include duplicate IDs across two packages to verify unique-ID deduplication
        return new Response(
          JSON.stringify({
            results: [{ vulns: ids }, { vulns: [{ id: 'GHSA-0000-0000-000' }] }],
          }),
          { status: 200 },
        );
      }

      const id = url.split('/').pop() ?? '';
      fetchedIds.push(id);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;

      return new Response(
        JSON.stringify({
          id,
          summary: `Issue ${id}`,
          database_specific: { severity: 'MEDIUM' },
          affected: [],
          references: [],
        }),
        { status: 200 },
      );
    };

    const client = new OsvClient({ fetchImpl: mockFetch, totalBudgetMs: 3000 });
    const res = await client.queryBatch([
      { ecosystem: 'npm', name: 'pkg-a', version: '1.0.0' },
      { ecosystem: 'npm', name: 'pkg-b', version: '1.0.0' },
    ]);

    expect(res.status).toBe('complete');
    expect(res.degraded).toBe(false);
    expect(fetchedIds).toHaveLength(12);
    expect(new Set(fetchedIds).size).toBe(12);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(5);
  });

  it('returns partial status and degraded=true when total OSV budget expires during slow details', async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === 'https://api.osv.dev/v1/querybatch') {
        return new Response(
          JSON.stringify({
            results: [
              {
                vulns: Array.from({ length: 8 }, (_, i) => ({ id: `GHSA-slow-${i}` })),
              },
            ],
          }),
          { status: 200 },
        );
      }

      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, 150);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });

      return new Response(JSON.stringify({ id: 'GHSA-slow', affected: [] }), { status: 200 });
    };

    const client = new OsvClient({ fetchImpl: mockFetch, totalBudgetMs: 45, timeoutMs: 45 });
    const res = await client.queryBatch([{ ecosystem: 'npm', name: 'lodash', version: '4.17.20' }]);

    expect(res.status).toBe('partial');
    expect(res.degraded).toBe(true);
    expect(res.warning).toBeDefined();
  });

  it('merges alias advisories (GHSA/CVE/PYSEC) into one unique entry with aliases list', () => {
    const merged = mergeAliasAdvisories([
      {
        id: 'PYSEC-2023-74',
        aliases: ['CVE-2023-32681', 'GHSA-j8r2-6x86-q33q'],
        severity: 'medium',
        summary: 'Requests proxy-auth leak',
        fixedVersions: ['2.31.0'],
        references: ['https://osv.dev/PYSEC-2023-74'],
      },
      {
        id: 'GHSA-j8r2-6x86-q33q',
        aliases: ['CVE-2023-32681'],
        severity: 'high',
        summary: 'GHSA duplicate',
        fixedVersions: ['2.31.0'],
        references: ['https://github.com/advisories/GHSA-j8r2-6x86-q33q'],
      },
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe('GHSA-j8r2-6x86-q33q');
    expect(merged[0]?.aliases).toEqual(['CVE-2023-32681', 'PYSEC-2023-74']);
    expect(merged[0]?.severity).toBe('high');
  });

  it('filters fixedVersions strictly to ECOSYSTEM/SEMVER ranges for queried package and excludes git commits', () => {
    const fixed = extractPackageFixedVersions(
      [
        {
          package: { ecosystem: 'PyPI', name: 'requests' },
          ranges: [
            { type: 'GIT', events: [{ fixed: '74ea7cf7a6a27a4eeb2ae24e162bcc942a67476c' }] },
            { type: 'ECOSYSTEM', events: [{ fixed: '2.31.0' }] },
          ],
        },
        {
          package: { ecosystem: 'PyPI', name: 'other-pkg' },
          ranges: [{ type: 'ECOSYSTEM', events: [{ fixed: '9.9.9' }] }],
        },
      ],
      { ecosystem: 'PyPI', name: 'requests' },
    );

    expect(fixed).toEqual(['2.31.0']);
  });

  it('aborts slow response.json() body reads within timeout', async () => {
    const mockFetch: typeof fetch = (_input, init) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const abortErr = new Error('Aborted body read');
              abortErr.name = 'AbortError';
              reject(abortErr);
            });
          }),
      } as unknown as Response);

    const client = new OsvClient({ fetchImpl: mockFetch, timeoutMs: 25, totalBudgetMs: 100 });
    await expect(
      client.queryBatch([{ ecosystem: 'npm', name: 'express', version: '4.18.0' }]),
    ).rejects.toMatchObject({
      code: 'OSV_TIMEOUT',
    });
  });

  it('rejects malformed OSV querybatch responses and non-HTTPS URLs', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ results: [{ vulns: [{ bad: true }] }] }), { status: 200 });

    const client = new OsvClient({ fetchImpl: mockFetch });
    await expect(
      client.queryBatch([{ ecosystem: 'PyPI', name: 'requests', version: '2.28.0' }]),
    ).rejects.toThrow(OsvIntegrationError);

    expect(() => new OsvClient({ baseUrl: 'http://api.osv.dev' })).toThrow(/https:\/\//);
  });

  it('reuses module-level shared OsvClient across two analyzeDependencies calls', async () => {
    let batchCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      batchCalls += 1;
      return new Response(JSON.stringify({ results: [{ vulns: [] }] }), { status: 200 });
    });

    const files = [{ path: 'package.json', content: '{"dependencies":{"zod":"3.23.8"}}' }];
    const first = await analyzeDependencies(files);
    const second = await analyzeDependencies(files);

    expect(first.status).toBe('complete');
    expect(second.status).toBe('complete');
    expect(batchCalls).toBe(1);
  });
});

describe('Report Honesty: OSV Unavailable, Partial & Confidence Derivation', () => {
  it('never reports 0 dependency issues when OSV is unavailable and adds scoreCaveats + caps confidence', async () => {
    const report = await analyzeCodeSnapshotPair(
      {
        sourceType: 'upload',
        projectName: 'unreachable-osv-test',
        beforeFiles: [{ path: 'src/index.ts', content: 'export const x = 1;' }],
        afterFiles: [
          { path: 'src/index.ts', content: 'export const x = 2;' },
          { path: 'package.json', content: '{"dependencies":{"lodash":"4.17.20"}}' },
        ],
      },
      {
        includeAiExplanation: false,
        osvClient: {
          queryBatch: async () => {
            throw new OsvIntegrationError('OSV_NETWORK_ERROR', 'Network unreachable');
          },
        },
      },
    );

    expect(report.dependencies.status).toBe('unavailable');
    expect(report.executiveSummary.summaryText).not.toMatch(/0\s+(?:unique\s+)?(?:OSV\.dev\s+)?dependency\s+issue/i);
    expect(report.executiveSummary.summaryText).toContain('OSV.dev unavailable');
    expect(report.executiveSummary.scoreCaveats.length).toBeGreaterThan(0);
    expect(report.confidenceAndLimitations.limitations.some((l) => l.includes('OSV.dev'))).toBe(true);
    expect(['medium', 'low']).toContain(report.confidenceAndLimitations.overallConfidence);
  });

  it('derives overallConfidence purely from file tiers, AI status, and dependency status', () => {
    expect(
      deriveOverallConfidence({
        fileTiers: ['deep_ast', 'deep_ast'],
        aiStatus: 'completed',
        dependencyStatus: 'complete',
        hasUncertainFiles: false,
      }),
    ).toBe('high');

    expect(
      deriveOverallConfidence({
        fileTiers: ['deep_ast', 'partial_structural'],
        aiStatus: 'completed',
        dependencyStatus: 'complete',
        hasUncertainFiles: false,
      }),
    ).toBe('medium');

    expect(
      deriveOverallConfidence({
        fileTiers: ['deep_ast'],
        aiStatus: 'unavailable',
        dependencyStatus: 'complete',
        hasUncertainFiles: false,
      }),
    ).toBe('medium');

    expect(
      deriveOverallConfidence({
        fileTiers: ['deep_ast'],
        aiStatus: 'completed',
        dependencyStatus: 'partial',
        hasUncertainFiles: false,
      }),
    ).toBe('medium');

    expect(
      deriveOverallConfidence({
        fileTiers: ['unsupported'],
        aiStatus: 'completed',
        dependencyStatus: 'complete',
        hasUncertainFiles: true,
      }),
    ).toBe('low');
  });
});

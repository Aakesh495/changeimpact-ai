import { describe, expect, it } from 'vitest';
import { OsvClient, OsvIntegrationError } from '@/integrations/osv/client';

describe('OsvClient', () => {
  it('queries querybatch + vuln detail, validates payload, and caches repeated queries', async () => {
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
            summary: 'Command Injection in lodash',
            database_specific: { severity: 'HIGH' },
            affected: [
              {
                ranges: [{ events: [{ introduced: '0' }, { fixed: '4.17.21' }] }],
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
    expect(first.liveQueriedCount).toBe(2);
    expect(first.cachedCount).toBe(0);
    expect(first.results[0]?.vulnerabilities[0]?.id).toBe('GHSA-35jh-r3h4-6jhm');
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

  it('rejects malformed OSV querybatch responses', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ results: [{ vulns: [{ bad: true }] }] }), { status: 200 });

    const client = new OsvClient({ fetchImpl: mockFetch });
    await expect(
      client.queryBatch([{ ecosystem: 'PyPI', name: 'requests', version: '2.28.0' }]),
    ).rejects.toThrow(OsvIntegrationError);
    await expect(
      client.queryBatch([{ ecosystem: 'PyPI', name: 'requests', version: '2.28.0' }]),
    ).rejects.toMatchObject({
      code: 'OSV_INVALID_RESPONSE',
    });
  });

  it('surfaces OSV timeouts cleanly', async () => {
    const mockFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });

    const client = new OsvClient({ fetchImpl: mockFetch, timeoutMs: 20 });
    await expect(
      client.queryBatch([{ ecosystem: 'npm', name: 'express', version: '4.18.0' }]),
    ).rejects.toMatchObject({
      code: 'OSV_TIMEOUT',
    });
  });

  it('rejects non-HTTPS OSV base URLs', () => {
    expect(() => new OsvClient({ baseUrl: 'http://api.osv.dev' })).toThrow(/https:\/\//);
  });
});

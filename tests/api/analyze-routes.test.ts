import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { POST as analyzeDemo } from '@/app/api/analyze/demo/route';
import { POST as analyzeGithub } from '@/app/api/analyze/github/route';
import { POST as analyzeUpload } from '@/app/api/analyze/upload/route';
import { GET as getSelfCheck } from '@/app/api/selfcheck/route';
import { RESOURCE_LIMITS } from '@/lib/limits';
import {
  EngineeringImpactReportSchema,
  SelfCheckResponseDataSchema,
  createSuccessEnvelopeSchema,
} from '@/lib/validation';

const ReportEnvelopeSchema = createSuccessEnvelopeSchema(EngineeringImpactReportSchema);
const SelfCheckEnvelopeSchema = createSuccessEnvelopeSchema(SelfCheckResponseDataSchema);

describe('Analyze & SelfCheck API Routes', () => {
  it('runs controlled demo scenario live through unified pipeline', async () => {
    const req = new Request('http://localhost/api/analyze/demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenarioId: 'polyglot-auth-billing-change',
        includeAiExplanation: false,
      }),
    });

    const res = await analyzeDemo(req);
    expect(res.status).toBe(200);
    const json = ReportEnvelopeSchema.parse(await res.json());
    expect(json.data.sourceType).toBe('demo_fixture');
    expect(json.data.diff.files.length).toBeGreaterThanOrEqual(3);
    expect(json.data.impact.affectedModulesCount).toBeGreaterThanOrEqual(2);
    expect(json.data.security.secretsRedactedCount).toBeGreaterThanOrEqual(1);
    expect(json.data.security.findings.some((f) => f.category === 'command_injection')).toBe(true);
  });

  it('analyzes JSON dual-snippet and zip multipart uploads and enforces 4 MB cap', async () => {
    const snippetReq = new Request('http://localhost/api/analyze/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectName: 'snippet-check',
        inputMode: 'snippet',
        includeAiExplanation: false,
        beforeFiles: [{ path: 'math.ts', content: 'export function add(a: number, b: number) { return a + b; }' }],
        afterFiles: [{ path: 'math.ts', content: 'export function add(a: number, b: number) { return a + b + 1; }' }],
      }),
    });

    const snippetRes = await analyzeUpload(snippetReq);
    expect(snippetRes.status).toBe(200);
    const snippetJson = ReportEnvelopeSchema.parse(await snippetRes.json());
    expect(snippetJson.data.sourceType).toBe('snippet');
    expect(snippetJson.data.diff.files[0]?.changedFunctions).toContain('add');

    // Multipart zip test
    const beforeZip = zipSync({ 'a.py': strToU8('def run():\n    return 1\n') });
    const afterZip = zipSync({ 'a.py': strToU8('import subprocess\ndef run():\n    subprocess.run("id", shell=True)\n') });
    const form = new FormData();
    form.set('projectName', 'zip-test');
    form.set('includeAiExplanation', 'false');
    form.set('beforeArchive', new File([new Uint8Array(beforeZip)], 'before.zip', { type: 'application/zip' }));
    form.set('afterArchive', new File([new Uint8Array(afterZip)], 'after.zip', { type: 'application/zip' }));

    const zipRes = await analyzeUpload(
      new Request('http://localhost/api/analyze/upload', { method: 'POST', body: form }),
    );
    expect(zipRes.status).toBe(200);
    const zipJson = ReportEnvelopeSchema.parse(await zipRes.json());
    expect(zipJson.data.security.findings.some((f) => f.category === 'command_injection')).toBe(true);

    // 4 MB content-length rejection
    const oversizedReq = new Request('http://localhost/api/analyze/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'content-length': String(RESOURCE_LIMITS.MAX_REQUEST_BODY_BYTES + 10),
      },
      body: JSON.stringify({ beforeFiles: [], afterFiles: [] }),
    });
    const oversizedRes = await analyzeUpload(oversizedReq);
    expect(oversizedRes.status).toBe(413);
  });

  it('blocks SSRF GitHub URLs at the API boundary', async () => {
    const req = new Request('http://localhost/api/analyze/github', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prUrl: 'https://169.254.169.254/latest/meta-data/' }),
    });
    const res = await analyzeGithub(req);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('SSRF_BLOCKED');
  });

  it('returns genuine SelfCheck status from build-time manifest', async () => {
    const res = await getSelfCheck();
    expect(res.status).toBe(200);
    const json = SelfCheckEnvelopeSchema.parse(await res.json());
    expect(json.data.criteria.length).toBe(6);
  });
});

import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { analyzeDependencies, extractManifestDependencies } from '@/engines/dependency-analysis';
import { analyzeCodeSnapshotPair } from '@/engines/pipeline';
import { scanAndRedactSecrets } from '@/engines/security-analysis/secrets';
import { extractSafeZipFiles } from '@/lib/security/archive';
import { sanitizeUploadPath } from '@/lib/security/path';

describe('Security Guards, Secret Redaction & Unified Pipeline', () => {
  it('blocks zip-slip path traversal and invalid upload paths', () => {
    expect(() => sanitizeUploadPath('../../etc/passwd')).toThrow(/traversal/i);
    expect(() => sanitizeUploadPath('/etc/shadow')).toThrow(/Absolute/i);
    expect(() => sanitizeUploadPath('C:\\Windows\\System32\\cmd.exe')).toThrow(/Absolute/i);

    const maliciousZip = zipSync({
      '../../evil.ts': strToU8('console.log(1);'),
    });
    expect(() => extractSafeZipFiles(maliciousZip)).toThrow();
  });

  it('extracts valid zip archives safely and skips node_modules / binaries', () => {
    const validZip = zipSync({
      'src/app.ts': strToU8('export const ok = true;\n'),
      'node_modules/pkg/index.js': strToU8('ignored'),
      'assets/logo.bin': new Uint8Array([0, 1, 2, 0, 3]),
    });

    const result = extractSafeZipFiles(validZip);
    expect(result.files).toEqual([{ path: 'src/app.ts', content: 'export const ok = true;\n' }]);
    expect(result.skippedFiles).toHaveLength(2);
  });

  it('redacts secrets before Gemini prompt construction and rejects hallucinated AI paths', async () => {
    const fakeAwsKey = 'AKIA1234567890ABCDEF';
    let capturedPromptExcerpt = '';

    const scan = scanAndRedactSecrets([
      {
        path: 'src/config.ts',
        content: `export const AWS_KEY = "${fakeAwsKey}";\n`,
      },
    ]);
    expect(scan.secretsRedactedCount).toBe(1);
    expect(scan.redactedFiles[0]?.content).not.toContain(fakeAwsKey);
    expect(scan.redactedFiles[0]?.content).toContain('[REDACTED:aws_access_key:');

    const report = await analyzeCodeSnapshotPair(
      {
        sourceType: 'upload',
        projectName: 'sec-test',
        beforeFiles: [{ path: 'src/app.ts', content: 'export const v = 1;' }],
        afterFiles: [
          {
            path: 'src/app.ts',
            content: `export const v = 2;\nexport const key = "${fakeAwsKey}";\nconst html = eval("1+1");`,
          },
          {
            path: 'package.json',
            content: '{"dependencies":{"lodash":"4.17.20"}}',
          },
        ],
      },
      {
        osvClient: {
          queryBatch: async () => ({
            status: 'complete',
            results: [
              {
                query: { ecosystem: 'npm', name: 'lodash', version: '4.17.20' },
                vulnerabilities: [
                  {
                    id: 'GHSA-35jh-r3h4-6jhm',
                    aliases: [],
                    severity: 'high',
                    summary: 'Command Injection in lodash',
                    fixedVersions: ['4.17.21'],
                    references: [],
                  },
                ],
              },
            ],
            cachedCount: 0,
            liveQueriedCount: 1,
            degraded: false,
          }),
        },
        geminiClient: {
          generateImpactReasoning: async (req) => {
            capturedPromptExcerpt = req.redactedDiffExcerpt;
            return {
              status: 'completed',
              model: 'test-model',
              output: {
                changeSummary: 'Added config key and eval call.',
                impactExplanations: [
                  {
                    title: 'Valid impact',
                    affectedFile: 'src/app.ts',
                    rationale: 'Changed v and added eval.',
                    confidence: 'high',
                  },
                  {
                    title: 'Hallucinated file',
                    affectedFile: 'src/does-not-exist.ts',
                    rationale: 'Invented by LLM.',
                    confidence: 'high',
                  },
                ],
                securityExplanation: 'Detected exposed key and eval.',
                regressionTests: [
                  {
                    title: 'Verify safe parsing without eval',
                    targetFile: 'src/app.ts',
                    priority: 'high',
                    rationale: 'Eliminate eval injection vector.',
                  },
                  {
                    title: 'Ghost file test',
                    targetFile: 'src/ghost.py',
                    priority: 'low',
                    rationale: 'Should be rejected.',
                  },
                ],
                improvements: ['Remove eval().'],
              },
            };
          },
        },
      },
    );

    expect(capturedPromptExcerpt).not.toContain(fakeAwsKey);
    expect(capturedPromptExcerpt).toContain('[REDACTED:aws_access_key:');
    expect(report.security.secretsRedactedCount).toBe(1);
    expect(report.security.findings.some((f) => f.category === 'secret_exposure')).toBe(true);
    expect(report.security.findings.some((f) => f.category === 'code_injection')).toBe(true);
    expect(report.dependencies.vulnerabilities[0]?.osvId).toBe('GHSA-35jh-r3h4-6jhm');
    expect(report.confidenceAndLimitations.unverifiedFindingsRejected).toBe(2);
    expect(report.aiReasoning.impactExplanations).toHaveLength(1);
    expect(report.aiReasoning.regressionTests.some((t) => t.title === 'Verify safe parsing without eval')).toBe(true);
    expect(report.aiReasoning.regressionTests.some((t) => t.targetFile === 'src/ghost.py')).toBe(false);
    expect(report.aiReasoning.regressionTests.length).toBeGreaterThanOrEqual(2);
    expect(report.aiReasoning.regressionTests.every((t) => t.executionStatus === 'recommended_not_executed')).toBe(true);
  });

  it('extracts resolved pins from package-lock.json and Python deps from pyproject.toml for OSV analysis', async () => {
    const lockJson = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'demo', version: '1.0.0' },
        'node_modules/lodash': { version: '4.17.20' },
        'node_modules/@acme/nested/node_modules/minimist': { version: '1.2.5' },
      },
    });
    const pyproject = [
      '[project]',
      'name = "demo"',
      'dependencies = [',
      '  "fastapi>=0.110.0",',
      '  "requests[security]==2.31.0",',
      ']',
      '',
      '[tool.poetry.dependencies]',
      'python = "^3.11"',
      'urllib3 = "^1.26.18"',
    ].join('\n');

    const extracted = extractManifestDependencies([
      { path: 'package-lock.json', content: lockJson },
      { path: 'pyproject.toml', content: pyproject },
    ]);

    expect(extracted.manifestsScanned).toEqual(['package-lock.json', 'pyproject.toml']);
    expect(extracted.dependencies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ecosystem: 'npm', name: 'lodash', version: '4.17.20' }),
        expect.objectContaining({ ecosystem: 'npm', name: 'minimist', version: '1.2.5' }),
        expect.objectContaining({ ecosystem: 'PyPI', name: 'fastapi', version: '0.110.0' }),
        expect.objectContaining({ ecosystem: 'PyPI', name: 'requests', version: '2.31.0' }),
        expect.objectContaining({ ecosystem: 'PyPI', name: 'urllib3', version: '1.26.18' }),
      ]),
    );

    const depRes = await analyzeDependencies(
      [{ path: 'pyproject.toml', content: pyproject }],
      {
        queryBatch: async (queries) => ({
          status: 'complete',
          results: queries.map((q) => ({ query: q, vulnerabilities: [] })),
          cachedCount: 0,
          liveQueriedCount: queries.length,
          degraded: false,
        }),
      },
    );
    expect(depRes.status).toBe('complete');
    expect(depRes.manifestsScanned).toEqual(['pyproject.toml']);
    expect(depRes.versionBasis).toContain('package-lock.json');
  });
});

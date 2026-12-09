import { describe, expect, it } from 'vitest';
import { buildCodeIntelligenceGraph } from '@/engines/code-intelligence';
import { analyzeSnapshotDiff } from '@/engines/diff-analysis';
import { analyzeChangeImpact } from '@/engines/impact-analysis';
import { summarizeProjectLanguages } from '@/engines/language-detection/detector';
import { ParserManager } from '@/engines/parsers/manager';
import { analyzeCodeSnapshotPair } from '@/engines/pipeline';

describe('Code Intelligence, Diff Analyzer & Change Impact Analyzer', () => {
  it('traces changed function through direct and transitive callers across files', () => {
    const beforeFiles = [
      {
        path: 'src/auth.ts',
        content: [
          'export function verifyToken(token: string): boolean {',
          '  return token.length > 5;',
          '}',
        ].join('\n'),
      },
      {
        path: 'src/orders.ts',
        content: [
          'import { verifyToken } from "./auth";',
          'export function createOrder(token: string): boolean {',
          '  return verifyToken(token);',
          '}',
        ].join('\n'),
      },
      {
        path: 'src/routes.ts',
        content: [
          'import { createOrder } from "./orders";',
          'export function handleCheckout(token: string): boolean {',
          '  return createOrder(token);',
          '}',
        ].join('\n'),
      },
    ];

    const afterFiles = [
      {
        path: 'src/auth.ts',
        content: [
          'export function verifyToken(token: string): boolean {',
          '  if (!token.startsWith("live_")) return false;',
          '  return token.length > 10;',
          '}',
        ].join('\n'),
      },
      beforeFiles[1]!,
      beforeFiles[2]!,
    ];

    const manager = new ParserManager();
    const beforeDet = summarizeProjectLanguages(beforeFiles).perFile;
    const afterDet = summarizeProjectLanguages(afterFiles).perFile;
    const beforeParsed = manager.parseProjectFiles(beforeFiles, beforeDet);
    const afterParsed = manager.parseProjectFiles(afterFiles, afterDet);

    const graph = buildCodeIntelligenceGraph(afterParsed);
    const diff = analyzeSnapshotDiff(beforeFiles, afterFiles, beforeParsed, afterParsed);
    const impact = analyzeChangeImpact(diff, graph);

    expect(diff.files).toHaveLength(1);
    expect(diff.files[0]?.path).toBe('src/auth.ts');
    expect(diff.files[0]?.changedFunctions).toContain('verifyToken');
    expect(diff.files[0]?.hunks.length).toBeGreaterThan(0);

    const byLabel = new Map(impact.nodes.map((n) => [n.label, n]));
    expect(byLabel.get('verifyToken')?.impactState).toBe('changed');
    expect(byLabel.get('createOrder')?.impactState).toBe('directly_affected');
    expect(byLabel.get('handleCheckout')?.impactState).toBe('transitively_affected');
    expect(byLabel.get('src/orders.ts')?.impactState).toBe('directly_affected');
    expect(byLabel.get('src/routes.ts')?.impactState).toBe('transitively_affected');
    expect(impact.affectedModulesCount).toBe(2);
    expect(impact.edges.every((e) => e.source === 'deterministic')).toBe(true);
  });

  it('handles unchanged, added, removed, and large (>1200 lines) diff files plus full unmocked pipeline execution', async () => {
    const bigBefore = Array.from({ length: 1300 }, (_, i) => `export const line_${i} = ${i};`).join('\n');
    const bigAfter = Array.from({ length: 1300 }, (_, i) =>
      i === 650 ? 'export const line_650 = 999999;' : `export const line_${i} = ${i};`,
    ).join('\n');

    const report = await analyzeCodeSnapshotPair(
      {
        sourceType: 'upload',
        projectName: 'unmocked-pipeline-test',
        beforeFiles: [
          { path: 'src/unchanged.ts', content: 'export const same = 1;\n' },
          { path: 'src/removed.ts', content: 'export const old = 1;\n' },
          { path: 'src/big.ts', content: bigBefore },
        ],
        afterFiles: [
          { path: 'src/unchanged.ts', content: 'export const same = 1;\n' },
          { path: 'src/added.py', content: 'def compute(x: int) -> int:\n    return x + 1\n' },
          { path: 'src/big.ts', content: bigAfter },
        ],
      },
      { includeAiExplanation: false },
    );

    const statusByPath = new Map(report.diff.files.map((f) => [f.path, f.status]));
    expect(statusByPath.has('src/unchanged.ts')).toBe(false);
    expect(statusByPath.get('src/removed.ts')).toBe('removed');
    expect(statusByPath.get('src/added.py')).toBe('added');
    expect(statusByPath.get('src/big.ts')).toBe('modified');
    expect(report.dependencies.status).toBe('complete');
    expect(report.dependencies.vulnerabilities).toHaveLength(0);
    expect(report.aiReasoning.status).toBe('unavailable');
    expect(report.aiReasoning.regressionTests.length).toBeGreaterThan(0);
    expect(report.meta?.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('resolves ESM .js->.ts imports, JSX component usage, Python relative imports, and repo context callers', async () => {
    const report = await analyzeCodeSnapshotPair(
      {
        sourceType: 'github_pr',
        projectName: 'esm-jsx-py-test',
        beforeFiles: [
          {
            path: 'src/button.tsx',
            content: 'export function ActionButton() { return null; }',
          },
          {
            path: 'billing/tax.py',
            content: 'def calc_tax(amount):\n    return amount * 0.1\n',
          },
        ],
        afterFiles: [
          {
            path: 'src/button.tsx',
            content: 'export function ActionButton() { return "v2"; }',
          },
          {
            path: 'billing/tax.py',
            content: 'def calc_tax(amount):\n    return amount * 0.15\n',
          },
          {
            path: 'README.md',
            content: '# Docs\n```ts\nexport function example(x: string): void {}\n```',
          },
        ],
      },
      {
        contextFiles: [
          {
            path: 'src/page.tsx',
            content:
              'import { ActionButton } from "./button.js";\nexport function HomePage() { return <ActionButton />; }',
          },
          {
            path: 'billing/worker.py',
            content:
              'from .tax import calc_tax\ndef run(total):\n    return calc_tax(total)\n',
          },
        ],
        includeAiExplanation: false,
      },
    );

    const impactedPaths = new Set(report.impact.nodes.map((n) => n.filePath));
    expect(impactedPaths.has('src/page.tsx')).toBe(true);
    expect(impactedPaths.has('billing/worker.py')).toBe(true);
    expect(report.impact.affectedModulesCount).toBe(2);
    expect(
      report.confidenceAndLimitations.limitations.some((l) => l.includes('syntax errors')),
    ).toBe(false);
    expect(report.aiReasoning.regressionTests.length).toBeGreaterThan(0);
    expect(
      report.aiReasoning.regressionTests.some((t) => t.targetFile === 'src/page.tsx'),
    ).toBe(true);
  });

  it('keeps high confidence for deep_ast TS + docs/styles/manifests when AI and OSV are complete', async () => {
    const report = await analyzeCodeSnapshotPair(
      {
        sourceType: 'upload',
        projectName: 'ts-plus-docs',
        beforeFiles: [
          { path: 'src/util.ts', content: 'export function calc(n: number) { return n + 1; }' },
        ],
        afterFiles: [
          { path: 'src/util.ts', content: 'export function calc(n: number) { return n * 2; }' },
          { path: 'README.md', content: '# Usage\n```ts\nexport const demo = 1;\n```' },
          { path: 'styles/main.css', content: '.btn { color: cyan; }' },
          { path: 'package.json', content: '{"name":"app","dependencies":{}}' },
        ],
      },
      {
        osvClient: {
          queryBatch: async () => ({
            status: 'complete',
            results: [],
            cachedCount: 0,
            liveQueriedCount: 0,
            degraded: false,
          }),
        },
        geminiClient: {
          generateImpactReasoning: async () => ({
            status: 'completed',
            model: 'gemini-3.5-flash-lite',
            output: {
              changeSummary: 'Doubled calc multiplier.',
              impactExplanations: [],
              securityExplanation: 'No security findings.',
              regressionTests: [],
              improvements: [],
            },
          }),
        },
      },
    );

    expect(report.confidenceAndLimitations.overallConfidence).toBe('high');
    expect(
      report.confidenceAndLimitations.limitations.some((l) => l.includes('syntax errors')),
    ).toBe(false);
    expect(report.aiReasoning.regressionTests.length).toBeGreaterThan(0);
  });
});

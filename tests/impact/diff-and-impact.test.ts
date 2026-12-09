import { describe, expect, it } from 'vitest';
import { buildCodeIntelligenceGraph } from '@/engines/code-intelligence';
import { analyzeSnapshotDiff } from '@/engines/diff-analysis';
import { analyzeChangeImpact } from '@/engines/impact-analysis';
import { summarizeProjectLanguages } from '@/engines/language-detection/detector';
import { ParserManager } from '@/engines/parsers/manager';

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
});

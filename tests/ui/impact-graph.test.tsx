// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { buildCodeIntelligenceGraph } from '@/engines/code-intelligence';
import { analyzeSnapshotDiff } from '@/engines/diff-analysis';
import { analyzeChangeImpact } from '@/engines/impact-analysis';
import { summarizeProjectLanguages } from '@/engines/language-detection/detector';
import { ParserManager } from '@/engines/parsers/manager';
import { getDemoScenario } from '@/lib/fixtures/demo-scenario';
import { ImpactGraphPanel } from '@/components/impact/impact-graph';
import {
  buildEnrichedImpactGraph,
  computeFocusSubgraph,
  computeTraversalStages,
  layoutVisibleGraph,
} from '@/components/impact/graph-model';
import type { ImpactEdge, ImpactNode } from '@/types/analysis';

const SAMPLE_NODES: ImpactNode[] = [
  {
    id: 'file:src/auth/verify.ts',
    label: 'src/auth/verify.ts',
    filePath: 'src/auth/verify.ts',
    kind: 'file',
    impactState: 'changed',
    source: 'deterministic',
    confidence: 0.98,
  },
  {
    id: 'fn:src/auth/verify.ts:verifySessionToken:16',
    label: 'verifySessionToken',
    filePath: 'src/auth/verify.ts',
    kind: 'function',
    impactState: 'changed',
    source: 'deterministic',
    confidence: 0.98,
  },
  {
    id: 'file:src/api/orders.ts',
    label: 'src/api/orders.ts',
    filePath: 'src/api/orders.ts',
    kind: 'file',
    impactState: 'directly_affected',
    source: 'deterministic',
    confidence: 0.95,
  },
  {
    id: 'fn:src/api/orders.ts:createOrder:4',
    label: 'createOrder',
    filePath: 'src/api/orders.ts',
    kind: 'function',
    impactState: 'directly_affected',
    source: 'deterministic',
    confidence: 0.92,
  },
  {
    id: 'file:src/api/checkout.ts',
    label: 'src/api/checkout.ts',
    filePath: 'src/api/checkout.ts',
    kind: 'file',
    impactState: 'transitively_affected',
    source: 'deterministic',
    confidence: 0.9,
  },
];

const SAMPLE_EDGES: ImpactEdge[] = [
  {
    id: 'edge_1',
    sourceId: 'file:src/api/orders.ts',
    targetId: 'file:src/auth/verify.ts',
    relation: 'imports',
    source: 'deterministic',
    confidence: 0.98,
  },
  {
    id: 'edge_2',
    sourceId: 'fn:src/api/orders.ts:createOrder:4',
    targetId: 'fn:src/auth/verify.ts:verifySessionToken:16',
    relation: 'calls',
    source: 'deterministic',
    confidence: 0.95,
  },
  {
    id: 'edge_3',
    sourceId: 'file:src/api/checkout.ts',
    targetId: 'file:src/api/orders.ts',
    relation: 'imports',
    source: 'deterministic',
    confidence: 0.98,
  },
];

describe('Impact Graph Intelligence Model & UI', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('builds enriched graph with depths, confirmed vs AI-inferred edges, external deps, and security findings', () => {
    const graph = buildEnrichedImpactGraph({
      nodes: SAMPLE_NODES,
      edges: SAMPLE_EDGES,
      diffFiles: [
        {
          path: 'src/auth/verify.ts',
          status: 'modified',
          languageId: 'typescript',
          capabilityTier: 'deep_ast',
          addedLines: 4,
          removedLines: 1,
          hunks: [
            {
              oldStart: 16,
              oldLines: 2,
              newStart: 16,
              newLines: 5,
              lines: ['-  if (!token) return null;', '+  if (!token || !token.startsWith("v2_")) return null;'],
            },
          ],
          changedFunctions: ['verifySessionToken'],
          changedClasses: [],
          modifiedImports: [],
        },
      ],
      securityFindings: [
        {
          id: 'sec_1',
          category: 'secret_exposure',
          severity: 'critical',
          title: 'Hardcoded Signing Secret',
          filePath: 'src/auth/verify.ts',
          line: 9,
          evidence: 'const api_key = "[REDACTED]";',
          remediation: 'Use server environment variables.',
          confidence: 0.97,
          source: 'deterministic',
          verificationStatus: 'verified',
        },
      ],
      vulnerabilities: [
        {
          packageName: 'lodash',
          ecosystem: 'npm',
          version: '4.17.20',
          osvId: 'GHSA-35jh-r3h4-6jhm',
          aliases: ['CVE-2021-23337'],
          severity: 'high',
          summary: 'Command Injection in lodash',
          fixedVersions: ['4.17.21'],
          filePath: 'package.json',
        },
      ],
      aiReasoning: {
        status: 'completed',
        changeExplanation: 'Auth token format tightened.',
        impactExplanations: [
          {
            title: 'Session middleware may reject legacy tokens',
            affectedFile: 'src/middleware/session.ts',
            affectedSymbol: 'requireSession',
            rationale: 'Calls verifySessionToken indirectly via request header parsing.',
            confidence: 'medium',
          },
        ],
        regressionTests: [],
        improvements: [],
      },
      manifestsScanned: ['package.json', 'requirements.txt'],
      dependenciesStatus: 'complete',
    });

    expect(graph.counts.changed).toBe(2);
    expect(graph.counts.direct).toBe(2);
    expect(graph.counts.indirect).toBe(1);
    expect(graph.counts.externalDependencies).toBe(1);
    expect(graph.counts.aiInferred).toBe(1);
    expect(graph.counts.unaffected).toBe(1); // requirements.txt (unchanged, no vulns)

    const verifyFn = graph.nodeById.get('fn:src/auth/verify.ts:verifySessionToken:16');
    expect(verifyFn?.depth).toBe(0);
    expect(verifyFn?.hasSecurityRisk).toBe(true);
    expect(verifyFn?.maxSeverity).toBe('critical');

    const checkoutFile = graph.nodeById.get('file:src/api/checkout.ts');
    expect(checkoutFile?.depth).toBe(2);
    expect(checkoutFile?.impactType).toBe('indirect');

    const extNode = graph.nodes.find((n) => n.kind === 'external_dependency');
    expect(extNode?.label).toBe('lodash@4.17.20');
    expect(extNode?.visualState).toBe('security_risk');

    const aiEdge = graph.edges.find((e) => e.source === 'ai_inferred');
    expect(aiEdge?.relation).toBe('ai_inferred');

    const focus = computeFocusSubgraph('fn:src/api/orders.ts:createOrder:4', graph.edges);
    expect(focus.nodeIds.has('fn:src/auth/verify.ts:verifySessionToken:16')).toBe(true);

    const stages = computeTraversalStages(graph);
    expect(stages.length).toBeGreaterThanOrEqual(3);
    expect(stages[0]?.depth).toBe(0);
  });

  it('handles large graphs efficiently with progressive cap and branch collapse', () => {
    const manyNodes: ImpactNode[] = Array.from({ length: 85 }, (_, idx) => ({
      id: `file:src/mod_${idx}.ts`,
      label: `src/mod_${idx}.ts`,
      filePath: `src/mod_${idx}.ts`,
      kind: 'file',
      impactState: idx < 3 ? 'changed' : idx < 25 ? 'directly_affected' : 'transitively_affected',
      source: 'deterministic',
      confidence: 0.9,
    }));
    const manyEdges: ImpactEdge[] = Array.from({ length: 82 }, (_, idx) => ({
      id: `e_${idx}`,
      sourceId: `file:src/mod_${idx + 3}.ts`,
      targetId: `file:src/mod_${idx % 3}.ts`,
      relation: 'imports',
      source: 'deterministic',
      confidence: 0.95,
    }));

    const start = performance.now();
    const graph = buildEnrichedImpactGraph({ nodes: manyNodes, edges: manyEdges });
    const capped = layoutVisibleGraph(graph, {
      search: '',
      impactType: 'all',
      severity: 'all',
      source: 'all',
      focusNodeId: null,
      collapsedNodeIds: new Set(),
      showAllLargeGraph: false,
      largeGraphLimit: 40,
    });
    const elapsedMs = performance.now() - start;

    expect(capped.visibleNodes).toHaveLength(40);
    expect(capped.hiddenByCapCount).toBe(45);
    expect(elapsedMs).toBeLessThan(250);

    // Collapsing a changed node hides its downstream branch
    const collapsed = layoutVisibleGraph(graph, {
      search: '',
      impactType: 'all',
      severity: 'all',
      source: 'all',
      focusNodeId: null,
      collapsedNodeIds: new Set(['file:src/mod_0.ts']),
      showAllLargeGraph: true,
      largeGraphLimit: 40,
    });
    expect(collapsed.hiddenByCollapseByParent.get('file:src/mod_0.ts')).toBeGreaterThan(10);
  });

  it('renders interactive controls, opens detailed Node Inspector, and filters/searches nodes', () => {
    render(
      <ImpactGraphPanel
        nodes={SAMPLE_NODES}
        edges={SAMPLE_EDGES}
        affectedModulesCount={2}
        diffFiles={[
          {
            path: 'src/auth/verify.ts',
            status: 'modified',
            languageId: 'typescript',
            capabilityTier: 'deep_ast',
            addedLines: 3,
            removedLines: 1,
            hunks: [
              {
                oldStart: 16,
                oldLines: 1,
                newStart: 16,
                newLines: 2,
                lines: ['+  if (!token) return null;'],
              },
            ],
            changedFunctions: ['verifySessionToken'],
            changedClasses: [],
            modifiedImports: [],
          },
        ]}
        securityFindings={[
          {
            id: 'sec_1',
            category: 'secret_exposure',
            severity: 'critical',
            title: 'Exposed API Secret',
            filePath: 'src/auth/verify.ts',
            line: 9,
            evidence: 'const api_key = "[REDACTED]";',
            remediation: 'Move to env.',
            confidence: 0.98,
            source: 'deterministic',
            verificationStatus: 'verified',
          },
        ]}
        vulnerabilities={[
          {
            packageName: 'lodash',
            ecosystem: 'npm',
            version: '4.17.20',
            osvId: 'GHSA-35jh-r3h4-6jhm',
            aliases: [],
            severity: 'high',
            fixedVersions: ['4.17.21'],
            filePath: 'package.json',
          },
        ]}
        dependenciesStatus="complete"
      />,
    );

    // Controls present
    expect(screen.getByRole('button', { name: /Zoom in graph/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Zoom out graph/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fit graph to screen/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reset graph view and filters/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Animate traversal/i })).toBeInTheDocument();

    // Select node via accessible table button -> Node Inspector Panel opens with full details
    fireEvent.click(screen.getByRole('button', { name: 'verifySessionToken' }));
    const inspector = screen.getByRole('complementary', {
      name: /Node inspector for verifySessionToken/i,
    });
    expect(inspector).toHaveTextContent('src/auth/verify.ts');
    expect(inspector).toHaveTextContent('typescript');
    expect(inspector).toHaveTextContent('modified');
    expect(inspector).toHaveTextContent('CRITICAL');
    expect(inspector).toHaveTextContent('Exposed API Secret');
    expect(inspector).toHaveTextContent('L9');
    expect(inspector).toHaveTextContent('verified');

    // Toggle focus mode inside inspector
    fireEvent.click(screen.getByRole('button', { name: /Focus Dependency Path/i }));
    expect(screen.getByRole('button', { name: /Exit Path Focus Mode/i })).toBeInTheDocument();

    // Search filters visible table & triggers no-match reset state
    const searchInput = screen.getByLabelText(/Search graph nodes/i);
    fireEvent.change(searchInput, { target: { value: 'lodash' } });
    expect(screen.getByRole('button', { name: 'lodash@4.17.20' })).toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'nonexistent_symbol_xyz' } });
    expect(screen.getByText(/No nodes match the current search and filter criteria/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reset Filters/i }));
    expect(screen.getByRole('button', { name: 'verifySessionToken' })).toBeInTheDocument();
  });

  it('distinguishes empty zero-impact state from missing dependency data cleanly', () => {
    const first = render(
      <ImpactGraphPanel
        nodes={[]}
        edges={[]}
        affectedModulesCount={0}
        dependenciesStatus="unavailable"
      />,
    );
    expect(screen.getByText(/No impacted nodes detected for this snapshot/i)).toBeInTheDocument();
    expect(screen.getByText(/OSV data incomplete/i)).toBeInTheDocument();
    expect(screen.getByText(/OSV dependencies unavailable/i)).toBeInTheDocument();
    first.unmount();

    render(
      <ImpactGraphPanel
        nodes={[]}
        edges={[]}
        affectedModulesCount={0}
        dependenciesStatus="complete"
      />,
    );
    expect(
      screen.getByText(/Confirmed changed files had no resolved downstream callers or vulnerable dependencies/i),
    ).toBeInTheDocument();
  });

  it('connects end-to-end with real AST parser, diff, and impact engine output on the polyglot demo', () => {
    const scenario = getDemoScenario('polyglot-auth-billing-change');
    const beforeLangs = summarizeProjectLanguages(scenario.beforeFiles);
    const afterLangs = summarizeProjectLanguages(scenario.afterFiles);
    const manager = new ParserManager();
    const beforeParsed = manager.parseProjectFiles(scenario.beforeFiles, beforeLangs.perFile);
    const afterParsed = manager.parseProjectFiles(scenario.afterFiles, afterLangs.perFile);
    const graph = buildCodeIntelligenceGraph(afterParsed);
    const diff = analyzeSnapshotDiff(
      scenario.beforeFiles,
      scenario.afterFiles,
      beforeParsed,
      afterParsed,
    );
    const impact = analyzeChangeImpact(diff, graph);

    render(
      <ImpactGraphPanel
        nodes={impact.nodes}
        edges={impact.edges}
        affectedModulesCount={impact.affectedModulesCount}
        diffFiles={diff.files}
        languagesDetected={afterLangs.summary.languages.map((l) => ({
          languageId: l.languageId,
          fileCount: l.fileCount,
          tier: l.tier,
          confidence: l.confidence,
        }))}
        dependenciesStatus="complete"
        manifestsScanned={['package.json', 'requirements.txt']}
      />,
    );

    expect(screen.getByRole('button', { name: 'verifySessionToken' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'createOrder' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'handleCheckout' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'worker/billing_sync.py' })).toBeInTheDocument();
  });
});

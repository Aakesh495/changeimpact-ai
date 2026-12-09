'use client';

import '@xyflow/react/dist/style.css';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  Background,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type EdgeTypes,
  type NodeTypes,
} from '@xyflow/react';
import {
  AlertCircle,
  Crosshair,
  Flame,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import type {
  DependencyStatus,
  DependencyVulnerability,
  DiffFileSummary,
  EngineeringImpactReport,
  ImpactEdge,
  ImpactNode,
  SecurityFinding,
} from '@/types/analysis';
import {
  ImpactFlowEdge as ImpactFlowEdgeComponent,
  ImpactNodeCard,
  type ImpactFlowEdge,
  type ImpactFlowNode,
} from './custom-graph-nodes';
import {
  buildEnrichedImpactGraph,
  computeTraversalStages,
  layoutVisibleGraph,
  type EnrichedGraphNode,
  type GraphFilterOptions,
} from './graph-model';
import { NodeInspectorPanel } from './node-inspector-panel';

const nodeTypes: NodeTypes = {
  impactCard: ImpactNodeCard,
};

const edgeTypes: EdgeTypes = {
  impactEdge: ImpactFlowEdgeComponent,
};

export interface ImpactGraphPanelProps {
  nodes: ImpactNode[];
  edges: ImpactEdge[];
  affectedModulesCount: number;
  diffFiles?: DiffFileSummary[];
  securityFindings?: SecurityFinding[];
  vulnerabilities?: DependencyVulnerability[];
  aiReasoning?: EngineeringImpactReport['aiReasoning'];
  languagesDetected?: EngineeringImpactReport['languages']['detected'];
  dependenciesStatus?: DependencyStatus;
  manifestsScanned?: string[];
}

function stateBadgeTone(node: EnrichedGraphNode): 'info' | 'warning' | 'danger' | 'success' | 'neutral' {
  if (node.hasSecurityRisk) return 'danger';
  if (node.impactType === 'changed') return 'success';
  if (node.impactType === 'direct' || node.impactType === 'indirect') return 'info';
  if (node.impactType === 'ai_inferred') return 'warning';
  return 'neutral';
}

function ImpactFlowViewportControls({
  onResetAll,
}: {
  onResetAll: () => void;
}) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        size="sm"
        variant="secondary"
        type="button"
        aria-label="Zoom in graph"
        onClick={() => {
          try {
            void zoomIn({ duration: 200 });
          } catch {
            // Safe no-op in non-DOM test environments
          }
        }}
      >
        <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
      <Button
        size="sm"
        variant="secondary"
        type="button"
        aria-label="Zoom out graph"
        onClick={() => {
          try {
            void zoomOut({ duration: 200 });
          } catch {
            // Safe no-op in non-DOM test environments
          }
        }}
      >
        <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
      <Button
        size="sm"
        variant="secondary"
        type="button"
        aria-label="Fit graph to screen"
        onClick={() => {
          try {
            void fitView({ padding: 0.18, duration: 240 });
          } catch {
            // Safe no-op in non-DOM test environments
          }
        }}
      >
        <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
        Fit
      </Button>
      <Button
        size="sm"
        variant="secondary"
        type="button"
        aria-label="Reset graph view and filters"
        onClick={() => {
          onResetAll();
          try {
            void fitView({ padding: 0.18, duration: 240 });
          } catch {
            // Safe no-op in non-DOM test environments
          }
        }}
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        Reset View
      </Button>
    </div>
  );
}

function ImpactGraphInner(props: ImpactGraphPanelProps) {
  const {
    nodes,
    edges,
    affectedModulesCount,
    diffFiles,
    securityFindings,
    vulnerabilities,
    aiReasoning,
    languagesDetected,
    dependenciesStatus,
    manifestsScanned,
  } = props;

  const enrichedGraph = useMemo(
    () =>
      buildEnrichedImpactGraph({
        nodes,
        edges,
        diffFiles,
        securityFindings,
        vulnerabilities,
        aiReasoning,
        languagesDetected,
        dependenciesStatus,
        manifestsScanned,
      }),
    [
      nodes,
      edges,
      diffFiles,
      securityFindings,
      vulnerabilities,
      aiReasoning,
      languagesDetected,
      dependenciesStatus,
      manifestsScanned,
    ],
  );

  // Interactive controls state
  const [search, setSearch] = useState('');
  const [impactType, setImpactType] = useState<GraphFilterOptions['impactType']>('all');
  const [severity, setSeverity] = useState<GraphFilterOptions['severity']>('all');
  const [source, setSource] = useState<GraphFilterOptions['source']>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const [collapsedNodeIds, setCollapsedNodeIds] = useState<Set<string>>(() => new Set());
  const [showAllLargeGraph, setShowAllLargeGraph] = useState(false);
  const [layoutVersion, setLayoutVersion] = useState(0);

  // Animated traversal state
  const [traversalPlaying, setTraversalPlaying] = useState(false);
  const [traversalStep, setTraversalStep] = useState<number | null>(null);

  const traversalStages = useMemo(
    () => computeTraversalStages(enrichedGraph),
    [enrichedGraph],
  );

  useEffect(() => {
    if (!traversalPlaying || traversalStages.length === 0) return;

    const timer = setInterval(() => {
      setTraversalStep((prev) => {
        if (prev === null) return 0;
        if (prev + 1 >= traversalStages.length) {
          setTraversalPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 950);

    return () => clearInterval(timer);
  }, [traversalPlaying, traversalStages.length]);

  const toggleCollapseBranch = useCallback((nodeId: string) => {
    setCollapsedNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  const positioned = useMemo(
    () =>
      layoutVisibleGraph(enrichedGraph, {
        search,
        impactType,
        severity,
        source,
        focusNodeId,
        collapsedNodeIds,
        showAllLargeGraph,
        largeGraphLimit: 40,
      }),
    [
      enrichedGraph,
      search,
      impactType,
      severity,
      source,
      focusNodeId,
      collapsedNodeIds,
      showAllLargeGraph,
    ],
  );

  // Determine hovered neighbors for interactive highlight
  const hoveredSet = useMemo(() => {
    if (!hoveredNodeId) return null;
    const connectedNodes = new Set<string>([hoveredNodeId]);
    const connectedEdges = new Set<string>();
    for (const e of positioned.visibleEdges) {
      if (e.sourceId === hoveredNodeId || e.targetId === hoveredNodeId) {
        connectedEdges.add(e.id);
        connectedNodes.add(e.sourceId);
        connectedNodes.add(e.targetId);
      }
    }
    return { nodeIds: connectedNodes, edgeIds: connectedEdges };
  }, [hoveredNodeId, positioned.visibleEdges]);

  const activeTraversal =
    traversalStep !== null && traversalStages[traversalStep]
      ? traversalStages[traversalStep]!
      : null;

  const computedFlowNodes: ImpactFlowNode[] = useMemo(
    () =>
      positioned.visibleNodes.map((n) => {
        const pos = positioned.positions.get(n.id) ?? { x: 40, y: 40 };
        const inFocus = positioned.focusNodeIds ? positioned.focusNodeIds.has(n.id) : true;
        const inHover = hoveredSet ? hoveredSet.nodeIds.has(n.id) : true;
        const inTraversal = activeTraversal ? activeTraversal.nodeIds.has(n.id) : false;
        const isDimmed =
          (positioned.focusNodeIds !== null && !inFocus) ||
          (hoveredSet !== null && !inHover) ||
          (activeTraversal !== null && !inTraversal);

        return {
          id: n.id,
          type: 'impactCard',
          position: pos,
          data: {
            node: n,
            isSelected: selectedNodeId === n.id,
            isDimmed,
            isHighlighted:
              (hoveredSet !== null && inHover && hoveredNodeId !== n.id) ||
              (positioned.focusNodeIds !== null && inFocus),
            isTraversalActive: inTraversal && traversalStep !== null,
            isCollapsed: collapsedNodeIds.has(n.id),
            collapsedHiddenCount: positioned.hiddenByCollapseByParent.get(n.id) ?? 0,
            onToggleCollapse: toggleCollapseBranch,
          },
        };
      }),
    [
      positioned,
      hoveredSet,
      activeTraversal,
      selectedNodeId,
      hoveredNodeId,
      traversalStep,
      collapsedNodeIds,
      toggleCollapseBranch,
    ],
  );

  const computedFlowEdges: ImpactFlowEdge[] = useMemo(
    () =>
      positioned.visibleEdges.map((e) => {
        const inFocus = positioned.focusEdgeIds ? positioned.focusEdgeIds.has(e.id) : true;
        const inHover = hoveredSet ? hoveredSet.edgeIds.has(e.id) : true;
        const inTraversal = activeTraversal ? activeTraversal.edgeIds.has(e.id) : false;
        const isHighlighted =
          (hoveredSet !== null && inHover) ||
          (positioned.focusEdgeIds !== null && inFocus) ||
          inTraversal;
        const isDimmed =
          (positioned.focusEdgeIds !== null && !inFocus) ||
          (hoveredSet !== null && !inHover) ||
          (activeTraversal !== null && !inTraversal);

        return {
          id: e.id,
          source: e.sourceId,
          target: e.targetId,
          type: 'impactEdge',
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color:
              e.source === 'ai_inferred'
                ? '#a78bfa'
                : e.relation === 'depends_on'
                  ? '#fb7185'
                  : '#38bdf8',
          },
          data: {
            edge: e,
            isHighlighted,
            isDimmed,
            isTraversalActive: inTraversal && traversalStep !== null,
          },
        };
      }),
    [positioned, hoveredSet, activeTraversal, traversalStep],
  );

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<ImpactFlowNode>(computedFlowNodes);
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState<ImpactFlowEdge>(computedFlowEdges);

  // Sync structural/layout changes & visual data updates while preserving dragged positions when only highlight changes
  const structuralKey = useMemo(
    () =>
      `${layoutVersion}:${positioned.visibleNodes.map((n) => n.id).join(',')}|${positioned.visibleEdges.map((e) => e.id).join(',')}`,
    [layoutVersion, positioned.visibleNodes, positioned.visibleEdges],
  );

  useEffect(() => {
    setRfNodes(computedFlowNodes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structuralKey]);

  useEffect(() => {
    setRfNodes((prev) => {
      const prevPos = new Map(prev.map((p) => [p.id, p.position]));
      return computedFlowNodes.map((nextNode) => ({
        ...nextNode,
        position: prevPos.get(nextNode.id) ?? nextNode.position,
      }));
    });
    setRfEdges(computedFlowEdges);
  }, [computedFlowNodes, computedFlowEdges, setRfNodes, setRfEdges]);

  const selectedNode = selectedNodeId ? enrichedGraph.nodeById.get(selectedNodeId) ?? null : null;

  const handleResetAll = useCallback(() => {
    setSearch('');
    setImpactType('all');
    setSeverity('all');
    setSource('all');
    setFocusNodeId(null);
    setHoveredNodeId(null);
    setCollapsedNodeIds(new Set());
    setShowAllLargeGraph(false);
    setTraversalPlaying(false);
    setTraversalStep(null);
    setLayoutVersion((v) => v + 1);
  }, []);

  const handleToggleTraversal = useCallback(() => {
    if (traversalPlaying) {
      setTraversalPlaying(false);
      return;
    }
    if (traversalStages.length === 0) return;
    setTraversalStep(0);
    setTraversalPlaying(true);
  }, [traversalPlaying, traversalStages.length]);

  const hotspots = useMemo(
    () => enrichedGraph.nodes.filter((n) => n.isCriticalHotspot).slice(0, 5),
    [enrichedGraph.nodes],
  );

  return (
    <div className="space-y-6">
      <Card className="space-y-4">
        {/* Header & Intelligence Metrics */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Interactive Change Impact &amp; Dependency Intelligence Graph</CardTitle>
            <CardDescription>
              {enrichedGraph.counts.changed} changed · {enrichedGraph.counts.direct} direct ·{' '}
              {enrichedGraph.counts.indirect} indirect · {affectedModulesCount} downstream module(s) ·{' '}
              {enrichedGraph.counts.externalDependencies} vulnerable external dep(s) ·{' '}
              {enrichedGraph.counts.aiInferred} AI-only hypothesis node(s)
            </CardDescription>
          </div>

          <ImpactFlowViewportControls onResetAll={handleResetAll} />
        </div>

        {/* Honest Data-Completeness Bar (Distinguishes Missing Data vs Zero Impact) */}
        {(enrichedGraph.dataCompleteness.hasMissingDependencies ||
          enrichedGraph.dataCompleteness.hasPartialParsers ||
          enrichedGraph.dataCompleteness.aiStatus === 'unavailable' ||
          enrichedGraph.dataCompleteness.aiStatus === 'failed') && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span>Partial intelligence coverage:</span>
            {enrichedGraph.dataCompleteness.hasMissingDependencies && (
              <Badge tone="warning">
                OSV dependencies {enrichedGraph.dataCompleteness.dependenciesStatus}
              </Badge>
            )}
            {enrichedGraph.dataCompleteness.hasPartialParsers && (
              <Badge tone="warning">Non-AST parser fallback active on some files</Badge>
            )}
            {(enrichedGraph.dataCompleteness.aiStatus === 'unavailable' ||
              enrichedGraph.dataCompleteness.aiStatus === 'failed') && (
              <Badge tone="neutral">
                AI hypotheses {enrichedGraph.dataCompleteness.aiStatus} (deterministic graph only)
              </Badge>
            )}
          </div>
        )}

        {/* Filter, Search & Traversal Controls */}
        <div className="grid gap-2.5 rounded-xl border border-slate-800/90 bg-slate-950/60 p-3 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <label htmlFor="impact-graph-search" className="sr-only">
              Search graph nodes by file, function, or package
            </label>
            <Search
              className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="impact-graph-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search file, function, CVE, package..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-400"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="impact-type-filter" className="sr-only">
              Filter by impact type
            </label>
            <select
              id="impact-type-filter"
              value={impactType}
              onChange={(e) => setImpactType(e.target.value as GraphFilterOptions['impactType'])}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="all">All Impact Types</option>
              <option value="changed">Changed (Cyan)</option>
              <option value="direct">Direct Impact (Blue)</option>
              <option value="indirect">Indirect Impact (Blue)</option>
              <option value="security_risk">Security Risks (Red)</option>
              <option value="ai_inferred">AI-Inferred (Violet)</option>
              <option value="external_dependency">External Deps</option>
              <option value="unaffected">Unaffected</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="impact-severity-filter" className="sr-only">
              Filter by severity
            </label>
            <select
              id="impact-severity-filter"
              value={severity}
              onChange={(e) =>
                setSeverity(e.target.value as GraphFilterOptions['severity'])
              }
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="all">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="none">No Security Findings</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="impact-source-filter" className="sr-only">
              Filter by analysis source
            </label>
            <select
              id="impact-source-filter"
              value={source}
              onChange={(e) => setSource(e.target.value as GraphFilterOptions['source'])}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            >
              <option value="all">All Sources</option>
              <option value="deterministic">Deterministic Only</option>
              <option value="ai_inferred">AI-Inferred Only</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 md:col-span-2 md:justify-end">
            <Button
              size="sm"
              type="button"
              variant={traversalPlaying ? 'primary' : 'secondary'}
              onClick={handleToggleTraversal}
              disabled={traversalStages.length === 0}
              aria-label="Animate traversal from changed code"
            >
              {traversalPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Traverse
                </>
              )}
            </Button>

            {selectedNode && (
              <Button
                size="sm"
                type="button"
                variant={focusNodeId === selectedNode.id ? 'primary' : 'secondary'}
                onClick={() =>
                  setFocusNodeId((curr) => (curr === selectedNode.id ? null : selectedNode.id))
                }
                aria-label="Toggle focus mode on selected node"
              >
                <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                Focus
              </Button>
            )}
          </div>
        </div>

        {/* Traversal & Progressive Large-Graph Banner */}
        {(traversalStep !== null || positioned.hiddenByCapCount > 0 || collapsedNodeIds.size > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan-500/30 bg-cyan-950/30 px-3 py-2 text-xs text-cyan-100">
            <div className="flex flex-wrap items-center gap-2">
              {traversalStep !== null && (
                <span>
                  Traversal Step {traversalStep + 1}/{traversalStages.length} · Depth D
                  {traversalStages[traversalStep]?.depth ?? 0} ({activeTraversal?.nodeIds.size ?? 0}{' '}
                  node(s) reached)
                </span>
              )}
              {positioned.hiddenByCapCount > 0 && (
                <span>
                  Progressive mode: showing {positioned.visibleNodes.length} prioritized nodes (
                  {positioned.hiddenByCapCount} hidden for smooth rendering).
                </span>
              )}
              {collapsedNodeIds.size > 0 && (
                <span>{collapsedNodeIds.size} branch(es) collapsed.</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {traversalStep !== null && (
                <Button
                  size="sm"
                  variant="ghost"
                  type="button"
                  onClick={() => {
                    setTraversalPlaying(false);
                    setTraversalStep(null);
                  }}
                >
                  Clear Traversal
                </Button>
              )}
              {positioned.hiddenByCapCount > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  type="button"
                  onClick={() => setShowAllLargeGraph(true)}
                >
                  Show All ({positioned.visibleNodes.length + positioned.hiddenByCapCount})
                </Button>
              )}
              {collapsedNodeIds.size > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  type="button"
                  onClick={() => setCollapsedNodeIds(new Set())}
                >
                  Expand Branches
                </Button>
              )}
            </div>
          </div>
        )}

        {/* Graph Canvas + Inspector Split Layout */}
        <div className="grid gap-4 lg:grid-cols-12">
          <div
            aria-label="Interactive change impact graph"
            className={[
              'h-[520px] w-full overflow-hidden rounded-xl border border-slate-800 bg-[#050811]',
              selectedNode ? 'lg:col-span-8' : 'lg:col-span-9',
            ].join(' ')}
          >
            {rfNodes.length > 0 ? (
              <ReactFlow
                nodes={rfNodes}
                edges={rfEdges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeClick={(_event, node) => setSelectedNodeId(node.id)}
                onNodeMouseEnter={(_event, node) => setHoveredNodeId(node.id)}
                onNodeMouseLeave={() => setHoveredNodeId(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSelectedNodeId(null);
                    setFocusNodeId(null);
                  }
                }}
                fitView
                fitViewOptions={{ padding: 0.18 }}
                minZoom={0.25}
                maxZoom={1.8}
                nodesDraggable
                panOnDrag
                proOptions={{ hideAttribution: true }}
              >
                <Background color="#1e293b" gap={22} />
              </ReactFlow>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-slate-300">
                <p className="font-semibold text-slate-100">
                  {enrichedGraph.nodes.length === 0
                    ? 'No impacted nodes detected for this snapshot.'
                    : 'No nodes match the current search and filter criteria.'}
                </p>
                <p className="max-w-md text-xs text-slate-400">
                  {enrichedGraph.nodes.length === 0
                    ? enrichedGraph.dataCompleteness.hasMissingDependencies
                      ? 'Note: external dependency vulnerability lookup did not complete cleanly (OSV data incomplete).'
                      : 'Confirmed changed files had no resolved downstream callers or vulnerable dependencies.'
                    : 'Clear filters or click Reset View to restore all analyzed nodes.'}
                </p>
                {enrichedGraph.nodes.length > 0 && (
                  <Button size="sm" variant="secondary" type="button" onClick={handleResetAll}>
                    Reset Filters
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Right Panel: Node Inspector OR Legend & Critical Hotspots */}
          <div className={selectedNode ? 'h-[520px] lg:col-span-4' : 'lg:col-span-3'}>
            {selectedNode ? (
              <NodeInspectorPanel
                node={selectedNode}
                nodeById={enrichedGraph.nodeById}
                isFocusActive={focusNodeId === selectedNode.id}
                onToggleFocus={(id) => setFocusNodeId((curr) => (curr === id ? null : id))}
                onSelectNode={(id) => setSelectedNodeId(id)}
                onClose={() => {
                  setSelectedNodeId(null);
                  setFocusNodeId(null);
                }}
              />
            ) : (
              <aside
                aria-label="Graph legend and critical hotspots"
                className="flex h-full flex-col justify-between space-y-4 rounded-xl border border-slate-800 bg-[#070d1b]/95 p-4 text-xs"
              >
                <div className="space-y-4">
                  <div>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Node Visual States
                    </h3>
                    <ul className="mt-2 space-y-1.5 text-slate-300">
                      <li className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" aria-hidden="true" />
                        <span><strong className="text-slate-100">Changed</strong> — modified source</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-sky-400" aria-hidden="true" />
                        <span><strong className="text-slate-100">Confirmed Impact</strong> — Direct (D1) / Indirect (D2+)</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-violet-400" aria-hidden="true" />
                        <span><strong className="text-slate-100">AI-Inferred</strong> — Gemini hypothesis</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-rose-400" aria-hidden="true" />
                        <span><strong className="text-slate-100">Security Risk</strong> — secret, rule, or CVE</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full bg-slate-500" aria-hidden="true" />
                        <span><strong className="text-slate-100">Unaffected</strong> — zero impact / out-of-focus</span>
                      </li>
                    </ul>
                  </div>

                  <div>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Relationship Edges
                    </h3>
                    <ul className="mt-2 space-y-1.5 text-slate-300">
                      <li className="flex items-center gap-2">
                        <span className="inline-block h-0.5 w-5 bg-sky-400" aria-hidden="true" />
                        <span>Solid blue — confirmed AST call/import</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <span
                          className="inline-block h-0.5 w-5 border-t-2 border-dashed border-violet-400"
                          aria-hidden="true"
                        />
                        <span>Dashed violet — AI hypothesis</span>
                      </li>
                      <li className="flex items-center gap-2">
                        <span
                          className="inline-block h-0.5 w-5 border-t-2 border-dotted border-rose-400"
                          aria-hidden="true"
                        />
                        <span>Dotted red — OSV external package</span>
                      </li>
                    </ul>
                  </div>

                  <div>
                    <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <Flame className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                      Critical Impact Hotspots
                    </h3>
                    {hotspots.length === 0 ? (
                      <p className="mt-2 text-slate-400">No high-degree hotspots detected.</p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {hotspots.map((hs) => (
                          <li key={hs.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedNodeId(hs.id)}
                              className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-left hover:border-cyan-400/50"
                            >
                              <span className="truncate font-mono text-slate-100">{hs.label}</span>
                              <span className="shrink-0 font-mono text-[10px] text-amber-200">
                                {hs.incomingEdges.length + hs.outgoingEdges.length} links
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <p className="border-t border-slate-800 pt-3 text-[11px] text-slate-400">
                  Click any node card or table row to inspect evidence, line numbers, relationships, and confidence.
                </p>
              </aside>
            )}
          </div>
        </div>
      </Card>

      {/* Accessible Tabular Fallback */}
      <Card>
        <CardTitle>Accessible Impact Breakdown Table</CardTitle>
        <CardDescription>
          Keyboard- and screen-reader-accessible summary of every impacted node. Press Enter or click any row to inspect details.
        </CardDescription>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <caption className="sr-only">Accessible impact analysis breakdown table</caption>
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th scope="col" className="py-2 pr-4 font-semibold">Node</th>
                <th scope="col" className="py-2 pr-4 font-semibold">File Path</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Kind</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Depth</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Impact Type</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Severity</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Source</th>
                <th scope="col" className="py-2 font-semibold">Confidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {positioned.visibleNodes.map((node) => {
                const selected = selectedNodeId === node.id;
                return (
                  <tr
                    key={node.id}
                    onClick={() => setSelectedNodeId(node.id)}
                    className={[
                      'cursor-pointer text-slate-200 transition-colors hover:bg-slate-900/80',
                      selected ? 'bg-cyan-950/40' : '',
                    ].join(' ')}
                  >
                    <td className="py-2 pr-4 font-mono font-semibold">
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedNodeId(node.id);
                        }}
                        className="text-left hover:text-cyan-200 focus:outline-none focus-visible:underline"
                      >
                        {node.label}
                      </button>
                    </td>
                    <td className="py-2 pr-4 font-mono text-slate-300">{node.filePath}</td>
                    <td className="py-2 pr-4">{node.kind}</td>
                    <td className="py-2 pr-4 font-mono">
                      {node.depth !== null ? `D${node.depth}` : '—'}
                    </td>
                    <td className="py-2 pr-4">
                      <Badge tone={stateBadgeTone(node)}>
                        {node.impactType.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="py-2 pr-4">
                      {node.hasSecurityRisk ? (
                        <Badge tone="danger">{node.maxSeverity.toUpperCase()}</Badge>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                    <td className="py-2 pr-4">{node.source}</td>
                    <td className="py-2 font-mono">{Math.round(node.confidence * 100)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

export function ImpactGraphPanel(props: ImpactGraphPanelProps) {
  return (
    <ReactFlowProvider>
      <ImpactGraphInner {...props} />
    </ReactFlowProvider>
  );
}

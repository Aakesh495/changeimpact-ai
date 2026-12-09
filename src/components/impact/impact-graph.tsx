'use client';

import '@xyflow/react/dist/style.css';
import { useMemo } from 'react';
import { Background, Controls, MarkerType, ReactFlow, type Edge, type Node } from '@xyflow/react';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import type { ImpactEdge, ImpactNode } from '@/types/analysis';

function nodeStyle(state: ImpactNode['impactState']): {
  border: string;
  background: string;
  color: string;
} {
  if (state === 'changed') {
    return {
      border: '1.5px solid #22d3ee',
      background: '#083344',
      color: '#ecfeff',
    };
  }
  if (state === 'directly_affected') {
    return {
      border: '1.5px solid #38bdf8',
      background: '#0c2340',
      color: '#e0f2fe',
    };
  }
  return {
    border: '1.5px solid #a78bfa',
    background: '#1e1b4b',
    color: '#ede9fe',
  };
}

function stateBadgeTone(state: ImpactNode['impactState']): 'info' | 'warning' | 'danger' {
  if (state === 'changed') return 'danger';
  if (state === 'directly_affected') return 'warning';
  return 'info';
}

export function ImpactGraphPanel({
  nodes,
  edges,
  affectedModulesCount,
}: {
  nodes: ImpactNode[];
  edges: ImpactEdge[];
  affectedModulesCount: number;
}) {
  const flowNodes: Node[] = useMemo(() => {
    const columns: Record<ImpactNode['impactState'], ImpactNode[]> = {
      changed: [],
      directly_affected: [],
      transitively_affected: [],
    };
    for (const n of nodes) {
      columns[n.impactState].push(n);
    }

    const laidOut: Node[] = [];
    const colOrder: ImpactNode['impactState'][] = [
      'changed',
      'directly_affected',
      'transitively_affected',
    ];

    colOrder.forEach((state, colIdx) => {
      columns[state].forEach((node, rowIdx) => {
        const s = nodeStyle(node.impactState);
        laidOut.push({
          id: node.id,
          position: { x: colIdx * 290 + 30, y: rowIdx * 96 + 30 },
          data: {
            label: `${node.label} (${node.kind})`,
          },
          style: {
            border: s.border,
            background: s.background,
            color: s.color,
            borderRadius: '10px',
            padding: '8px 12px',
            fontSize: '12px',
            fontWeight: 600,
            width: 235,
          },
        });
      });
    });
    return laidOut;
  }, [nodes]);

  const flowEdges: Edge[] = useMemo(
    () =>
      edges.map((e) => ({
        id: e.id,
        source: e.sourceId,
        target: e.targetId,
        label: e.relation,
        animated: e.source === 'ai_inferred',
        markerEnd: { type: MarkerType.ArrowClosed },
        style: {
          stroke: e.source === 'deterministic' ? '#38bdf8' : '#a78bfa',
          strokeDasharray: e.source === 'ai_inferred' ? '5 5' : undefined,
        },
        labelStyle: { fill: '#cbd5e1', fontSize: 10 },
      })),
    [edges],
  );

  return (
    <div className="space-y-6">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Dependency &amp; Call Impact Graph</CardTitle>
            <CardDescription>
              {nodes.length} impacted node(s) across {affectedModulesCount} downstream module(s).
              Solid edges denote deterministic AST/import links; dashed edges denote AI hypotheses.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge tone="danger">Changed</Badge>
            <Badge tone="warning">Directly Affected</Badge>
            <Badge tone="info">Transitively Affected</Badge>
          </div>
        </div>

        <div
          aria-label="Interactive change impact graph"
          className="h-[380px] w-full overflow-hidden rounded-xl border border-slate-800 bg-[#050811]"
        >
          {flowNodes.length > 0 ? (
            <ReactFlow nodes={flowNodes} edges={flowEdges} fitView proOptions={{ hideAttribution: true }}>
              <Background color="#1e293b" gap={20} />
              <Controls />
            </ReactFlow>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">
              No graph nodes generated for this change.
            </div>
          )}
        </div>
      </Card>

      {/* Accessible Tabular Fallback */}
      <Card>
        <CardTitle>Accessible Impact Breakdown Table</CardTitle>
        <CardDescription>
          Keyboard- and screen-reader-accessible summary of every impacted symbol and module.
        </CardDescription>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-4 font-semibold">Node</th>
                <th className="py-2 pr-4 font-semibold">File Path</th>
                <th className="py-2 pr-4 font-semibold">Kind</th>
                <th className="py-2 pr-4 font-semibold">Impact State</th>
                <th className="py-2 pr-4 font-semibold">Source</th>
                <th className="py-2 font-semibold">Confidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {nodes.map((node) => (
                <tr key={node.id} className="text-slate-200">
                  <td className="py-2 pr-4 font-mono font-semibold">{node.label}</td>
                  <td className="py-2 pr-4 font-mono text-slate-300">{node.filePath}</td>
                  <td className="py-2 pr-4">{node.kind}</td>
                  <td className="py-2 pr-4">
                    <Badge tone={stateBadgeTone(node.impactState)}>
                      {node.impactState.replace('_', ' ')}
                    </Badge>
                  </td>
                  <td className="py-2 pr-4">{node.source}</td>
                  <td className="py-2 font-mono">{Math.round(node.confidence * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

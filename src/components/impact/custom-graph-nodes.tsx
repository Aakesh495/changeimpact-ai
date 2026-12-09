'use client';

import { memo } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  Position,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  AlertTriangle,
  Box,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Flame,
  FunctionSquare,
  Package,
  Sparkles,
} from 'lucide-react';
import type { EnrichedGraphEdge, EnrichedGraphNode, GraphVisualState } from './graph-model';

export interface ImpactFlowNodeData extends Record<string, unknown> {
  node: EnrichedGraphNode;
  isSelected: boolean;
  isDimmed: boolean;
  isHighlighted: boolean;
  isTraversalActive: boolean;
  isCollapsed: boolean;
  collapsedHiddenCount: number;
  onToggleCollapse: (nodeId: string) => void;
}

export interface ImpactFlowEdgeData extends Record<string, unknown> {
  edge: EnrichedGraphEdge;
  isHighlighted: boolean;
  isDimmed: boolean;
  isTraversalActive: boolean;
}

export type ImpactFlowNode = Node<ImpactFlowNodeData, 'impactCard'>;
export type ImpactFlowEdge = Edge<ImpactFlowEdgeData, 'impactEdge'>;

function getVisualStyles(visualState: GraphVisualState, hasSecurityRisk: boolean): {
  borderClass: string;
  bgClass: string;
  glowClass: string;
  accentDotClass: string;
  stateLabel: string;
  pillClass: string;
} {
  switch (visualState) {
    case 'changed':
      return {
        borderClass: hasSecurityRisk ? 'border-rose-400/80' : 'border-cyan-400/80',
        bgClass: 'bg-[#071926]/95',
        glowClass: hasSecurityRisk
          ? 'shadow-[0_0_22px_-6px_rgba(244,63,94,0.45)]'
          : 'shadow-[0_0_22px_-6px_rgba(34,211,238,0.45)]',
        accentDotClass: 'bg-cyan-400',
        stateLabel: 'Changed',
        pillClass: 'border-cyan-400/40 bg-cyan-950/80 text-cyan-200',
      };
    case 'confirmed_impact':
      return {
        borderClass: hasSecurityRisk ? 'border-rose-400/80' : 'border-sky-400/75',
        bgClass: 'bg-[#09152b]/95',
        glowClass: hasSecurityRisk
          ? 'shadow-[0_0_20px_-6px_rgba(244,63,94,0.4)]'
          : 'shadow-[0_0_20px_-6px_rgba(56,189,248,0.35)]',
        accentDotClass: 'bg-sky-400',
        stateLabel: 'Confirmed',
        pillClass: 'border-sky-400/40 bg-sky-950/80 text-sky-200',
      };
    case 'ai_inferred':
      return {
        borderClass: 'border-violet-400/75',
        bgClass: 'bg-[#171230]/95',
        glowClass: 'shadow-[0_0_20px_-6px_rgba(167,139,250,0.4)]',
        accentDotClass: 'bg-violet-400',
        stateLabel: 'AI Inferred',
        pillClass: 'border-violet-400/40 bg-violet-950/80 text-violet-200',
      };
    case 'security_risk':
      return {
        borderClass: 'border-rose-500/85',
        bgClass: 'bg-[#210b16]/95',
        glowClass: 'shadow-[0_0_22px_-6px_rgba(244,63,94,0.5)]',
        accentDotClass: 'bg-rose-400',
        stateLabel: 'Security Risk',
        pillClass: 'border-rose-400/50 bg-rose-950/80 text-rose-200',
      };
    case 'unaffected':
    default:
      return {
        borderClass: 'border-slate-700/80',
        bgClass: 'bg-slate-900/90',
        glowClass: 'shadow-sm',
        accentDotClass: 'bg-slate-500',
        stateLabel: 'Unaffected',
        pillClass: 'border-slate-700 bg-slate-800/80 text-slate-300',
      };
  }
}

function KindIcon({ kind }: { kind: EnrichedGraphNode['kind'] }) {
  const cls = 'h-3.5 w-3.5 shrink-0';
  if (kind === 'external_dependency') return <Package className={`${cls} text-rose-300`} aria-hidden="true" />;
  if (kind === 'function' || kind === 'method') {
    return <FunctionSquare className={`${cls} text-cyan-300`} aria-hidden="true" />;
  }
  if (kind === 'class') return <Box className={`${cls} text-sky-300`} aria-hidden="true" />;
  if (kind === 'module') return <Sparkles className={`${cls} text-violet-300`} aria-hidden="true" />;
  return <FileCode2 className={`${cls} text-slate-300`} aria-hidden="true" />;
}

export const ImpactNodeCard = memo(function ImpactNodeCard({
  data,
}: NodeProps<ImpactFlowNode>) {
  const {
    node,
    isSelected,
    isDimmed,
    isHighlighted,
    isTraversalActive,
    isCollapsed,
    collapsedHiddenCount,
    onToggleCollapse,
  } = data;

  const styles = getVisualStyles(node.visualState, node.hasSecurityRisk);
  const displayName =
    node.kind === 'file' ? node.label.split('/').pop() ?? node.label : node.label;

  return (
    <div
      className={[
        'group relative w-[262px] rounded-xl border px-3.5 py-2.5 text-left transition-all duration-200',
        styles.bgClass,
        styles.borderClass,
        styles.glowClass,
        isSelected ? 'ring-2 ring-cyan-300 ring-offset-2 ring-offset-[#050811]' : '',
        isHighlighted && !isSelected ? 'ring-1 ring-sky-300/70' : '',
        isTraversalActive ? 'scale-[1.02] ring-2 ring-cyan-400/90' : '',
        isDimmed ? 'opacity-25 saturate-50' : 'opacity-100',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !border !border-slate-900 !bg-cyan-400/80"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2.5 !w-2.5 !border !border-slate-900 !bg-sky-400/80"
      />

      {/* Top metadata row */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={`h-2 w-2 shrink-0 rounded-full ${styles.accentDotClass}`} aria-hidden="true" />
          <KindIcon kind={node.kind} />
          <span className="truncate font-mono text-xs font-semibold text-slate-100" title={node.label}>
            {displayName}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {node.depth !== null && (
            <span
              className="rounded border border-slate-700/80 bg-slate-950/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
              title={`Dependency depth ${node.depth}`}
            >
              D{node.depth}
            </span>
          )}
          {node.isCriticalHotspot && (
            <span
              className="inline-flex items-center gap-0.5 rounded border border-amber-400/40 bg-amber-950/70 px-1 py-0.5 text-[10px] font-medium text-amber-200"
              title="Critical impact hotspot"
            >
              <Flame className="h-2.5 w-2.5 text-amber-300" aria-hidden="true" />
            </span>
          )}
        </div>
      </div>

      {/* Subpath / ecosystem line */}
      <p className="mt-1 truncate font-mono text-[10px] text-slate-400" title={node.filePath}>
        {node.kind === 'external_dependency'
          ? `${node.language} · from ${node.filePath}`
          : node.filePath}
      </p>

      {/* Bottom status badges + branch collapse control */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <span
            className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium ${styles.pillClass}`}
          >
            {node.impactType === 'direct'
              ? 'Direct'
              : node.impactType === 'indirect'
                ? 'Indirect'
                : node.impactType === 'external_dependency'
                  ? 'External'
                  : styles.stateLabel}
          </span>

          {node.hasSecurityRisk && (
            <span className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-950/90 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
              <AlertTriangle className="h-2.5 w-2.5 text-rose-300" aria-hidden="true" />
              {node.maxSeverity.toUpperCase()}
            </span>
          )}
        </div>

        {(node.collapsibleChildCount > 0 || isCollapsed) && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse(node.id);
            }}
            aria-label={isCollapsed ? `Expand branch from ${node.label}` : `Collapse branch from ${node.label}`}
            className="inline-flex items-center gap-0.5 rounded border border-slate-700 bg-slate-950/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-200 hover:border-cyan-400/60 hover:text-cyan-200"
          >
            {isCollapsed ? (
              <>
                <ChevronRight className="h-3 w-3" aria-hidden="true" />
                +{collapsedHiddenCount}
              </>
            ) : (
              <>
                <ChevronDown className="h-3 w-3" aria-hidden="true" />
                {node.collapsibleChildCount}
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
});

export const ImpactFlowEdge = memo(function ImpactFlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  data,
}: EdgeProps<ImpactFlowEdge>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const edge = data?.edge;
  const isAi = edge?.source === 'ai_inferred';
  const isExternalDep = edge?.relation === 'depends_on';
  const isHighlighted = Boolean(data?.isHighlighted);
  const isDimmed = Boolean(data?.isDimmed);
  const isTraversal = Boolean(data?.isTraversalActive);

  const strokeColor = isAi
    ? '#a78bfa'
    : isExternalDep
      ? '#fb7185'
      : isTraversal || isHighlighted
        ? '#22d3ee'
        : '#38bdf8';

  const opacity = isDimmed ? 0.14 : isHighlighted || isTraversal ? 1 : 0.72;

  return (
    <g style={{ opacity, transition: 'opacity 180ms ease' }}>
      {(isHighlighted || isTraversal) && (
        <path
          d={edgePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={5}
          strokeOpacity={0.22}
          strokeDasharray={isAi ? '6 5' : undefined}
        />
      )}
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        className={isAi || isTraversal ? 'impact-edge-flow' : undefined}
        style={{
          stroke: strokeColor,
          strokeWidth: isHighlighted || isTraversal ? 2.4 : 1.6,
          strokeDasharray: isAi ? '6 5' : isTraversal ? '8 4' : isExternalDep ? '3 3' : undefined,
        }}
      />
      {edge && (isHighlighted || isTraversal) && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none',
            }}
            className="rounded border border-slate-700/80 bg-[#050811]/95 px-1.5 py-0.5 font-mono text-[10px] text-slate-200 shadow"
          >
            {edge.directionLabel}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
});

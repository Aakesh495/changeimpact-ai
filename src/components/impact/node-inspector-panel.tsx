'use client';

import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Crosshair,
  FileCode2,
  Flame,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { EnrichedGraphNode } from './graph-model';

function severityTone(severity: EnrichedGraphNode['maxSeverity']): 'danger' | 'warning' | 'info' | 'neutral' {
  if (severity === 'critical' || severity === 'high') return 'danger';
  if (severity === 'medium') return 'warning';
  if (severity === 'low' || severity === 'info') return 'info';
  return 'neutral';
}

export function NodeInspectorPanel({
  node,
  nodeById,
  isFocusActive,
  onToggleFocus,
  onSelectNode,
  onClose,
}: {
  node: EnrichedGraphNode;
  nodeById: Map<string, EnrichedGraphNode>;
  isFocusActive: boolean;
  onToggleFocus: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onClose: () => void;
}) {
  return (
    <aside
      aria-label={`Node inspector for ${node.label}`}
      className="flex h-full flex-col justify-between rounded-xl border border-slate-800 bg-[#070d1b]/95 p-4 text-xs shadow-xl"
    >
      <div className="space-y-4 overflow-y-auto pr-1">
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={node.visualState === 'security_risk' ? 'danger' : node.visualState === 'ai_inferred' ? 'info' : 'success'}>
                {node.impactType.replace('_', ' ')}
              </Badge>
              {node.depth !== null && <Badge tone="neutral">Depth D{node.depth}</Badge>}
              {node.isCriticalHotspot && (
                <Badge tone="warning">
                  <Flame className="mr-1 h-3 w-3" aria-hidden="true" />
                  Hotspot
                </Badge>
              )}
            </div>
            <h3 className="truncate font-mono text-sm font-bold text-slate-50" title={node.label}>
              {node.label}
            </h3>
            <p className="flex items-center gap-1.5 truncate font-mono text-[11px] text-cyan-200" title={node.filePath}>
              <FileCode2 className="h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
              {node.filePath}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close node inspector"
            className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 hover:border-slate-700 hover:text-slate-100"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Focus Action */}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={isFocusActive ? 'primary' : 'secondary'}
            onClick={() => onToggleFocus(node.id)}
            className="w-full justify-center"
          >
            <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
            {isFocusActive ? 'Exit Path Focus Mode' : 'Focus Dependency Path'}
          </Button>
        </div>

        {/* Metadata Grid */}
        <dl className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
          <div>
            <dt className="text-[10px] uppercase tracking-wider text-slate-400">Language</dt>
            <dd className="mt-0.5 font-mono font-semibold text-slate-100">{node.language}</dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider text-slate-400">Change Status</dt>
            <dd className="mt-0.5 font-mono font-semibold text-slate-100">
              {node.changeStatus}
              {node.addedLines > 0 || node.removedLines > 0
                ? ` (+${node.addedLines}/-${node.removedLines})`
                : ''}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider text-slate-400">Severity</dt>
            <dd className="mt-0.5">
              <Badge tone={severityTone(node.maxSeverity)}>
                {node.maxSeverity === 'none' ? 'none' : node.maxSeverity.toUpperCase()}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider text-slate-400">Confidence</dt>
            <dd className="mt-0.5 font-mono font-semibold text-cyan-200">
              {Math.round(node.confidence * 100)}%
            </dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider text-slate-400">Analysis Source</dt>
            <dd className="mt-0.5 font-mono text-slate-200">{node.source}</dd>
          </div>
          <div>
            <dt className="text-[10px] uppercase tracking-wider text-slate-400">Verification</dt>
            <dd className="mt-0.5">
              <Badge tone={node.verificationStatus === 'verified' ? 'success' : node.verificationStatus === 'rejected' ? 'danger' : 'warning'}>
                {node.verificationStatus}
              </Badge>
            </dd>
          </div>
        </dl>

        {/* Changed functions / imports when file has diff */}
        {node.changedFunctions.length > 0 && (
          <div className="space-y-1.5">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Changed Symbols in File
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {node.changedFunctions.map((fn) => (
                <span
                  key={fn}
                  className="rounded border border-cyan-500/30 bg-cyan-950/50 px-2 py-0.5 font-mono text-[11px] text-cyan-200"
                >
                  {fn}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Incoming & Outgoing Relationships */}
        <div className="space-y-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Relationships ({node.incomingEdges.length} incoming · {node.outgoingEdges.length} outgoing)
          </h4>

          {node.incomingEdges.length === 0 && node.outgoingEdges.length === 0 ? (
            <p className="rounded-lg border border-slate-800/70 bg-slate-950/60 p-2.5 text-slate-400">
              No graph edges linked directly to this node.
            </p>
          ) : (
            <div className="space-y-1.5">
              {node.incomingEdges.map((edge) => {
                const peer = nodeById.get(edge.sourceId);
                return (
                  <button
                    key={edge.id}
                    type="button"
                    onClick={() => peer && onSelectNode(peer.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-left hover:border-cyan-400/50"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ArrowDownLeft className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span className="truncate font-mono text-slate-100">
                        {peer?.label ?? edge.sourceId}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-400">
                      {edge.directionLabel}
                    </span>
                  </button>
                );
              })}

              {node.outgoingEdges.map((edge) => {
                const peer = nodeById.get(edge.targetId);
                return (
                  <button
                    key={edge.id}
                    type="button"
                    onClick={() => peer && onSelectNode(peer.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-left hover:border-cyan-400/50"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
                      <span className="truncate font-mono text-slate-100">
                        {peer?.label ?? edge.targetId}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-400">
                      {edge.directionLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Evidence & Line References */}
        <div className="space-y-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Evidence &amp; Line References ({node.evidenceItems.length})
          </h4>
          {node.evidenceItems.length === 0 ? (
            <p className="rounded-lg border border-slate-800/70 bg-slate-950/60 p-2.5 text-slate-400">
              Included via verified structural call/import traversal.
            </p>
          ) : (
            <ul className="space-y-2">
              {node.evidenceItems.map((ev) => (
                <li
                  key={ev.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1 font-semibold text-slate-100">
                      {ev.kind === 'security' || ev.kind === 'dependency' ? (
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
                      ) : ev.kind === 'ai_hypothesis' ? (
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-300" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
                      )}
                      {ev.title}
                    </span>
                    {ev.line !== undefined && (
                      <span className="shrink-0 font-mono text-[10px] text-cyan-300">
                        L{ev.line}
                      </span>
                    )}
                  </div>
                  <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-words font-mono text-[10px] text-slate-300">
                    {ev.detail}
                  </pre>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}

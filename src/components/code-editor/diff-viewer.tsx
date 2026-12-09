'use client';

import { useState } from 'react';
import { FileCode2, GitCommit } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import type { DiffFileSummary } from '@/types/analysis';

function statusTone(status: DiffFileSummary['status']): 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'added') return 'success';
  if (status === 'removed') return 'danger';
  if (status === 'renamed') return 'info';
  return 'warning';
}

export function DiffViewerPanel({ files }: { files: DiffFileSummary[] }) {
  const [selectedPath, setSelectedPath] = useState<string>(files[0]?.path ?? '');
  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];

  if (files.length === 0) {
    return (
      <Card>
        <p className="text-sm text-slate-300">No file modifications were detected between baseline and modified snapshots.</p>
      </Card>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* File Explorer */}
      <aside aria-label="Changed files explorer" className="lg:col-span-4">
        <Card className="p-3">
          <h3 className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Changed Files ({files.length})
          </h3>
          <ul className="space-y-1">
            {files.map((file) => {
              const active = file.path === activeFile?.path;
              return (
                <li key={file.path}>
                  <button
                    type="button"
                    onClick={() => setSelectedPath(file.path)}
                    aria-current={active ? 'true' : undefined}
                    className={
                      active
                        ? 'flex w-full items-center justify-between gap-2 rounded-lg border border-cyan-400/40 bg-cyan-950/50 px-3 py-2 text-left text-xs text-cyan-100'
                        : 'flex w-full items-center justify-between gap-2 rounded-lg border border-transparent px-3 py-2 text-left text-xs text-slate-300 hover:bg-slate-800/70'
                    }
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <FileCode2 className="h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
                      <span className="truncate font-mono">{file.path}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-slate-300">
                      +{file.addedLines} / -{file.removedLines}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      </aside>

      {/* Active File Diff & Symbol Panel */}
      {activeFile && (
        <div className="space-y-4 lg:col-span-8">
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="min-w-0">
                <h3 className="truncate font-mono text-sm font-semibold text-slate-100">
                  {activeFile.path}
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  Language: <span className="text-slate-200">{activeFile.languageId}</span> · Tier:{' '}
                  <span className="text-cyan-300">{activeFile.capabilityTier}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={statusTone(activeFile.status)}>{activeFile.status}</Badge>
                <Badge tone="success">+{activeFile.addedLines} added</Badge>
                <Badge tone="danger">-{activeFile.removedLines} removed</Badge>
              </div>
            </div>

            {/* Changed Symbols */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Changed Functions
                </p>
                <p className="mt-1 font-mono text-xs text-slate-100">
                  {activeFile.changedFunctions.length > 0
                    ? activeFile.changedFunctions.join(', ')
                    : 'None detected'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Changed Classes
                </p>
                <p className="mt-1 font-mono text-xs text-slate-100">
                  {activeFile.changedClasses.length > 0
                    ? activeFile.changedClasses.join(', ')
                    : 'None detected'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Modified Imports
                </p>
                <p className="mt-1 font-mono text-xs text-slate-100">
                  {activeFile.modifiedImports.length > 0
                    ? activeFile.modifiedImports.join(', ')
                    : 'None detected'}
                </p>
              </div>
            </div>

            {/* Diff Hunks */}
            <div className="space-y-3">
              {activeFile.hunks.length === 0 ? (
                <p className="text-xs text-slate-400">No line hunks available for this file.</p>
              ) : (
                activeFile.hunks.map((hunk, idx) => (
                  <div
                    key={idx}
                    className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950"
                  >
                    <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-1.5 font-mono text-[11px] text-slate-300">
                      <GitCommit className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                      @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
                    </div>
                    <pre className="p-3 font-mono text-xs leading-5">
                      {hunk.lines.map((line, lIdx) => {
                        const isAdd = line.startsWith('+');
                        const isRemove = line.startsWith('-');
                        return (
                          <div
                            key={lIdx}
                            className={
                              isAdd
                                ? 'bg-emerald-950/45 px-2 text-emerald-200'
                                : isRemove
                                  ? 'bg-rose-950/45 px-2 text-rose-200'
                                  : 'px-2 text-slate-300'
                            }
                          >
                            {line || ' '}
                          </div>
                        );
                      })}
                    </pre>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

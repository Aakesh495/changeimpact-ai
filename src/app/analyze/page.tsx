'use client';

import { useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { Loader2, Sparkles } from 'lucide-react';
import { DiffViewerPanel } from '@/components/code-editor/diff-viewer';
import { ImpactGraphPanel } from '@/components/impact/impact-graph';
import { useAnalysisSession } from '@/components/providers/analysis-provider';
import { EngineeringReportPanel } from '@/components/reports/engineering-report';
import { SecurityAndDependenciesPanel } from '@/components/security/security-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import type { EngineeringImpactReport } from '@/types/analysis';

type WorkspaceTab = 'report' | 'diff' | 'impact' | 'security';

const TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'report', label: 'Engineering Report & AI' },
  { id: 'diff', label: 'Files & Diff Viewer' },
  { id: 'impact', label: 'Impact Graph' },
  { id: 'security', label: 'Security & OSV CVEs' },
];

export default function AnalyzePage() {
  const { currentReport, setActiveReport } = useAnalysisSession();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('report');
  const [loadingDemo, setLoadingDemo] = useState(false);

  async function runQuickDemo() {
    setLoadingDemo(true);
    try {
      const res = await fetch('/api/analyze/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioId: 'polyglot-auth-billing-change' }),
      });
      const json = (await res.json()) as { ok: boolean; data?: EngineeringImpactReport };
      if (res.ok && json.ok && json.data) {
        setActiveReport(json.data);
      }
    } finally {
      setLoadingDemo(false);
    }
  }

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActiveTab(TABS[(idx + 1) % TABS.length]!.id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveTab(TABS[(idx - 1 + TABS.length) % TABS.length]!.id);
    }
  }

  if (!currentReport) {
    return (
      <div className="space-y-6">
        <header className="space-y-2">
          <Badge tone="info">Analysis Workspace</Badge>
          <h1 className="text-2xl font-bold text-slate-50 sm:text-3xl">Analysis Workspace</h1>
          <p className="max-w-2xl text-sm text-slate-300">
            No report is currently loaded in session memory. Launch an analysis from the Dashboard
            or run the controlled polyglot demonstration scenario directly.
          </p>
        </header>

        <Card className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <CardTitle>Start an Analysis</CardTitle>
            <CardDescription>
              All reports remain strictly in ephemeral memory and are never saved to localStorage.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button onClick={runQuickDemo} disabled={loadingDemo}>
              {loadingDemo ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Running Demo...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  Run Controlled Demo
                </>
              )}
            </Button>
            <Link
              href="/dashboard"
              className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-100 hover:border-cyan-400/60"
            >
              Open Dashboard
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <header className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="info">{currentReport.sourceType}</Badge>
            <Badge
              tone={
                currentReport.executiveSummary.overallRiskLevel === 'critical' ||
                currentReport.executiveSummary.overallRiskLevel === 'high'
                  ? 'danger'
                  : 'warning'
              }
            >
              Risk {currentReport.executiveSummary.riskScore}/100 (
              {currentReport.executiveSummary.overallRiskLevel.toUpperCase()})
            </Badge>
            {currentReport.meta?.githubRateLimit && (
              <Badge tone="neutral">
                GitHub Quota:{' '}
                {currentReport.meta.githubRateLimit.remaining ?? '—'}
                {currentReport.meta.githubRateLimit.limit !== undefined
                  ? `/${currentReport.meta.githubRateLimit.limit}`
                  : ''}
                {currentReport.meta.githubRateLimit.resetAt
                  ? ` · Resets ${new Date(currentReport.meta.githubRateLimit.resetAt).toLocaleTimeString()}`
                  : ''}
                {currentReport.meta.githubRateLimit.cached ? ' · Cached' : ''}
              </Badge>
            )}
          </div>
          <Link
            href="/dashboard"
            className="text-xs font-medium text-cyan-300 hover:underline"
          >
            + Run Another Analysis
          </Link>
        </div>
        <h1 className="text-2xl font-bold text-slate-50 sm:text-3xl">
          {currentReport.projectName}
        </h1>
        <div className="flex flex-wrap gap-2">
          {currentReport.languages.detected.map((l) => (
            <Badge key={l.languageId} tone="neutral">
              {l.languageId} ({l.fileCount}) · {l.tier} · {Math.round(l.confidence * 100)}%
            </Badge>
          ))}
        </div>
      </header>

      {/* Workspace Tabs */}
      <div
        role="tablist"
        aria-label="Analysis workspace views"
        className="flex flex-wrap gap-2 border-b border-slate-800 pb-3"
      >
        {TABS.map((tab, idx) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={
                selected
                  ? 'rounded-lg border border-cyan-400/50 bg-cyan-950/60 px-4 py-2 text-sm font-semibold text-cyan-200'
                  : 'rounded-lg border border-slate-800 bg-slate-900/70 px-4 py-2 text-sm font-medium text-slate-300 hover:border-slate-700 hover:text-slate-100'
              }
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div role="tabpanel">
        {activeTab === 'report' && <EngineeringReportPanel report={currentReport} />}
        {activeTab === 'diff' && <DiffViewerPanel files={currentReport.diff.files} />}
        {activeTab === 'impact' && (
          <ImpactGraphPanel
            nodes={currentReport.impact.nodes}
            edges={currentReport.impact.edges}
            affectedModulesCount={currentReport.impact.affectedModulesCount}
            diffFiles={currentReport.diff.files}
            securityFindings={currentReport.security.findings}
            vulnerabilities={currentReport.dependencies.vulnerabilities}
            aiReasoning={currentReport.aiReasoning}
            languagesDetected={currentReport.languages.detected}
            dependenciesStatus={currentReport.dependencies.status}
            manifestsScanned={currentReport.dependencies.manifestsScanned}
          />
        )}
        {activeTab === 'security' && (
          <SecurityAndDependenciesPanel
            secretsRedactedCount={currentReport.security.secretsRedactedCount}
            findings={currentReport.security.findings}
            dependencyStatus={currentReport.dependencies.status}
            dependencyVersionBasis={currentReport.dependencies.versionBasis}
            dependencyWarning={currentReport.dependencies.warning}
            manifestsScanned={currentReport.dependencies.manifestsScanned}
            vulnerabilities={currentReport.dependencies.vulnerabilities}
          />
        )}
      </div>
    </div>
  );
}

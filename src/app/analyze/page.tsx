'use client';

import { useState } from 'react';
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
import { ErrorAlert } from '@/components/ui/error-alert';
import { TabList, type TabOption } from '@/components/ui/tabs';
import { fetchApiEnvelope } from '@/lib/utils/client-api';
import type { EngineeringImpactReport } from '@/types/analysis';

type WorkspaceTab = 'report' | 'diff' | 'impact' | 'security';

const TABS: ReadonlyArray<TabOption<WorkspaceTab>> = [
  { id: 'report', label: 'Engineering Report & AI' },
  { id: 'diff', label: 'Files & Diff Viewer' },
  { id: 'impact', label: 'Impact Graph' },
  { id: 'security', label: 'Security & OSV CVEs' },
];

export default function AnalyzePage() {
  const { currentReport, setActiveReport } = useAnalysisSession();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('report');
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

  async function runQuickDemo() {
    setDemoError(null);
    setLoadingDemo(true);
    try {
      const result = await fetchApiEnvelope<EngineeringImpactReport>(
        '/api/analyze/demo',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenarioId: 'polyglot-auth-billing-change' }),
        },
        'Controlled demo analysis failed.',
      );
      if (!result.ok || !result.data) {
        setDemoError(result.errorMessage ?? 'Controlled demo analysis failed.');
        return;
      }
      setActiveReport(result.data);
    } catch {
      setDemoError('Network error while running controlled demo.');
    } finally {
      setLoadingDemo(false);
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

        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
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
          </div>

          {demoError && <ErrorAlert id="analyze-demo-error" message={demoError} />}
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
      <TabList
        idPrefix="analyze-workspace"
        ariaLabel="Analysis workspace views"
        tabs={TABS}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
      />

      <div
        id={`analyze-workspace-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`analyze-workspace-tab-${activeTab}`}
      >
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

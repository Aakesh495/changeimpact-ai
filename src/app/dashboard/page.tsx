'use client';

import { useState, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Activity, Shield, Trash2 } from 'lucide-react';
import { GitHubPrLauncher } from '@/components/github/github-pr-launcher';
import { useAnalysisSession } from '@/components/providers/analysis-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import {
  DemoScenarioLauncher,
  DualSnippetLauncher,
  UploadLauncher,
} from '@/components/upload/upload-launcher';
import type { EngineeringImpactReport } from '@/types/analysis';

type ModeTab = 'upload' | 'github' | 'demo' | 'snippet';

const TABS: Array<{ id: ModeTab; label: string }> = [
  { id: 'upload', label: 'Upload Files / Zip' },
  { id: 'github', label: 'GitHub Pull Request' },
  { id: 'demo', label: 'Controlled Demo' },
  { id: 'snippet', label: 'Dual-Snippet Mode' },
];

export default function DashboardPage() {
  const router = useRouter();
  const { recentReports, setActiveReport, selectRecentReport, clearSessionReports } =
    useAnalysisSession();
  const [activeTab, setActiveTab] = useState<ModeTab>('demo');

  function handleReportReady(report: EngineeringImpactReport) {
    setActiveReport(report);
    router.push('/analyze');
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

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <Badge tone="info">Unified Analysis Control Center</Badge>
        <h1 className="text-2xl font-bold text-slate-50 sm:text-3xl">Analysis Dashboard</h1>
        <p className="max-w-3xl text-sm text-slate-300">
          Launch a change impact and security analysis via file/archive upload, public GitHub Pull
          Request, controlled demo fixture, or dual-snippet comparison. All modes execute the same
          deterministic + Gemini pipeline.
        </p>
      </header>

      {/* Overview KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-xs font-medium text-slate-400">Session Reports (In-Memory)</p>
          <p className="mt-1 text-2xl font-bold text-slate-50">{recentReports.length}</p>
          <p className="mt-1 text-xs text-slate-300">Zero automatic localStorage writes</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-slate-400">Upload Request Cap</p>
          <p className="mt-1 text-2xl font-bold text-cyan-300">4 MB</p>
          <p className="mt-1 text-xs text-slate-300">Max 200 files · 512 KB/file</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-slate-400">GitHub PR File Cap</p>
          <p className="mt-1 text-2xl font-bold text-sky-300">15 Files</p>
          <p className="mt-1 text-xs text-slate-300">Read-only · SSRF protected</p>
        </Card>
        <Card>
          <p className="text-xs font-medium text-slate-400">Execution Policy</p>
          <p className="mt-1 flex items-center gap-1.5 text-lg font-bold text-emerald-300">
            <Shield className="h-4 w-4" aria-hidden="true" />
            Static Only
          </p>
          <p className="mt-1 text-xs text-slate-300">Secrets masked before Gemini</p>
        </Card>
      </div>

      {/* Mode Switcher */}
      <div className="space-y-4">
        <div
          role="tablist"
          aria-label="Analysis input method"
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
          {activeTab === 'upload' && <UploadLauncher onReportReady={handleReportReady} />}
          {activeTab === 'github' && <GitHubPrLauncher onReportReady={handleReportReady} />}
          {activeTab === 'demo' && <DemoScenarioLauncher onReportReady={handleReportReady} />}
          {activeTab === 'snippet' && <DualSnippetLauncher onReportReady={handleReportReady} />}
        </div>
      </div>

      {/* In-Memory Session Recent Reports */}
      <section aria-labelledby="recent-heading" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="recent-heading" className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Activity className="h-4 w-4 text-cyan-300" aria-hidden="true" />
            Current Session Analyses
          </h2>
          {recentReports.length > 0 && (
            <Button variant="ghost" size="sm" onClick={clearSessionReports}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear Session Memory
            </Button>
          )}
        </div>

        {recentReports.length === 0 ? (
          <Card>
            <CardTitle>No analyses in this session yet</CardTitle>
            <CardDescription>
              Run the Controlled Demo or upload code above. Reports stay strictly in memory for the
              active browser session.
            </CardDescription>
          </Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {recentReports.map((rep) => (
              <Card key={rep.reportId} className="flex items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-slate-100">
                      {rep.projectName}
                    </span>
                    <Badge
                      tone={
                        rep.executiveSummary.overallRiskLevel === 'critical' ||
                        rep.executiveSummary.overallRiskLevel === 'high'
                          ? 'danger'
                          : 'info'
                      }
                    >
                      Risk {rep.executiveSummary.riskScore}/100
                    </Badge>
                  </div>
                  <p className="truncate text-xs text-slate-300">{rep.executiveSummary.headline}</p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    selectRecentReport(rep.reportId);
                    router.push('/analyze');
                  }}
                >
                  Open
                </Button>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

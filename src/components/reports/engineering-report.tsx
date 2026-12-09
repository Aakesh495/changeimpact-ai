'use client';

import { Download, CheckCircle2, AlertCircle, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import type { EngineeringImpactReport } from '@/types/analysis';

function toMarkdownReport(report: EngineeringImpactReport): string {
  return [
    `# Engineering Impact Report — ${report.projectName}`,
    `- **Report ID:** ${report.reportId}`,
    `- **Source:** ${report.sourceType}`,
    `- **Generated:** ${report.generatedAt}`,
    `- **Risk:** ${report.executiveSummary.overallRiskLevel.toUpperCase()} (${report.executiveSummary.riskScore}/100)`,
    `- **AI Status:** ${report.executiveSummary.aiStatus}`,
    '',
    '## Executive Summary',
    report.executiveSummary.summaryText,
    '',
    '## Changed Files',
    ...report.diff.files.map(
      (f) => `- \`${f.path}\` (${f.status}, ${f.languageId}, ${f.capabilityTier}) +${f.addedLines}/-${f.removedLines}`,
    ),
    '',
    '## Security Findings',
    ...(report.security.findings.length > 0
      ? report.security.findings.map((s) => `- [${s.severity}] ${s.title} (${s.filePath}:${s.line ?? 0})`)
      : ['- None']),
    '',
    '## Recommended Regression Tests (Not Executed)',
    ...(report.aiReasoning.regressionTests.length > 0
      ? report.aiReasoning.regressionTests.map(
          (t) => `- [${t.priority}] ${t.title} → \`${t.targetFile}\` (${t.verificationStatus})`,
        )
      : ['- None generated']),
    '',
    '## Confidence & Limitations',
    `- Overall Confidence: ${report.confidenceAndLimitations.overallConfidence}`,
    `- Unverified AI Findings Rejected: ${report.confidenceAndLimitations.unverifiedFindingsRejected}`,
    ...report.confidenceAndLimitations.limitations.map((n) => `- ${n}`),
    '',
    '## Informational Notes',
    ...report.confidenceAndLimitations.informationalNotes.map((n) => `- ${n}`),
  ].join('\n');
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function EngineeringReportPanel({ report }: { report: EngineeringImpactReport }) {
  return (
    <div className="space-y-6">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <CardTitle>Executive Engineering Summary</CardTitle>
            <CardDescription>{report.executiveSummary.headline}</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                downloadText(
                  `${report.projectName}-impact-report.md`,
                  toMarkdownReport(report),
                  'text/markdown',
                )
              }
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export Markdown
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                downloadText(
                  `${report.projectName}-impact-report.json`,
                  JSON.stringify(report, null, 2),
                  'application/json',
                )
              }
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export JSON
            </Button>
          </div>
        </div>

        <p className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-sm leading-relaxed text-slate-200">
          {report.executiveSummary.summaryText}
        </p>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Recommended Next Actions
            </h3>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-200">
              {report.recommendedActions.map((act, i) => (
                <li key={i} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
                  <span>{act}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Confidence &amp; Limitations ({report.confidenceAndLimitations.overallConfidence})
            </h3>
            <p className="mt-1 text-xs text-slate-300">
              Unverified AI claims rejected by Evidence Validator:{' '}
              <strong className="text-slate-100">
                {report.confidenceAndLimitations.unverifiedFindingsRejected}
              </strong>
            </p>
            {report.executiveSummary.scoreCaveats.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs text-amber-200">
                {report.executiveSummary.scoreCaveats.map((caveat, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                    <span>{caveat}</span>
                  </li>
                ))}
              </ul>
            )}
            <ul className="mt-2 space-y-1 text-xs text-slate-300">
              {report.confidenceAndLimitations.limitations.length > 0 ? (
                report.confidenceAndLimitations.limitations.slice(0, 6).map((note, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
                    <span>{note}</span>
                  </li>
                ))
              ) : (
                <li>No analysis limitations recorded.</li>
              )}
            </ul>
            {report.confidenceAndLimitations.informationalNotes.length > 0 && (
              <ul className="mt-2 space-y-1 border-t border-slate-800 pt-2 text-[11px] text-slate-400">
                {report.confidenceAndLimitations.informationalNotes.map((info, i) => (
                  <li key={i}>{info}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Card>

      {/* AI Reasoning & Recommended Regression Tests */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-300" aria-hidden="true" />
            AI Reasoning &amp; Regression Test Recommendations
          </CardTitle>
          <Badge tone={report.aiReasoning.status === 'completed' ? 'info' : 'warning'}>
            AI: {report.aiReasoning.status}
          </Badge>
        </div>

        {report.aiReasoning.status !== 'completed' ? (
          <p className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-sm text-amber-100">
            {report.aiReasoning.reason ??
              'Gemini reasoning was unavailable or disabled; deterministic static analysis and grounded regression test recommendations completed.'}
          </p>
        ) : (
          report.aiReasoning.impactExplanations.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                AI Impact Hypotheses (Evidence-Checked)
              </h3>
              <ul className="mt-2 space-y-2">
                {report.aiReasoning.impactExplanations.map((h, i) => (
                  <li key={i} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{h.title}</span>
                      <Badge tone="info">ai_inferred · {h.confidence}</Badge>
                    </div>
                    <p className="mt-1 font-mono text-cyan-200">
                      {h.affectedFile}
                      {h.affectedSymbol ? ` → ${h.affectedSymbol}` : ''}
                    </p>
                    <p className="mt-1 text-slate-300">{h.rationale}</p>
                  </li>
                ))}
              </ul>
            </div>
          )
        )}

        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Recommended Regression Tests (Suggested Only — Not Executed)
          </h3>
          {report.aiReasoning.regressionTests.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">
              No specific regression test targets identified for this diff.
            </p>
          ) : (
            <ul className="mt-2 space-y-2">
              {report.aiReasoning.regressionTests.map((t) => (
                <li key={t.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">{t.title}</span>
                    <div className="flex gap-1.5">
                      <Badge tone={t.priority === 'high' ? 'danger' : 'warning'}>
                        {t.priority} priority
                      </Badge>
                      <Badge tone="warning">Recommended · Not Executed</Badge>
                      <Badge tone={t.verificationStatus === 'verified' ? 'success' : 'neutral'}>
                        {t.verificationStatus}
                      </Badge>
                    </div>
                  </div>
                  <p className="mt-1 font-mono text-cyan-200">
                    Target: {t.targetFile}
                    {t.targetSymbol ? ` (${t.targetSymbol})` : ''}
                  </p>
                  <p className="mt-1 text-slate-300">{t.rationale}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}

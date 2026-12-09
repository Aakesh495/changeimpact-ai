import { AlertTriangle, PackageCheck, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import type { DependencyVulnerability, SecurityFinding } from '@/types/analysis';

function severityTone(severity: string): 'danger' | 'warning' | 'info' | 'neutral' {
  if (severity === 'critical' || severity === 'high') return 'danger';
  if (severity === 'medium') return 'warning';
  if (severity === 'low') return 'info';
  return 'neutral';
}

export function SecurityAndDependenciesPanel({
  secretsRedactedCount,
  findings,
  dependencyStatus,
  dependencyVersionBasis,
  dependencyWarning,
  manifestsScanned,
  vulnerabilities,
}: {
  secretsRedactedCount: number;
  findings: SecurityFinding[];
  dependencyStatus?: string;
  dependencyVersionBasis?: string;
  dependencyWarning?: string;
  manifestsScanned: string[];
  vulnerabilities: DependencyVulnerability[];
}) {
  return (
    <div className="space-y-6">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-300" aria-hidden="true" />
              Static Security &amp; Secret Findings ({findings.length})
            </CardTitle>
            <CardDescription>
              {secretsRedactedCount} secret(s) automatically redacted prior to any Gemini reasoning.
            </CardDescription>
          </div>
          <Badge tone={secretsRedactedCount > 0 ? 'danger' : 'success'}>
            {secretsRedactedCount} Redacted
          </Badge>
        </div>

        {findings.length === 0 ? (
          <p className="text-sm text-slate-300">No static security or secret findings flagged.</p>
        ) : (
          <ul className="space-y-3">
            {findings.map((finding) => (
              <li
                key={finding.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <AlertTriangle className="h-4 w-4 text-amber-300" aria-hidden="true" />
                    {finding.title}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={severityTone(finding.severity)}>{finding.severity.toUpperCase()}</Badge>
                    <Badge tone="neutral">{finding.source}</Badge>
                    <Badge tone="success">{finding.verificationStatus}</Badge>
                  </div>
                </div>
                <p className="font-mono text-xs text-cyan-200">
                  {finding.filePath}
                  {finding.line ? `:${finding.line}` : ''} · Confidence {Math.round(finding.confidence * 100)}%
                </p>
                <pre className="overflow-x-auto rounded bg-slate-900 px-3 py-2 font-mono text-xs text-slate-200">
                  {finding.evidence}
                </pre>
                <p className="text-xs text-slate-300">
                  <strong className="text-slate-100">Remediation:</strong> {finding.remediation}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <PackageCheck className="h-4 w-4 text-sky-300" aria-hidden="true" />
              OSV.dev Dependency Vulnerabilities ({vulnerabilities.length})
              {dependencyStatus && (
                <Badge tone={dependencyStatus === 'complete' ? 'success' : 'warning'}>
                  {dependencyStatus}
                </Badge>
              )}
            </CardTitle>
            <CardDescription>
              Manifests scanned:{' '}
              {manifestsScanned.length > 0 ? manifestsScanned.join(', ') : 'None found in snapshot'}
              {dependencyVersionBasis ? ` · ${dependencyVersionBasis}` : ''}
            </CardDescription>
          </div>
        </div>

        {dependencyWarning && (
          <p className="rounded border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
            {dependencyWarning}
          </p>
        )}

        {vulnerabilities.length === 0 ? (
          <p className="text-sm text-slate-300">
            {dependencyStatus && dependencyStatus !== 'complete'
              ? 'Dependency vulnerability check could not be completed (OSV.dev unavailable or partial).'
              : 'No known OSV.dev vulnerabilities matched the scanned dependency pins.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">OSV.dev dependency vulnerabilities table</caption>
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th scope="col" className="py-2 pr-4 font-semibold">Package</th>
                  <th scope="col" className="py-2 pr-4 font-semibold">Ecosystem</th>
                  <th scope="col" className="py-2 pr-4 font-semibold">Version</th>
                  <th scope="col" className="py-2 pr-4 font-semibold">OSV ID</th>
                  <th scope="col" className="py-2 pr-4 font-semibold">Severity</th>
                  <th scope="col" className="py-2 font-semibold">Fixed In</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {vulnerabilities.map((v, idx) => (
                  <tr key={`${v.osvId}-${idx}`} className="text-slate-200">
                    <td className="py-2 pr-4 font-mono font-semibold">{v.packageName}</td>
                    <td className="py-2 pr-4">{v.ecosystem}</td>
                    <td className="py-2 pr-4 font-mono">{v.version}</td>
                    <td className="py-2 pr-4 font-mono text-cyan-200">{v.osvId}</td>
                    <td className="py-2 pr-4">
                      <Badge tone={severityTone(v.severity)}>{v.severity.toUpperCase()}</Badge>
                    </td>
                    <td className="py-2 font-mono">
                      {v.fixedVersions.length > 0 ? v.fixedVersions.join(', ') : 'See advisory'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

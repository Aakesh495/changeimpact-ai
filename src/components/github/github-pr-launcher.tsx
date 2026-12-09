'use client';

import { useState, type FormEvent } from 'react';
import { AlertCircle, GitPullRequest, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import type { EngineeringImpactReport } from '@/types/analysis';

interface ApiEnvelope {
  ok: boolean;
  data?: EngineeringImpactReport;
  error?: { code: string; message: string };
}

export function GitHubPrLauncher({
  onReportReady,
}: {
  onReportReady: (report: EngineeringImpactReport) => void;
}) {
  const [prUrl, setPrUrl] = useState('');
  const [includeAi, setIncludeAi] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = prUrl.trim();
    if (!trimmed) {
      setError('Enter a public GitHub Pull Request URL (https://github.com/owner/repo/pull/123).');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/analyze/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prUrl: trimmed, includeAiExplanation: includeAi }),
      });
      const json = (await res.json()) as ApiEnvelope;
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error?.message ?? 'Failed to analyze GitHub Pull Request.');
        return;
      }
      onReportReady(json.data);
    } catch {
      setError('Network error while fetching GitHub Pull Request.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <CardTitle className="flex items-center gap-2">
        <GitPullRequest className="h-4 w-4 text-sky-300" aria-hidden="true" />
        Public GitHub Pull Request Analysis
      </CardTitle>
      <CardDescription>
        Read-only GitHub REST API integration with strict SSRF allowlisting (<code>https://github.com</code>{' '}
        only, redirects disabled, capped at 15 changed files / 2+2N requests).
      </CardDescription>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <label htmlFor="github-pr-url" className="block text-xs font-medium text-slate-200">
            Public GitHub PR URL
          </label>
          <input
            id="github-pr-url"
            type="url"
            placeholder="https://github.com/owner/repo/pull/123"
            value={prUrl}
            onChange={(e) => setPrUrl(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
          />
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={includeAi}
            onChange={(e) => setIncludeAi(e.target.checked)}
            className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-cyan-400"
          />
          Include Google Gemini explanation &amp; regression test suggestions
        </label>

        {error && (
          <div
            role="alert"
            aria-live="polite"
            className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <Button type="submit" disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Fetching &amp; Analyzing PR...
            </>
          ) : (
            'Analyze GitHub PR'
          )}
        </Button>
      </form>
    </Card>
  );
}

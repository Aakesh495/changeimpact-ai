'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Clock, GitPullRequest, Loader2, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import type { EngineeringImpactReport, GitHubRateLimit } from '@/types/analysis';

interface ApiEnvelope {
  ok: boolean;
  data?: EngineeringImpactReport;
  error?: { code: string; message: string };
  meta?: { githubRateLimit?: GitHubRateLimit };
}

interface HealthEnvelope {
  ok: boolean;
  data?: {
    capabilities?: { githubTokenConfigured?: boolean };
    githubRateLimit?: GitHubRateLimit;
  };
}

interface ErrorState {
  code?: string;
  title: string;
  message: string;
}

function getErrorTitle(code?: string): string {
  switch (code) {
    case 'GITHUB_AUTH_ERROR':
      return 'GitHub Token Invalid or Expired';
    case 'GITHUB_FORBIDDEN':
      return 'Insufficient GitHub Permissions';
    case 'GITHUB_RATE_LIMITED':
      return 'GitHub Primary Rate Limit Exhausted';
    case 'GITHUB_SECONDARY_RATE_LIMITED':
      return 'GitHub Secondary Rate Limit Triggered';
    case 'GITHUB_NOT_FOUND':
      return 'Pull Request or Repository Not Found';
    case 'SSRF_BLOCKED':
    case 'INVALID_GITHUB_URL':
      return 'Invalid or Blocked GitHub URL';
    default:
      return 'GitHub PR Analysis Failed';
  }
}

function formatResetTimestamp(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  });
}

export function GitHubPrLauncher({
  onReportReady,
}: {
  onReportReady: (report: EngineeringImpactReport) => void;
}) {
  const [prUrl, setPrUrl] = useState('');
  const [includeAi, setIncludeAi] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ErrorState | null>(null);
  const [tokenConfigured, setTokenConfigured] = useState<boolean | null>(null);
  const [rateLimit, setRateLimit] = useState<GitHubRateLimit | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (typeof fetch !== 'function') return;

    fetch('/api/health')
      .then((res) => (res.ok ? (res.json() as Promise<HealthEnvelope>) : null))
      .then((json) => {
        if (cancelled || !json?.ok || !json.data) return;
        if (typeof json.data.capabilities?.githubTokenConfigured === 'boolean') {
          setTokenConfigured(json.data.capabilities.githubTokenConfigured);
        }
        if (json.data.githubRateLimit) {
          setRateLimit(json.data.githubRateLimit);
        }
      })
      .catch(() => {
        // Ignore silent background status fetch failures (e.g. offline/unit renders)
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = prUrl.trim();
    if (!trimmed) {
      setError({
        code: 'INVALID_GITHUB_URL',
        title: 'Invalid GitHub URL',
        message: 'Enter a public GitHub Pull Request URL (https://github.com/owner/repo/pull/123).',
      });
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
      if (json.meta?.githubRateLimit) {
        setRateLimit(json.meta.githubRateLimit);
      }
      if (!res.ok || !json.ok || !json.data) {
        setError({
          code: json.error?.code,
          title: getErrorTitle(json.error?.code),
          message: json.error?.message ?? 'Failed to analyze GitHub Pull Request.',
        });
        return;
      }
      onReportReady(json.data);
    } catch {
      setError({
        title: 'Network Error',
        message: 'Network error while fetching GitHub Pull Request.',
      });
    } finally {
      setLoading(false);
    }
  }

  const formattedReset = formatResetTimestamp(rateLimit?.resetAt);
  const authMode = rateLimit
    ? rateLimit.authenticated
    : tokenConfigured;

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2">
            <GitPullRequest className="h-4 w-4 text-sky-300" aria-hidden="true" />
            Public GitHub Pull Request Analysis
          </CardTitle>
          <CardDescription>
            Read-only GitHub REST API integration with strict SSRF allowlisting (<code>https://github.com</code>{' '}
            only, redirects disabled, capped at 15 changed files, SHA-cached &amp; retry-protected).
          </CardDescription>
        </div>
        {authMode !== null && (
          <Badge tone={authMode ? 'success' : 'warning'}>
            <ShieldCheck className="mr-1 h-3 w-3" aria-hidden="true" />
            {authMode ? 'Server GITHUB_TOKEN (5,000 req/hr)' : 'Unauthenticated (60 req/hr)'}
          </Badge>
        )}
      </div>

      {rateLimit && (
        <div
          aria-label="GitHub API quota status"
          className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300"
        >
          <span>
            Remaining API Quota:{' '}
            <strong className="text-slate-100">
              {rateLimit.remaining !== undefined ? rateLimit.remaining : '—'}
              {rateLimit.limit !== undefined ? ` / ${rateLimit.limit}` : ''}
            </strong>
          </span>
          {formattedReset && (
            <span className="flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
              Resets at <strong className="text-slate-100">{formattedReset}</strong>
            </span>
          )}
          {rateLimit.retryAfterSeconds !== undefined && (
            <span>
              Retry-After: <strong className="text-amber-200">{rateLimit.retryAfterSeconds}s</strong>
            </span>
          )}
          {rateLimit.cached && <Badge tone="info">Cached PR Response</Badge>}
        </div>
      )}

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
            className="space-y-1 rounded-lg border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200"
          >
            <div className="flex items-center gap-2 font-semibold text-rose-100">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error.title}</span>
              {error.code && <Badge tone="danger">{error.code}</Badge>}
            </div>
            <p className="pl-6">{error.message}</p>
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

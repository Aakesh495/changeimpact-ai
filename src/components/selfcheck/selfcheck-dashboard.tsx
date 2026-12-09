'use client';

import { useCallback, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  HelpCircle,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  FlaskConical,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { ErrorAlert } from '@/components/ui/error-alert';
import { fetchApiEnvelope } from '@/lib/utils/client-api';
import type { SelfCheckResponseData, SelfCheckStatus } from '@/types/analysis';

function statusBadge(status: SelfCheckStatus) {
  switch (status) {
    case 'passed':
      return (
        <Badge tone="success">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Passed
        </Badge>
      );
    case 'failed':
      return (
        <Badge tone="danger">
          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Failed
        </Badge>
      );
    case 'needs_attention':
      return (
        <Badge tone="warning">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          Needs Attention
        </Badge>
      );
    case 'not_configured':
      return (
        <Badge tone="neutral">
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          Not Configured
        </Badge>
      );
    case 'not_tested':
      return (
        <Badge tone="info">
          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
          Not Tested
        </Badge>
      );
    default:
      return (
        <Badge tone="neutral">
          <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Not Checked
        </Badge>
      );
  }
}

type VerifyMode = 'status' | 'live' | 'e2e';

export function SelfCheckDashboard({
  initialData,
}: {
  initialData: SelfCheckResponseData;
}) {
  const [data, setData] = useState<SelfCheckResponseData>(initialData);
  const [activeMode, setActiveMode] = useState<VerifyMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async (mode: VerifyMode = 'status') => {
    setActiveMode(mode);
    setError(null);
    try {
      const endpoint =
        mode === 'live'
          ? '/api/selfcheck?verify=live'
          : mode === 'e2e'
            ? '/api/selfcheck?verify=e2e'
            : '/api/selfcheck';
      const result = await fetchApiEnvelope<SelfCheckResponseData>(
        endpoint,
        undefined,
        'Could not load SelfCheck verification data.',
      );
      if (!result.ok || !result.data) {
        setError(result.errorMessage ?? 'Could not load SelfCheck verification data.');
        return;
      }
      setData(result.data);
    } catch {
      setError('Failed to fetch /api/selfcheck.');
    } finally {
      setActiveMode(null);
    }
  }, []);

  const busy = activeMode !== null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge
            tone={
              data.overallReadiness === 'ready'
                ? 'success'
                : data.overallReadiness === 'incomplete'
                  ? 'danger'
                  : 'warning'
            }
          >
            Readiness: {data.overallReadiness}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            onClick={() => void loadStatus('live')}
            disabled={busy}
          >
            <ShieldCheck
              className={activeMode === 'live' ? 'h-3.5 w-3.5 animate-pulse' : 'h-3.5 w-3.5'}
              aria-hidden="true"
            />
            {activeMode === 'live' ? 'Verifying Connectivity...' : 'Verify Live Connectivity'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void loadStatus('e2e')}
            disabled={busy}
          >
            <FlaskConical
              className={activeMode === 'e2e' ? 'h-3.5 w-3.5 animate-pulse' : 'h-3.5 w-3.5'}
              aria-hidden="true"
            />
            {activeMode === 'e2e' ? 'Running E2E Check...' : 'Run E2E Check'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void loadStatus('status')}
            disabled={busy}
          >
            <RefreshCw
              className={activeMode === 'status' ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
              aria-hidden="true"
            />
            Refresh Status
          </Button>
        </div>
      </div>

      {error && <ErrorAlert message={error} />}

      <div className="grid gap-4 md:grid-cols-2">
        {data.criteria.map((group) => (
          <Card key={group.criterion} className="space-y-3">
            <CardTitle>{group.criterion}</CardTitle>
            <ul className="space-y-2">
              {group.checks.map((chk) => (
                <li
                  key={chk.id}
                  className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-100">{chk.label}</span>
                    {statusBadge(chk.status)}
                  </div>
                  <CardDescription className="text-xs">{chk.details}</CardDescription>
                  {chk.lastCheckedAt && (
                    <p className="font-mono text-[10px] text-slate-400">
                      Checked: {chk.lastCheckedAt}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

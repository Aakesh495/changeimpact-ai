'use client';

import { useCallback, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, HelpCircle, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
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
    default:
      return (
        <Badge tone="neutral">
          <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Not Checked
        </Badge>
      );
  }
}

export function SelfCheckDashboard({
  initialData,
}: {
  initialData: SelfCheckResponseData;
}) {
  const [data, setData] = useState<SelfCheckResponseData>(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/selfcheck');
      const json = (await res.json()) as { ok: boolean; data?: SelfCheckResponseData };
      if (!res.ok || !json.ok || !json.data) {
        setError('Could not load SelfCheck verification data.');
        return;
      }
      setData(json.data);
    } catch {
      setError('Failed to fetch /api/selfcheck.');
    } finally {
      setLoading(false);
    }
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge tone={data.overallReadiness === 'ready' ? 'success' : 'warning'}>
            Readiness: {data.overallReadiness}
          </Badge>
        </div>
        <Button size="sm" variant="secondary" onClick={loadStatus} disabled={loading}>
          <RefreshCw
            className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
            aria-hidden="true"
          />
          Refresh Status
        </Button>
      </div>

      {error && (
        <Card className="border-rose-500/40 bg-rose-950/40 text-sm text-rose-200">{error}</Card>
      )}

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
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

import { SelfCheckDashboard } from '@/components/selfcheck/selfcheck-dashboard';
import { Badge } from '@/components/ui/badge';
import { buildSelfCheckReport } from '@/engines/selfcheck';

export const dynamic = 'force-dynamic';

export default function SelfCheckPage() {
  const initialData = buildSelfCheckReport();

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Badge tone="info">Six-Criteria Audit View</Badge>
        <h1 className="text-2xl font-bold text-slate-50 sm:text-3xl">SelfCheck Verification</h1>
        <p className="max-w-3xl text-sm text-slate-300">
          Genuine evaluation status against the six hackathon criteria—combining a build-time
          verification manifest with live server-side environment readiness checks.
        </p>
      </header>

      <SelfCheckDashboard initialData={initialData} />
    </div>
  );
}

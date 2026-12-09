import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';

export default function SelfCheckPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Badge tone="info">Phase 1 Route Shell</Badge>
        <h1 className="text-2xl font-bold text-slate-50 sm:text-3xl">SelfCheck Verification</h1>
        <p className="max-w-2xl text-sm text-slate-300">
          Reports genuine verification statuses (Passed, Failed, Not Checked, Needs Attention) from
          a build-time verification manifest and live server-side environment readiness checks.
        </p>
      </header>

      <Card>
        <CardTitle>Honesty Guarantee</CardTitle>
        <CardDescription>
          Verification scores and test counts are never fabricated or executed dynamically at
          runtime on serverless; full build-time manifest integration lands in Phase 9/10.
        </CardDescription>
      </Card>
    </div>
  );
}

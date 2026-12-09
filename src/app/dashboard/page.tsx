import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';

export default function DashboardPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Badge tone="warning">Phase 1 Route Shell</Badge>
        <h1 className="text-2xl font-bold text-slate-50 sm:text-3xl">Analysis Dashboard</h1>
        <p className="max-w-2xl text-sm text-slate-300">
          Entry point for dual-version code uploads, public GitHub Pull Request analysis, controlled
          demo scenarios, and optional dual-snippet comparison (connected in Phases 8–9).
        </p>
      </header>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardTitle>Upload Code</CardTitle>
          <CardDescription>
            Baseline &amp; modified archives or files (4 MB max request body, zero server disk writes).
          </CardDescription>
        </Card>
        <Card>
          <CardTitle>GitHub Pull Request</CardTitle>
          <CardDescription>
            Read-only public PR inspection with SSRF allowlisting and bounded 15-file caps.
          </CardDescription>
        </Card>
        <Card>
          <CardTitle>Controlled Demo</CardTitle>
          <CardDescription>
            Live execution of a multi-file fixture through the unified pipeline (Phases 7–9).
          </CardDescription>
        </Card>
      </div>
    </div>
  );
}

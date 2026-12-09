import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';

export default function AnalyzePage() {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Badge tone="warning">Phase 1 Route Shell</Badge>
        <h1 className="text-2xl font-bold text-slate-50 sm:text-3xl">Analysis Workspace</h1>
        <p className="max-w-2xl text-sm text-slate-300">
          Interactive workspace for diff inspection, changed symbols, dependency &amp; impact graph,
          security/OSV findings, Gemini explanations, and engineering report export (Phases 5–9).
        </p>
      </header>

      <Card>
        <CardTitle>Ephemeral In-Memory Session</CardTitle>
        <CardDescription>
          Reports remain strictly in in-memory React state for privacy and are never automatically
          persisted to <code>localStorage</code>.
        </CardDescription>
      </Card>
    </div>
  );
}

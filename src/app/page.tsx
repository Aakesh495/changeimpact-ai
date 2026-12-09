import Link from 'next/link';
import { ArrowRight, GitPullRequest, ShieldAlert, Sparkles, Terminal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';

export default function HomePage() {
  return (
    <div className="space-y-12">
      <section aria-labelledby="hero-heading" className="space-y-6 pt-4">
        <Badge tone="info">Phase 1 Foundation · Modular Monolith</Badge>
        <div className="max-w-3xl space-y-4">
          <h1 id="hero-heading" className="text-3xl font-bold tracking-tight text-slate-50 sm:text-5xl">
            Any Language. Any Codebase.{' '}
            <span className="bg-gradient-to-r from-cyan-300 via-sky-400 to-violet-400 bg-clip-text text-transparent">
              Understand Every Change.
            </span>
          </h1>
          <p className="text-base leading-relaxed text-slate-300 sm:text-lg">
            Predict downstream blast radius, protect against exposed secrets and vulnerable
            dependencies, and prevent regressions with evidence-backed Gemini reasoning before code
            reaches production.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-cyan-300"
          >
            Analyze Your Code
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            href="/selfcheck"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/90 px-5 py-2.5 text-sm font-medium text-slate-100 transition-colors hover:border-cyan-400/60 hover:bg-slate-800"
          >
            Inspect SelfCheck Status
          </Link>
        </div>
      </section>

      <section aria-labelledby="pillars-heading" className="space-y-4">
        <h2 id="pillars-heading" className="text-xl font-semibold text-slate-100">
          Core Architecture Pillars
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <Terminal className="mb-3 h-5 w-5 text-cyan-300" aria-hidden="true" />
            <CardTitle>Transparent Capability Tiers</CardTitle>
            <CardDescription>
              Per-file runtime classification across Deep AST, Partial Structural, Lexical, and
              Unsupported modes.
            </CardDescription>
          </Card>
          <Card>
            <GitPullRequest className="mb-3 h-5 w-5 text-sky-300" aria-hidden="true" />
            <CardTitle>Unified Ingestion</CardTitle>
            <CardDescription>
              Uploads, public GitHub PRs, and controlled demos converge into one canonical{' '}
              <code>CodeSnapshotPair</code>.
            </CardDescription>
          </Card>
          <Card>
            <ShieldAlert className="mb-3 h-5 w-5 text-violet-300" aria-hidden="true" />
            <CardTitle>Security First</CardTitle>
            <CardDescription>
              Zero uploaded code execution, SSRF allowlists, secret masking prior to AI calls, and
              OSV.dev lookups.
            </CardDescription>
          </Card>
          <Card>
            <Sparkles className="mb-3 h-5 w-5 text-cyan-300" aria-hidden="true" />
            <CardTitle>Evidence-Validated AI</CardTitle>
            <CardDescription>
              Structured Gemini reasoning verified against real file paths, symbols, and Zod schemas.
            </CardDescription>
          </Card>
        </div>
      </section>
    </div>
  );
}

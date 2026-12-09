import Link from 'next/link';
import {
  ArrowRight,
  Cpu,
  FileSearch,
  GitPullRequest,
  Lock,
  Network,
  ShieldAlert,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { LANGUAGE_CAPABILITY_REGISTRY } from '@/engines/language-detection/registry';

const PIPELINE_STEPS = [
  { step: '01', title: 'Unified Ingest', detail: 'Files, Zip, PR, or Snippets' },
  { step: '02', title: 'Language & AST', detail: 'Per-file runtime capability tier' },
  { step: '03', title: 'Diff & Impact BFS', detail: 'Functions, callers, blast radius' },
  { step: '04', title: 'Security & OSV', detail: 'Secret mask + rules + CVEs' },
  { step: '05', title: 'Gemini & Verify', detail: 'Zod + Evidence Validator' },
] as const;

function tierTone(tier: string): 'info' | 'warning' | 'neutral' | 'danger' {
  if (tier === 'deep_ast') return 'info';
  if (tier === 'partial_structural') return 'warning';
  if (tier === 'lexical') return 'neutral';
  return 'danger';
}

function tierLabel(tier: string): string {
  if (tier === 'deep_ast') return 'Deep AST';
  if (tier === 'partial_structural') return 'Partial Structural';
  if (tier === 'lexical') return 'Lexical';
  return 'Unsupported';
}

export default function HomePage() {
  const showcasedLanguages = LANGUAGE_CAPABILITY_REGISTRY.filter((l) => l.languageId !== 'manifest');

  return (
    <div className="space-y-16">
      {/* Hero */}
      <section aria-labelledby="hero-heading" className="relative space-y-6 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="info">Predict. Protect. Prevent.</Badge>
          <Badge tone="neutral">Modular Monolith · Zero Execution</Badge>
        </div>
        <div className="max-w-4xl space-y-4">
          <h1 id="hero-heading" className="text-3xl font-bold tracking-tight text-slate-50 sm:text-5xl">
            Any Language. Any Codebase.{' '}
            <span className="bg-gradient-to-r from-cyan-300 via-sky-400 to-violet-400 bg-clip-text text-transparent">
              Understand Every Change.
            </span>
          </h1>
          <p className="max-w-3xl text-base leading-relaxed text-slate-300 sm:text-lg">
            Analyze code diffs and public GitHub Pull Requests before they break production.
            ChangeImpact AI maps impacted functions and modules, redacts exposed secrets, checks
            OSV.dev dependency advisories, and delivers evidence-validated Gemini explanations and
            regression test recommendations.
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
          <a
            href="#features"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/90 px-5 py-2.5 text-sm font-medium text-slate-100 transition-colors hover:border-cyan-400/60 hover:bg-slate-800"
          >
            Explore Features
          </a>
          <Link
            href="/selfcheck"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-slate-600"
          >
            View SelfCheck
          </Link>
        </div>

        {/* Pipeline Visualization */}
        <div
          aria-label="Unified analysis pipeline stages"
          className="mt-8 grid gap-3 rounded-2xl border border-slate-800/90 bg-[#0c1222]/80 p-4 sm:grid-cols-5"
        >
          {PIPELINE_STEPS.map((item) => (
            <div
              key={item.step}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 transition-colors hover:border-cyan-500/40"
            >
              <span className="font-mono text-xs font-semibold text-cyan-300">{item.step}</span>
              <p className="mt-1 text-sm font-semibold text-slate-100">{item.title}</p>
              <p className="mt-0.5 text-xs text-slate-300">{item.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Core Features */}
      <section id="features" aria-labelledby="features-heading" className="space-y-4">
        <h2 id="features-heading" className="text-2xl font-semibold text-slate-100">
          Intelligence Built for Engineering Rigor
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <Network className="mb-3 h-5 w-5 text-cyan-300" aria-hidden="true" />
            <CardTitle>Change Impact Graph</CardTitle>
            <CardDescription>
              Bounded BFS traversal over AST calls and module imports separates deterministic impact
              from AI hypotheses.
            </CardDescription>
          </Card>
          <Card>
            <ShieldAlert className="mb-3 h-5 w-5 text-rose-300" aria-hidden="true" />
            <CardTitle>Secret Redaction &amp; Static Rules</CardTitle>
            <CardDescription>
              Masks API keys and tokens prior to Gemini prompts while flagging injection, XSS, and
              unsafe deserialization rules.
            </CardDescription>
          </Card>
          <Card>
            <FileSearch className="mb-3 h-5 w-5 text-sky-300" aria-hidden="true" />
            <CardTitle>OSV.dev Dependency CVEs</CardTitle>
            <CardDescription>
              Extracts package pins from npm, PyPI, Go, and Rust manifests for batch OSV.dev
              vulnerability correlation.
            </CardDescription>
          </Card>
          <Card>
            <Sparkles className="mb-3 h-5 w-5 text-violet-300" aria-hidden="true" />
            <CardTitle>Evidence-Validated Gemini AI</CardTitle>
            <CardDescription>
              Structured JSON explanations and regression test suggestions verified against real
              analyzed file paths and symbols.
            </CardDescription>
          </Card>
          <Card>
            <GitPullRequest className="mb-3 h-5 w-5 text-cyan-300" aria-hidden="true" />
            <CardTitle>Upload, PR, Snippet &amp; Demo</CardTitle>
            <CardDescription>
              Every input source feeds one unified pipeline so upload and GitHub PR reports stay
              100% consistent.
            </CardDescription>
          </Card>
          <Card>
            <Lock className="mb-3 h-5 w-5 text-emerald-300" aria-hidden="true" />
            <CardTitle>Zero Code Execution &amp; Privacy</CardTitle>
            <CardDescription>
              Uploaded source is never executed on the server and never automatically persisted to
              disk or browser storage.
            </CardDescription>
          </Card>
        </div>
      </section>

      {/* Transparent Language Capability Registry */}
      <section aria-labelledby="languages-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="languages-heading" className="text-2xl font-semibold text-slate-100">
              Transparent Language Capability Registry
            </h2>
            <p className="mt-1 text-sm text-slate-300">
              Honest per-language analysis tiers—computed per file at runtime without inflating
              partial or lexical support.
            </p>
          </div>
          <Badge tone="neutral">
            <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            {showcasedLanguages.length} Registered Profiles
          </Badge>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {showcasedLanguages.map((lang) => (
            <div
              key={lang.languageId}
              className="rounded-xl border border-slate-800 bg-[#0c1222]/85 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <Terminal className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                  {lang.displayName}
                </span>
                <Badge tone={tierTone(lang.tier)}>{tierLabel(lang.tier)}</Badge>
              </div>
              <p className="mt-2 font-mono text-xs text-slate-400">
                {lang.extensions.length > 0 ? lang.extensions.join(', ') : 'Any unrecognized text'}
              </p>
              <p className="mt-2 text-xs text-slate-300">
                Calls: <span className="text-slate-100">{lang.callRelationshipAnalysis}</span> ·
                Impact: <span className="text-slate-100">{lang.changeImpactAnalysis}</span>
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

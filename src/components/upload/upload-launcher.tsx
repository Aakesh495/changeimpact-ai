'use client';

import { useState, type FormEvent } from 'react';
import { Upload, Sparkles, Code2, AlertCircle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import type { EngineeringImpactReport } from '@/types/analysis';

interface ApiEnvelope {
  ok: boolean;
  data?: EngineeringImpactReport;
  error?: { code: string; message: string };
}

export function UploadLauncher({
  onReportReady,
}: {
  onReportReady: (report: EngineeringImpactReport) => void;
}) {
  const [projectName, setProjectName] = useState('uploaded-change');
  const [beforeFiles, setBeforeFiles] = useState<FileList | null>(null);
  const [afterFiles, setAfterFiles] = useState<FileList | null>(null);
  const [beforeZip, setBeforeZip] = useState<File | null>(null);
  const [afterZip, setAfterZip] = useState<File | null>(null);
  const [includeAi, setIncludeAi] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!beforeZip && (!beforeFiles || beforeFiles.length === 0) && !afterZip && (!afterFiles || afterFiles.length === 0)) {
      setError('Select baseline or modified files (or .zip archives) before running analysis.');
      return;
    }

    const form = new FormData();
    form.set('projectName', projectName.trim() || 'uploaded-change');
    form.set('includeAiExplanation', String(includeAi));

    if (beforeZip) form.set('beforeArchive', beforeZip);
    else if (beforeFiles) Array.from(beforeFiles).forEach((f) => form.append('beforeFiles', f));

    if (afterZip) form.set('afterArchive', afterZip);
    else if (afterFiles) Array.from(afterFiles).forEach((f) => form.append('afterFiles', f));

    setLoading(true);
    try {
      const res = await fetch('/api/analyze/upload', { method: 'POST', body: form });
      const json = (await res.json()) as ApiEnvelope;
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error?.message ?? 'Analysis failed. Verify file sizes (max 4 MB total).');
        return;
      }
      onReportReady(json.data);
    } catch {
      setError('Network error while uploading code for analysis.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <CardTitle className="flex items-center gap-2">
        <Upload className="h-4 w-4 text-cyan-300" aria-hidden="true" />
        Upload Baseline &amp; Modified Code
      </CardTitle>
      <CardDescription>
        Provide old and new source files or <code>.zip</code> archives (max 4 MB total request body,
        512 KB/file, zero code execution).
      </CardDescription>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <label htmlFor="upload-project-name" className="block text-xs font-medium text-slate-200">
            Project Name
          </label>
          <input
            id="upload-project-name"
            type="text"
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            maxLength={120}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
          />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            <h3 className="text-sm font-semibold text-slate-100">Baseline (Old Version)</h3>
            <div>
              <label htmlFor="before-zip" className="block text-xs text-slate-300">
                Option A: Baseline .zip archive
              </label>
              <input
                id="before-zip"
                type="file"
                accept=".zip"
                onChange={(e) => setBeforeZip(e.target.files?.[0] ?? null)}
                className="mt-1 block w-full text-xs text-slate-300 file:mr-3 file:rounded-md file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-cyan-200 hover:file:bg-slate-700"
              />
            </div>
            <div>
              <label htmlFor="before-files" className="block text-xs text-slate-300">
                Option B: Baseline source files
              </label>
              <input
                id="before-files"
                type="file"
                multiple
                onChange={(e) => setBeforeFiles(e.target.files)}
                className="mt-1 block w-full text-xs text-slate-300 file:mr-3 file:rounded-md file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-100 hover:file:bg-slate-700"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            <h3 className="text-sm font-semibold text-slate-100">Modified (New Version)</h3>
            <div>
              <label htmlFor="after-zip" className="block text-xs text-slate-300">
                Option A: Modified .zip archive
              </label>
              <input
                id="after-zip"
                type="file"
                accept=".zip"
                onChange={(e) => setAfterZip(e.target.files?.[0] ?? null)}
                className="mt-1 block w-full text-xs text-slate-300 file:mr-3 file:rounded-md file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-cyan-200 hover:file:bg-slate-700"
              />
            </div>
            <div>
              <label htmlFor="after-files" className="block text-xs text-slate-300">
                Option B: Modified source files
              </label>
              <input
                id="after-files"
                type="file"
                multiple
                onChange={(e) => setAfterFiles(e.target.files)}
                className="mt-1 block w-full text-xs text-slate-300 file:mr-3 file:rounded-md file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-100 hover:file:bg-slate-700"
              />
            </div>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={includeAi}
            onChange={(e) => setIncludeAi(e.target.checked)}
            className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-cyan-400"
          />
          Include Google Gemini explanation &amp; regression test suggestions (graceful deterministic fallback if unconfigured)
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
              Running Unified Pipeline...
            </>
          ) : (
            'Analyze Uploaded Code'
          )}
        </Button>
      </form>
    </Card>
  );
}

export function DualSnippetLauncher({
  onReportReady,
}: {
  onReportReady: (report: EngineeringImpactReport) => void;
}) {
  const [filePath, setFilePath] = useState('src/service.ts');
  const [beforeCode, setBeforeCode] = useState(
    'export function calculateDiscount(price: number): number {\n  return price * 0.9;\n}',
  );
  const [afterCode, setAfterCode] = useState(
    'export function calculateDiscount(price: number, vip = false): number {\n  if (vip) return price * 0.5;\n  return price * 0.9;\n}',
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/analyze/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: 'dual-snippet-comparison',
          inputMode: 'snippet',
          includeAiExplanation: true,
          beforeFiles: [{ path: filePath, content: beforeCode }],
          afterFiles: [{ path: filePath, content: afterCode }],
        }),
      });
      const json = (await res.json()) as ApiEnvelope;
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error?.message ?? 'Snippet analysis failed.');
        return;
      }
      onReportReady(json.data);
    } catch {
      setError('Network error while analyzing code snippets.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <CardTitle className="flex items-center gap-2">
        <Code2 className="h-4 w-4 text-cyan-300" aria-hidden="true" />
        Quick Dual-Snippet Comparison
      </CardTitle>
      <CardDescription>
        Compare old and new code snippets directly through the exact same unified pipeline and
        evidence validator.
      </CardDescription>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <label htmlFor="snippet-file-path" className="block text-xs font-medium text-slate-200">
            Language / Virtual Filename
          </label>
          <select
            id="snippet-file-path"
            value={filePath}
            onChange={(e) => setFilePath(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          >
            <option value="src/service.ts">TypeScript (src/service.ts)</option>
            <option value="src/service.js">JavaScript (src/service.js)</option>
            <option value="worker/task.py">Python (worker/task.py)</option>
            <option value="cmd/main.go">Go (cmd/main.go)</option>
            <option value="src/lib.rs">Rust (src/lib.rs)</option>
            <option value="src/App.java">Java (src/App.java)</option>
          </select>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="snippet-before" className="block text-xs font-medium text-slate-200">
              Old Code
            </label>
            <textarea
              id="snippet-before"
              rows={8}
              value={beforeCode}
              onChange={(e) => setBeforeCode(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="snippet-after" className="block text-xs font-medium text-slate-200">
              New Code
            </label>
            <textarea
              id="snippet-after"
              rows={8}
              value={afterCode}
              onChange={(e) => setAfterCode(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100"
            />
          </div>
        </div>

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
              Analyzing Snippets...
            </>
          ) : (
            'Compare Snippets'
          )}
        </Button>
      </form>
    </Card>
  );
}

export function DemoScenarioLauncher({
  onReportReady,
}: {
  onReportReady: (report: EngineeringImpactReport) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runDemo() {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/analyze/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioId: 'polyglot-auth-billing-change',
          includeAiExplanation: true,
        }),
      });
      const json = (await res.json()) as ApiEnvelope;
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error?.message ?? 'Demo scenario failed.');
        return;
      }
      onReportReady(json.data);
    } catch {
      setError('Network error while running controlled demo.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <CardTitle className="flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-violet-300" aria-hidden="true" />
        Controlled Polyglot Demo Scenario
      </CardTitle>
      <CardDescription>
        Runs a live multi-file baseline-vs-modified repository (TypeScript auth + orders + checkout,
        Python billing worker, <code>package.json</code>, and <code>requirements.txt</code>) through
        the real analysis pipeline—never fabricated JSON.
      </CardDescription>

      <div className="mt-4 space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300">
        <p className="font-semibold text-slate-100">What this demonstration exercises live:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Multi-language detection: TypeScript (<code>deep_ast</code>), Python (<code>partial_structural</code>), and manifests</li>
          <li>Direct &amp; transitive blast radius from <code>verifySessionToken</code> → <code>createOrder</code> → <code>handleCheckout</code></li>
          <li>Secret detection &amp; redaction before Gemini + Python <code>subprocess(..., shell=True)</code> rule</li>
          <li>Dependency manifest scanning (<code>lodash</code>, <code>requests</code>) via OSV.dev</li>
        </ul>
      </div>

      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="mt-5">
        <Button onClick={runDemo} disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Executing Live Pipeline...
            </>
          ) : (
            'Run Controlled Demo Analysis'
          )}
        </Button>
      </div>
    </Card>
  );
}

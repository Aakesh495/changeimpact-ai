# ChangeImpact AI

**Predict. Protect. Prevent.**  
*Any Language. Any Codebase. Understand Every Change.*

ChangeImpact AI is a modular-monolith developer intelligence platform built with Next.js and strict TypeScript. It analyzes code changes (uploaded archives/files, public GitHub Pull Requests, and controlled demonstration fixtures) to identify affected functions and modules, detect secrets and security risks, look up dependency vulnerabilities via OSV.dev, and generate evidence-validated explanations and regression test recommendations with Google Gemini.

---

## Core Capabilities

- **Universal Language Capability Registry:** Transparent per-language tiers (`deep_ast`, `partial_structural`, `lexical`, `unsupported`) computed per file at runtime, including clean non-code classification (`documentation`, `stylesheet`, `config`, `markup`, `shell`, `manifest`) so docs/styles never produce false TS syntax errors.
- **Unified Analysis Pipeline:** File uploads, public GitHub PRs (paginated up to `200` changed files with unified-patch fallback and bounded reverse-dependency tree context), controlled demos, and dual-snippet comparisons share one normalized `CodeSnapshotPair` pipeline.
- **Security Intelligence:** Deterministic secret scanning and redaction before AI processing, static security rules, SSRF/path-traversal/zip-bomb defenses, and OSV.dev batch vulnerability lookups across `package.json`, `package-lock.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, and `Cargo.toml`.
- **Evidence-Validated AI Reasoning & Regression Tests:** Structured JSON explanations from Google Gemini (`@google/genai`) combined with grounded deterministic regression test recommendations (always generated even in deterministic fallback mode) and strict Zod + symbol/path validation.
- **SelfCheck Verification Dashboard:** Reports genuine verification statuses (`passed`, `failed`, `not_checked`, `needs_attention`, `not_tested`) from a build-time verification manifest, live connectivity probes (`GET /api/selfcheck?verify=live`), and end-to-end readiness (`GET /api/selfcheck?verify=e2e`).

-----

## Local Setup

### Prerequisites
- Node.js `>= 26.0.0` (see `.nvmrc`, tested on `v26.13.1`)
- npm `>= 11`

### Installation
```bash
npm install
cp .env.example .env.local
```

Start the development server:
```bash
npm run dev
```

Open `http://localhost:3000`.

---

## Environment Variables

Configure these server-only variables in `.env.local` (see [`.env.example`](.env.example)). **Never** prefix secret keys with `NEXT_PUBLIC_`.

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Required for live AI reasoning | Google AI Studio API key used server-side via `@google/genai`. When unset, ChangeImpact AI gracefully returns an `unavailable` AI status and completes deterministic static analysis only. |
| `GEMINI_MODEL` | Required for live AI reasoning | Explicit Gemini model identifier (no hardcoded fallback). Verify current supported models on the official [Gemini API Models & Deprecations docs](https://ai.google.dev/gemini-api/docs/models). |
| `GITHUB_TOKEN` | Required for reliable live PR demos | Read-only GitHub Personal Access Token (fine-grained PAT with `Metadata` / `Contents` / `Pull requests` read-only, or classic `public_repo`) raising REST API quota from 60 req/hr (unauthenticated IP pool) to 5,000 req/hr (supports up to 40 full `/contents` pairs + bounded repo context + patch fallback up to 200 changed files). |
| `OSV_API_BASE_URL` | Optional | Defaults to `https://api.osv.dev` (must use `https://`). |

After configuring `.env.local`, open `/selfcheck` and click **Verify Live Connectivity** (`GET /api/selfcheck?verify=live`) or **Run E2E Check** (`GET /api/selfcheck?verify=e2e`) to verify Gemini and GitHub REST API connectivity and grounded pipeline execution.

---

## Verification & Testing Commands

```bash
npm run lint       # ESLint check across repository
npm run typecheck  # Strict TypeScript check (tsc --noEmit)
npm run test       # Run Vitest unit & integration test suite
npm run build      # Production Next.js build
```

---

## Security & Privacy Guarantees

- **Zero Code Execution:** Uploaded source files and repository manifests are never executed on the server.
- **Prompt-Injection Isolation:** Repository contents are framed inside `<untrusted_repository_data>` boundaries and strictly validated via Zod schemas.
- **Secret Redaction:** Detected credentials are masked prior to constructing Gemini prompts.
- **SSRF & Archive Protections:** Public GitHub PR URLs and PR file paths reject `.` / `..` segments, enforce `https://github.com`, disable redirects, and encode path segments; request bodies are capped at **4 MB** (for Vercel's 4.5 MB serverless default).
- **Ephemeral In-Memory State:** Source code and sensitive reports are never automatically written to disk or `localStorage`.
- **Best-Effort Serverless Limits:** In-memory rate limits and the module-level shared `OsvClient` TTL cache survive across requests on a warm server instance but operate best-effort on serverless (separate instances do not share memory).

---

## Deployment (Vercel)

1. Push the repository to GitHub (excluding `.env.local`).
2. Import the project in Vercel (Framework Preset: **Next.js**).
3. Configure server-side Environment Variables (`GEMINI_API_KEY`, `GEMINI_MODEL`, `GITHUB_TOKEN`).
4. Deploy and verify `/api/health` returns `200 OK` with expected boolean capability flags.

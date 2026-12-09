# Development Roadmap — ChangeImpact AI

This project follows a strict, phase-gated modular build plan. Each phase ends with verification tests before proceeding to the next phase.

---

## Implementation Order & Phase Breakdown

### Phase 0 — Product Requirements & Architecture (Current Phase)
- Author PRD, System Architecture, Threat Model, Language Capabilities, API Contracts, Development Roadmap, and Evaluation Mapping.
- **Exit Gate:** Architecture review & explicit user approval.

### Phase 1 — Project Foundation
- Initialize Git repository and scaffold Next.js (App Router, TypeScript strict mode), Tailwind CSS, shadcn/ui base primitives, Vitest + Testing Library, and ESLint.
- Create and configure root foundation files:
  - `README.md` (covering project overview, features, local setup, environment variables, testing commands, security guarantees, and Vercel deployment instructions)
  - `.gitignore` (excluding `.env*`, `node_modules`, `.next`, test coverage, secrets)
  - `.env.example` (`GEMINI_API_KEY`, optional `GITHUB_TOKEN`, never client-exposed)
  - `package.json` & `package-lock.json`
  - `tsconfig.json` (`strict: true`, `noUncheckedIndexedAccess: true`)
  - `next.config.ts`
  - ESLint configuration (`eslint.config.mjs`)
  - Vitest configuration (`vitest.config.ts`)
- Verify **actual runtime compatibility** of installed Node.js (`v26.13.1`), Next.js, React, core dependencies (Zod, Lucide, Tailwind, pinning `typescript` `<6.1.0` for `eslint-config-next` compatibility), and Vercel serverless build output (`npm run build` + test execution)—do not assume compatibility.
- Create `src/lib/limits/`, `src/lib/validation/` (one shared Zod schema per API contract as single source of truth), `src/types/analysis.ts`, `GET /api/health`, base dark futuristic layout shell, and placeholder routes (`/`, `/dashboard`, `/analyze`, `/selfcheck`).
- Reconcile pre-Phase 1 integration fixes in `src/integrations/` (remove hardcoded `gemini-2.5-flash` fallback so model comes solely from `GEMINI_MODEL`, unify GitHub `DEFAULT_MAX_FILES` to `<= 15`) and align `tests/integrations/` with Vitest.
- **Acceptance Criteria:** All required foundation files exist and pass `npx tsc --noEmit`, `npm run lint`, `npm run build`, and initial Vitest `/api/health` tests cleanly.

### Phase 2 — Universal Language Detection
- Implement `src/engines/language-detection/`: extension detector, content/shebang detector, syntax heuristics, version hints, multi-language summary, uncertainty scoring, and the `CapabilityRegistry` + `GET /api/languages`.
- **Tests:** Language detection unit tests across JS, TS, Python, Java, Go, Rust, C/C++, PHP, C#, Kotlin, Swift, Ruby, Dart, ambiguous headers, and unknown extensions.

### Phase 3 — Universal Parsing Engine
- Implement `ParserManager` and `LanguageAdapter` interface (`src/engines/parsers/`). Capability tiers are **computed per file at runtime** (any parser fallback lowers that file's reported `capabilityTier`).
- Implement adapters:
  - TypeScript & JavaScript via TypeScript Compiler API (`ast_call_graph` deterministic resolution requires `ts.Program` + `ts.TypeChecker`; syntax-only fallback degrades unresolved cross-file calls and lowers tier).
  - Python via `web-tree-sitter` (WASM) with deterministic structural fallback as **`partial_structural`** in MVP.
- Implement progressive structural/lexical fallback adapters for unsupported/partial languages with transparent per-file capability reporting.
- **Tests:** Real code fixtures for TS, JS, Python, and unsupported files verifying function, class, import, and call extraction (including fallback tier downgrade) without executing code.

### Phase 4 — Code Intelligence Engine
- Build Common Code Representation (`CCRProject`) in `src/engines/code-intelligence/`.
- Resolve relative/module imports across project files and construct directed module dependency graphs and symbol call graphs.
- **Tests:** Cross-file import resolution and call-graph fixture tests.

### Phase 5 — Change Impact Engine
- Implement `DiffAnalyzer` (`src/engines/diff-analysis/`) to compute line hunks and map changes to modified functions, classes, and imports.
- Implement `ImpactAnalyzer` (`src/engines/impact-analysis/`) with bounded BFS graph traversal to determine direct + transitive blast radius, tagging `deterministic` vs. `ai_inferred`.
- **Tests:** Old vs. new multi-file diff & transitive impact tests.

### Phase 6 — Security Intelligence & Dependency Analysis
- Implement `src/lib/security/` (path traversal, zip-slip/zip-bomb guards, SSRF validator, prompt-injection framing) and `src/engines/security-analysis/` (secret detection, masking/redaction, static security rules for JS/TS/Python).
- Implement `src/engines/dependency-analysis/` + `src/integrations/osv/` (pre-Phase 1 client already built; align types/tests and document best-effort per-instance TTL cache on serverless) for `package.json`, `package-lock.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml` batch vulnerability lookups.
- **Tests:** Secret leakage/redaction tests, SSRF tests, path traversal tests, security rule fixtures, mocked + contract OSV tests.

### Phase 7 — Gemini AI Reasoning & Evidence Validator
- Align `src/integrations/gemini/` (pre-Phase 1 client already built; wire `@google/genai` + Zod schema, model configured solely via `GEMINI_MODEL`, redacted payloads, untrusted-data framing, timeout).
- Implement `src/engines/evidence-validation/` and `src/engines/report-generator/` + `src/engines/pipeline.ts`.
- **Tests:** Zod AI schema validation tests, prompt-injection resilience tests, evidence-rejection tests (hallucinated file paths/lines), and end-to-end pipeline integration tests with deterministic controlled fixtures.

### Phase 8 — Upload, GitHub PR & Demo Integration
- Implement `POST /api/analyze/upload` (4 MB request body cap for Vercel's 4.5 MB limit; files + safe zip extraction via `fflate` with strict size/ratio checks; report returns diff hunks rather than full before/after file contents), `POST /api/analyze/github` (align pre-Phase 1 read-only GitHub REST client with `maxFiles <= 15`, `2 + 2N` call budget requiring `GITHUB_TOKEN` for reliable demos, `.` / `..` & `encodeURIComponent` validation on URLs and PR file paths), and `POST /api/analyze/demo`.
- Implement best-effort per-instance rate limiting (`src/lib/limits/rate-limit.ts`) and controlled demo project fixture (`src/lib/fixtures/`).
- Once the primary upload pipeline is verified working, add **optional dual-snippet comparison mode** support (old code input, new code input, language selection/detection) normalizing into canonical `CodeSnapshotPair` and reusing `POST /api/analyze/upload` and existing report/evidence schemas.
- **Tests:** API route tests for valid/invalid uploads, dual-snippet payloads, zip bombs, traversal attempts, SSRF URLs, and GitHub PR mock responses.

### Phase 9 — Frontend, Workspace & SelfCheck Dashboard
- Build:
  - Futuristic landing page (`/`) with hero, animated pipeline diagram, language capability showcase, security commitments.
  - Main Dashboard (`/dashboard`) with Upload, GitHub PR, Demo launcher, and optional Quick Dual-Snippet Comparison tab (active after primary upload UI), using **ephemeral in-memory React state** for reports (no automatic `localStorage` persistence of source code or sensitive reports).
  - Analysis Workspace (`/analyze`) with File Explorer, Monaco Diff Viewer, Changed Functions, Interactive React Flow Impact Graph + accessible tabular view, Security Findings, OSV Dependencies, Gemini Reasoning & Regression Tests, and Report export.
  - SelfCheck Dashboard (`/selfcheck`) connected to `GET /api/selfcheck` reading a **build-time verification manifest** + live env-presence checks (cannot execute tests at runtime).
- **Tests:** Component & accessibility rendering tests (Testing Library).

### Phase 10 — Testing, QA, Security & Accessibility Audit
- Run full test suite (`vitest`), `tsc --noEmit`, `npm run lint`, `npm run build`, keyboard/ARIA checks, and end-to-end demonstration walkthrough.
- Record genuine results in SelfCheck manifest.

### Phase 11 — Deployment & Hardening
- Verify production build, configure environment variables (`GEMINI_API_KEY`, optional `GITHUB_TOKEN`), deploy to Vercel, and verify public endpoints (`/`, `/api/health`, `/api/languages`, `/api/analyze/demo`, `/selfcheck`).

### Phase 12 — Progressive Language Expansion
- Add Tier 2 `web-tree-sitter` / structural adapters for Go, Rust, and Java based on tested capability and time remaining.

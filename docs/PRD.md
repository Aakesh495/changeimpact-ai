# Product Requirements Document (PRD) — ChangeImpact AI

**Tagline:** Predict. Protect. Prevent.  
**Core Promise:** Any Language. Any Codebase. Understand Every Change.  
**Version:** 1.0 (Phase 0 — Hackathon MVP Specification)  
**Architecture Style:** Modular Monolith (Next.js + TypeScript)

---

## 1. Executive Summary & Problem Statement

Modern software teams ship changes rapidly across polyglot repositories. While linters and CI pipelines catch syntax errors or run existing tests *after* code is integrated, developers frequently lack immediate visibility into **what a specific change breaks, which downstream modules are affected, whether secrets or vulnerable dependencies were introduced, and which regression tests actually matter**.

**ChangeImpact AI** is a universal developer intelligence platform that analyzes code changes (uploaded old/new versions or public GitHub Pull Requests) before they become production incidents. It combines deterministic static analysis (AST parsing, diffing, dependency & call-graph traversal, secret scanning, security rules, OSV.dev vulnerability lookups) with evidence-validated Google Gemini reasoning to deliver a trustworthy, actionable engineering impact report.

### Core Product Principles
1. **Truth over Hype:** Clearly separate deterministic/verified facts from AI-inferred hypotheses. Never claim full semantic analysis for languages with only partial or lexical support.
2. **Security by Design:** Never execute uploaded code. Treat all repository text, comments, and READMEs as untrusted data. Redact secrets before any LLM call.
3. **Single Unified Pipeline:** File uploads and GitHub PRs must flow through the exact same core analysis pipeline.
4. **Ephemeral In-Memory State:** Do not automatically store uploaded source code or sensitive analysis reports in `localStorage` or on server disk. Prefer ephemeral in-memory state for the MVP; any future persistence must be explicit, opt-in, and privacy-conscious.

**Evidence-Backed Outputs Principle:** Every non-trivial finding must carry file path, line reference (when available), category, evidence snippet, confidence, source (`deterministic` vs `ai_inferred`), and verification status.

---

## 2. Target Users & Personas

| Persona | Primary Needs | Key Outcome |
| :--- | :--- | :--- |
| **Application Engineer (Author)** | Understand blast radius of a refactor or feature before opening a PR; catch accidental secret leaks. | Confident commits, targeted regression testing. |
| **Code Reviewer / Tech Lead** | Rapidly triage PR risk across unfamiliar modules/languages without reading every line blindly. | Faster, higher-signal code reviews with clear evidence. |
| **AppSec / Platform Engineer** | Catch hardcoded credentials, risky API patterns, and vulnerable third-party dependencies early. | Reduced security exposure and clear remediation steps. |
| **Hackathon Evaluator / Judge** | Inspect engineering rigor, real security boundaries, test coverage, accessibility, and live accuracy. | Verifiable SelfCheck metrics and live end-to-end demo. |

---

## 3. User Journeys

### Journey 1: Dual-Version Code Upload Analysis (MVP Primary)
1. User lands on `/` (**ChangeImpact AI** landing page) and clicks **Analyze Your Code**.
2. User navigates to `/dashboard` and selects **Upload Code** (or **Quick Dual-Snippet Mode** once the primary upload pipeline is complete).
3. User provides **Baseline (Old)** and **Modified (New)** code via:
   - Zip archives (`.zip`), or
   - Individual / multi-file uploads, or
   - Controlled sample scenario selector (pre-loaded multi-file demo fixture for instant evaluation), or
   - Optional dual-snippet comparison mode (old code input, new code input, optional language/filename selection—feeding the exact same unified pipeline).
4. System validates file sizes, file counts, archive safety (zip-slip/zip-bomb checks), and extensions.
5. Pipeline executes: Language Detection → Parsing → Code Intelligence → Diff Analysis → Impact Graph → Security & Secret Scan → Dependency Vulnerability Lookup (OSV.dev) → Secret Redaction → Gemini Reasoning (structured JSON) → Evidence Validation → Report Generation.
6. User explores the **Analysis Workspace**:
   - Summary KPIs (blast radius, risk score/level, secrets, dependency CVEs, language coverage).
   - **File Explorer & Diff Viewer** (old vs. new code with highlighted changes).
   - **Changed Functions & Modules** panel.
   - **Interactive Impact Graph** (distinguishing confirmed edges from AI-inferred edges).
   - **Security & Dependency Findings** tabs with severity & remediation.
   - **Gemini Reasoning & Regression Test Recommendations** panel (clearly labeled as suggested vs. executed).
   - **Exportable / Printable Engineering Report** view.

### Journey 2: Public GitHub Pull Request Analysis
1. User selects **GitHub Pull Request** input mode and pastes a public GitHub PR URL (e.g., `https://github.com/owner/repo/pull/123`).
2. System validates URL format and enforces strict SSRF allowlist (`github.com` / `api.github.com` only, no private IPs, no redirects to internal hosts).
3. Read-only GitHub REST integration fetches PR metadata, changed files list, patches/diffs, and bounded file contents (base & head SHAs) within configured file/byte limits.
4. Data is normalized into the exact same `CodeSnapshotPair` structure used by uploads and fed into the unified pipeline.
5. User inspects the same Analysis Workspace and Engineering Report.

### Journey 3: Language Transparency & Unsupported File Handling
1. User uploads a polyglot change containing TypeScript, Python, and e.g. Rust or an unknown `.xyz` file.
2. Language Detection Engine identifies each file's language, detection confidence, and capability tier from the **Capability Registry**.
3. TS and Python undergo deep AST parsing, function/import extraction, and call-relationship mapping; Rust receives capability-declared level (e.g., lexical/heuristic or Tier 2 if adapter enabled); `.xyz` receives unknown/text-diff-only analysis.
4. UI & Engineering Report explicitly surface **Analysis Confidence & Limitations** so the user knows exactly what was deeply analyzed vs. line-diffed only.

### Journey 4: Quality & Trust Verification (SelfCheck)
1. User or evaluator opens `/selfcheck` (accessible from top nav & dashboard).
2. SelfCheck displays real-time system health, environment readiness (e.g., Gemini key configured vs. degraded mode, OSV reachability), language adapter capability matrix, and **actual recorded test/check statuses** (`Passed`, `Failed`, `Not Checked`, `Needs Attention`) derived from real verification artifacts/checks—never fabricated scores.

---

## 4. Functional Requirements

| ID | Module | Requirement | Priority |
| :--- | :--- | :--- | :--- |
| FR-01 | Ingestion | Support old/new file/zip uploads with strict size, count, and path-traversal guards. | P0 |
| FR-02 | Ingestion | Support public read-only GitHub PR URLs with SSRF protection and rate-limit handling. | P0 |
| FR-03 | Ingestion | Include a built-in controlled multi-file demonstration scenario (old vs. new) for deterministic testing & demo. | P0 |
| FR-03b | Ingestion | Provide an optional dual-snippet comparison mode (old code input, new code input, language selection/detection) feeding the exact same unified pipeline after primary upload works. | P1 |
| FR-04 | Language Engine | Detect languages via extension, shebang/content, and syntax heuristics with confidence scores and multi-language project summaries. | P0 |
| FR-05 | Capability Registry | Declare explicit per-language capabilities (parsing, functions, classes, imports, call graph, security rules, test recommendations). | P0 |
| FR-06 | Parser Manager | Provide deep AST-level extraction for **JavaScript, TypeScript, and Python**, plus graceful fallback/progressive adapters. | P0 |
| FR-07 | Code Intelligence | Build a language-agnostic Common Code Representation (CCR) of files, symbols, imports, exports, and call/reference edges. | P0 |
| FR-08 | Diff Analyzer | Compute line diffs and map them to changed functions, classes, and modified imports. | P0 |
| FR-09 | Impact Analyzer | Traverse dependency & call graphs to identify directly changed and transitively impacted functions/files/modules. Separate confirmed vs. AI-inferred impact. | P0 |
| FR-10 | Security Analyzer | Detect & redact hardcoded secrets (API keys, tokens, private keys, connection strings) before any AI call; run static security rules (e.g., `eval`, SQL concatenation, XSS sinks, unsafe deserialization, `subprocess` shell=True). | P0 |
| FR-11 | Dependency Analyzer | Parse manifests/lockfiles (`package.json`, `package-lock.json`, `requirements.txt`, `pyproject.toml`, etc.) and query **OSV.dev** batch API for known CVEs. | P0 |
| FR-12 | Gemini Engine | Generate structured JSON explanations (change summary, impact hypotheses, security explanations, regression test recommendations, improvements) validated via **Zod**. | P0 |
| FR-13 | Evidence Validator | Validate every finding and AI claim against actual analyzed file paths, line bounds, and symbol tables; reject or downgrade unverified claims. | P0 |
| FR-14 | Report Generator | Produce a structured Engineering Impact Report with executive summary, diffs, impact, security, OSV risks, tests, confidence/limitations, and next actions. | P0 |
| FR-15 | SelfCheck | Display genuine verification checks mapped to the 6 evaluation criteria with real status states. | P0 |

---

## 5. Non-Functional Requirements

- **Security:** Zero code execution of uploaded inputs; prompt-injection isolation using explicit untrusted data delimiters and system prompt hardening; secret masking prior to Gemini calls; XSS-safe React rendering (no `dangerouslySetInnerHTML` on untrusted text).
- **Performance & Efficiency:** Bounded analysis (max files, max file size, max archive uncompressed size, request timeouts, rate limiting, in-memory/per-request caching of parsed ASTs and OSV lookups).
- **Accessibility:** WCAG AA contrast, semantic landmarks, keyboard-navigable tabs/tables/controls, ARIA labels on interactive charts and graph summaries, screen-reader accessible tabular fallback for the React Flow impact graph.
- **Reliability:** Graceful degradation when external APIs (`GEMINI_API_KEY` absent/throttled, `OSV.dev` timeout, GitHub rate limit) fail—deterministic static analysis still completes and explicitly reports degraded AI/OSV state.
- **Maintainability:** TypeScript `strict: true`, modular monolith directory boundaries, Zod schemas at all trust boundaries, comprehensive Vitest suite.

---

## 6. Out of Scope for Hackathon MVP

- Executing user code or running user test suites in sandboxed containers (tests are *recommended*, never executed).
- Private GitHub repository OAuth flows or GitHub App webhooks.
- Persistent multi-tenant user accounts / database SaaS billing.
- Full deep semantic type-checking across all 13+ progressive languages (progressive adapters are architecturally supported and honestly scoped).
- Microservices or distributed message queues.

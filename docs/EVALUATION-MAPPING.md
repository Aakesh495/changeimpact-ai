# Hackathon Evaluation Mapping — ChangeImpact AI

This document explicitly maps every major feature of ChangeImpact AI to the six hackathon evaluation criteria.

---

## Feature-to-Criteria Matrix

| Major Feature / Module | A. Code Quality | B. Security | C. Efficiency | D. Testing | E. Accessibility | F. Problem Statement Alignment |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Unified Ingestion (Upload + GitHub PR + Demo)** | Single normalized `CodeSnapshotPair` interface; shared pipeline eliminates upload/PR divergence. | Strict file/archive validation, zip-slip/bomb guards, SSRF allowlist (`github.com` only), read-only GitHub client, zero code execution. | Bounded payloads (4 MB request body, 200 files, 512 KB/file), request timeouts, best-effort per-instance rate limiting. | Invalid file tests, zip-slip/bomb tests, SSRF tests, mocked GitHub API tests. | Accessible file dropzone, keyboard-navigable mode tabs, explicit inline validation errors (`aria-live`). | Enables immediate analysis of real developer workflows (local diffs and PRs). |
| **Language Detection & Capability Registry** | Declarative `LanguageCapabilities` registry decoupled from UI and parsers. | Pure static extension/content inspection; never invokes external interpreters. | Fast O(1) extension lookup + bounded header inspection (first 4 KB). | Multi-language fixture tests (TS, JS, Python, Go, Rust, ambiguous, unknown). | Screen-reader friendly capability badges with text labels (never color alone). | Directly fulfills *"Any Language. Any Codebase"* with honest capability transparency. |
| **Parser Manager & Code Intelligence (CCR)** | Adapter pattern (`LanguageAdapter`) emitting language-agnostic `CCRProject` types. | Uses `typescript` syntax AST and `web-tree-sitter` WASM in memory; no plugin loading or code evaluation. | Parses only changed/relevant files once per snapshot; skips oversized/binary files. | Real AST extraction fixtures for TS, JS, Python, plus partial/unsupported fallback tests. | Clear status indicators explaining parsed vs. partial files in UI. | Extracts the exact symbols, imports, and call edges needed for change impact. |
| **Diff & Impact Analyzer** | Pure deterministic graph traversal functions separated from UI state. | Sanitizes paths/identifiers before graph rendering; prevents prototype pollution via `Map`/`Set`. | Bounded BFS depth/node traversal (`O(V + E)`) to avoid exponential blowup. | Multi-file diff-to-function mapping tests and transitive blast-radius tests. | Impact Graph pairs React Flow canvas with an accessible, keyboard-navigable tabular fallback & ARIA summary. | Directly solves *"identify potentially affected functions, files, and modules."* |
| **Security & Dependency Analyzer (OSV.dev)** | Rule registry pattern for static rules + isolated `osv` integration client. | Detects & masks secrets *before* Gemini; enforces CWE-mapped rules without running uploaded code; validates OSV responses with Zod. | Batch OSV queries (`/v1/querybatch`) + in-memory TTL caching; bounded regex/AST rule scans. | Secret detection/redaction tests, JS/Python static rule tests, OSV client tests. | Severity indicators combine icons, text badges, and contrast-compliant colors. | Directly solves *"detect security risks, exposed secrets, and dependency vulnerabilities."* |
| **Gemini Reasoning & Evidence Validator** | Isolated `src/integrations/gemini/` client; strict Zod output schemas; pure `EvidenceValidator` engine. | Server-side `GEMINI_API_KEY` only; redacted payloads; `<untrusted_repository_data>` prompt-injection framing; validates every AI path/line. | Single structured Gemini call per analysis (using compact diff + symbol context, not full raw repo); graceful fallback if unavailable. | Zod schema rejection tests, prompt-injection resistance tests, hallucinated-path rejection tests. | Clearly badges `AI-Inferred` vs. `Verified` and `Recommended (Not Executed)` tests. | Generates *"evidence-backed explanations and relevant regression tests."* |
| **Analysis Workspace & Engineering Report** | Reusable React components (`diff`, `impact`, `security`, `reports`) fed by typed `EngineeringImpactReport`. | React auto-escaping (no `dangerouslySetInnerHTML`), safe URL validation on external links. | Lazy/on-demand tab panels, lightweight client state, skeleton loaders. | Component render tests, keyboard focus checks, report export formatting tests. | Semantic landmarks, contrast compliance, responsive desktop/tablet/mobile layout, focus rings. | Delivers the final actionable *"clear engineering impact report."* |
| **SelfCheck Dashboard** | Centralized diagnostics engine reading real environment/test status data. | Never leaks secret values—reports only boolean configuration presence (`true`/`false`). | Lightweight `GET /api/selfcheck` response with cached verification metadata. | API contract & UI render tests verifying genuine status labels (`passed`, `failed`, `not_checked`, `needs_attention`). | Accessible status table with explicit text/icon status indicators. | Enforces truthfulness, auditability, and alignment with all 6 criteria. |

---

## Six-Criteria Acceptance Checklist (Evidence Required)

Every criterion requires **verifiable evidence**—never mark an item passed based solely on file existence or app startup.

### A. Code Quality
- [ ] Modular monolith boundaries (`src/engines`, `src/integrations`, `src/lib`, `src/components`) — *Evidence:* Directory inspection + dependency direction review.
- [ ] Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`) — *Evidence:* `npx tsc --noEmit` exits `0`.
- [ ] Clean linting & production build — *Evidence:* `npm run lint` and `npm run build` exit `0` with zero critical errors.
- [ ] No fabricated placeholders or hidden mock returns in production routes — *Evidence:* Code review of `src/app/api/*` and `src/engines/*`.

### B. Security
- [ ] Server-side API key handling (`GEMINI_API_KEY` never bundled in client) — *Evidence:* `.next/static` grep/bundle check + `GET /api/health` boolean-only status.
- [ ] Strict upload & archive validation (size/count/zip-slip/zip-bomb) — *Evidence:* Passing Vitest security suite (`tests/security/`) with malicious zip/path fixtures.
- [ ] Secret detection & redaction before Gemini calls — *Evidence:* Passing unit test asserting secret tokens are masked in outbound prompt payloads.
- [ ] SSRF protection on GitHub PR URLs — *Evidence:* Passing Vitest SSRF tests blocking localhost, metadata IPs, non-HTTPS, and non-GitHub hosts.
- [ ] Prompt-injection isolation & zero code execution — *Evidence:* Passing prompt-injection fixture test + static audit confirming no `eval`/`child_process` on user input.
- [ ] No automatic browser/disk persistence of source code or reports — *Evidence:* Code audit confirming zero `localStorage`/`sessionStorage` writes of code/reports.

### C. Efficiency
- [ ] Bounded file, archive, AST, and BFS traversal limits — *Evidence:* Passing limit-enforcement tests + `src/lib/limits/` assertions.
- [ ] Request timeouts, rate limits, and OSV batch caching — *Evidence:* Passing rate-limit & timeout tests in `tests/api/`.
- [ ] Single compact Gemini call per analysis with fallback — *Evidence:* Pipeline integration test verifying call count (`<= 1`) and fallback behavior.

### D. Testing
- [ ] Unit, integration, API, parser, impact, security, AI-validation, and UI tests — *Evidence:* `npx vitest run` full test output (exact passed/failed/skipped counts recorded in SelfCheck).
- [ ] Real multi-language & vulnerability test fixtures — *Evidence:* Fixture inventory in `tests/fixtures/` executed by Vitest.

### E. Accessibility
- [ ] Semantic HTML landmarks, form labels, ARIA attributes, keyboard navigation — *Evidence:* Testing Library accessibility queries + manual keyboard tab-order check across `/`, `/dashboard`, `/analyze`, `/selfcheck`.
- [ ] Accessible non-color status & graph fallback — *Evidence:* Verified tabular impact view alongside React Flow + text/icon badges on findings and SelfCheck.
- [ ] Responsive desktop, tablet, and mobile layouts — *Evidence:* Layout verification at desktop/tablet/mobile viewports.

### F. Problem Statement Alignment
- [ ] End-to-end unified pipeline (Upload, GitHub PR, Controlled Demo, optional Dual-Snippet) — *Evidence:* Recorded API/UI walkthrough output showing detected languages, changed functions, affected modules, security/OSV findings, Gemini explanations, evidence verification, recommended regression tests, and final report.
- [ ] Honest SelfCheck status reporting (`passed`, `failed`, `not_checked`, `needs_attention`) — *Evidence:* Live `/selfcheck` output matching actual test and environment runs.

---

## Non-Negotiable Integrity Rules Reflected in This Mapping
1. **No Fabricated Statuses:** SelfCheck reports only checks actually executed or observed.
2. **No Silent Capability Inflation:** Tier 3/4 languages are explicitly tagged as lexical/diff-only.
3. **No Unredacted AI Payloads:** Secret redaction is a mandatory pre-condition in `pipeline.ts` before invoking `gemini`.
4. **No Executed User Code:** All static analysis is performed on text buffers and AST nodes only.

# ChangeImpact AI — Final Quality Audit & Verification Report

**Audit Date:** 2026-12-09  
**Branch / Baseline Commit:** `master` (based on `02f92e1`)  
**Audited Runtime:** Node.js `v26.13.1`, Next.js `16.5.1` (`webpack`), TypeScript `5.9.3` (pinned `< 6.1.0`), Vitest `5.1.2`

---

## 1. Root Causes Investigated & Fixed (Phase 1 -> Phase 2)

Every known issue raised prior to final audit was reproduced, traced to root cause, fixed cleanly without breaking architecture, and verified with tests:

| # | Known Issue | Root Cause Found | Fix Implemented | Verification |
| :-: | :--- | :--- | :--- | :--- |
| 1 | PR analysis stopped at 15 files (`30` omitted) | `RESOURCE_LIMITS.GITHUB_MAX_FILES = 15` and single-page `/files?per_page=100` sequential loop in `src/integrations/github/client.ts` | Raised `GITHUB_MAX_FILES` to `200`, added multi-page `/files` pagination (`GITHUB_MAX_PR_PAGES = 3`), prioritized manifests/source files for concurrent `/contents` (`40` auth / `15` unauth, concurrency `4`, `12s` budget), and reconstructed unified-diff `patch_fallback` snapshots for remaining/oversized files so zero files are silently omitted | Verified in Vitest (`github.test.ts`: 20-file prioritized + patch fallback, 101-file page-2 pagination) and live against 29-file `vercel/ai#25985` (`29/29` files analyzed, `pnpm-lock.yaml` covered via patch fallback) |
| 2 | Wrong detection for Markdown, CSS, and config files | Missing extensions (`.md`, `.css`, `.html`, `.json`, `.yaml`, `.toml`, `.sh`) and dotfiles (`.gitignore`, `.env.*`, `Dockerfile`) caused fallback into `detectByContent()` | Added honest `documentation`, `stylesheet`, `config`, `markup`, and `shell` capability profiles sharing `NON_CODE_LANGUAGE_IDS` in `src/engines/language-detection/registry.ts` and `detector.ts`; disabled `detectByContent()` override on non-code extensions | Verified in `detector.test.ts` and live `/api/analyze/upload` |
| 3 | False TypeScript syntax errors on Markdown docs | `.md` files containing TypeScript code blocks matched TypeScript regex in `detectByContent()`, triggering `ts.createSourceFile()` | Non-code categories route through `ProgressiveLanguageAdapter` as `lexical` / `partial` without TS AST diagnostics | Verified `diff-and-impact.test.ts` and live upload (`limitations: []` when `.md` has TS fenced code) |
| 4 | Missing `package-lock.json` and `pyproject.toml` support | `extractManifestDependencies` ignored both filenames and docs/notes said "not yet supported" | Added bounded `package-lock.json` extraction (v1 nested `dependencies` + v2/v3 `packages`, shallowest-first cap `120`) and `pyproject.toml` extraction (PEP 621 `[project]`, optional/dependency groups, `[tool.poetry.dependencies]`); updated `MANIFEST_VERSION_BASIS` and docs | Verified in `security-and-osv.test.ts` and live `/api/analyze/upload` (`manifestsScanned: ["package-lock.json", "pyproject.toml"]`, `8` CVEs found via OSV.dev) |
| 5 | Zero downstream impact detection on PRs | Missing ESM `.js`->`.ts` resolution, missing barrel `ExportDeclaration`, missing JSX `<Comp />` references, dropped Python relative `.`/`..` traversal, missing `TypeChecker` alias unwrapping, and single-file PRs lacking unchanged repo context | Upgraded `TypeScriptLanguageAdapter`, `buildCodeIntelligenceGraph` (`symbolsByFileAndLine`, ESM stripping, `@/` sub-package resolution, Python `..` path resolution), `analyzeCodeSnapshotPair({ contextFiles })`, and read-only `git/trees` reverse-context fetching (`GITHUB_MAX_CONTEXT_FILES = 8`) in `GitHubClient` | Verified in `diff-and-impact.test.ts` (ESM + JSX + Python `.tax` + `contextFiles` = `affectedModulesCount: 2`), `github.test.ts` (`git/trees` context), and live `expressjs/express#7599` (`8` unchanged context files fetched) |
| 6 | Missing regression test recommendations | Pipeline only populated `regressionTests` when Gemini succeeded, and `EngineeringReportPanel` hid the section if `aiStatus !== 'completed'` | Created `src/engines/test-recommendations/index.ts`, integrated deterministic grounded test generation into `pipeline.ts` and `validateReportEvidence`, and updated `engineering-report.tsx` to render verified suggestions regardless of AI availability | Verified in `security-and-osv.test.ts`, `diff-and-impact.test.ts`, `layout-and-pages.test.tsx`, and live offline/online API calls |
| 7 | Gemini unavailable (`gemini-2.5-flash` deprecated + invalid `GEMINI_MODEL` in `.env.example` + missing Vercel env vars) | Local `.env.example` held invalid `GEMINI_MODEL= Hydrogen` and real keys; Vercel lacked `GEMINI_API_KEY`, `GEMINI_MODEL`, `GITHUB_TOKEN`; `models.get` didn't catch 404 retired inference on `gemini-2.5-flash`; `GeminiClient` lacked code-fence stripping and transient `503` retry | Migrated secrets to gitignored `.env.local`, restored clean `.env.example`, verified live working `gemini-3.5-flash-lite` (JSON schema `< 1s`), added `generateContent` micro-probe on live connectivity check, code-fence stripping, and 1x retry on HTTP 500/502/503 (`gemini.test.ts` tested) | Verified live via `GET /api/selfcheck?verify=live` (`passed`), `verify=e2e` (`passed`), `/api/analyze/demo`, `/api/analyze/upload`, `/api/analyze/github` (`aiStatus: "completed"`) |
| 8 | Suppressed `medium` confidence when non-code files existed | `report-generator/index.ts` only filtered `languageId !== 'manifest'`, letting `.md`/`.css`/`.yaml` downgrade `overallConfidence` | Shared `NON_CODE_LANGUAGE_IDS` so pure non-code docs/styles/configs do not downgrade `deep_ast` executable source confidence (while unknown/partial/unavailable states remain `medium`/`low`) | Verified in `diff-and-impact.test.ts` and live `/api/analyze/upload` (`overallConfidence: "high"` with TS + Markdown + CSS + manifests) |

---

## 2. Verification & Test Evidence

### Automated Static Checks & Offline Test Suite
- **ESLint (`npm run lint`):** Passed (`eslint .` — 0 errors, 0 warnings)
- **TypeScript Strict (`npx tsc --noEmit`):** Passed (`strict: true`, `noUncheckedIndexedAccess: true` — 0 errors)
- **Vitest (`npm run test`):** Passed **90/90 tests across 17 test files** (0 failed, 0 skipped, duration `4.94s`)
- **Production Build (`npm run build`):** Passed (`next build --webpack` — all 11 App Router routes compiled cleanly)
- **Client Bundle Secret Scan (`.next/static`):** Scanned all **35** static client chunks; **0** API keys, tokens, secret patterns, or `process.env.GEMINI_API_KEY` / `GITHUB_TOKEN` reads found
- **Dependency Vulnerability Audit (`npm audit --omit=dev`):** **0** vulnerabilities

### Live Local Production Runtime Verification (`next start` with `.env.local`)
All live checks ran against compiled production output on Node `v26.13.1` with real Google Gemini (`gemini-3.5-flash-lite`), real GitHub REST API, and real OSV.dev:
- `GET /api/health` -> `200 OK` (`geminiConfigured: true`, `geminiKeyConfigured: true`, `geminiModelConfigured: true`, `osvEnabled: true`, `githubTokenConfigured: true`, `3ms`)
- SSR routes `/`, `/dashboard`, `/analyze`, `/selfcheck` -> All `200 OK`, skip link present, zero credential substrings
- `GET /api/languages` -> `200 OK`, all `21` language & non-code entries conform to Zod schema
- `GET /api/selfcheck?verify=live` -> `200 OK`, all 6 `B. Security` checks `passed`
- `GET /api/selfcheck?verify=e2e` -> `200 OK`, all 4 `D. Testing` checks `passed` (`octocat/Hello-World#1` + Gemini JSON schema + Evidence Validator grounding)
- `POST /api/analyze/demo` (`includeAiExplanation: true`) -> `200 OK`, `aiStatus: "completed"`, `affectedModules: 2`, `depStatus: "complete"`, `vulnCount: 9`, `regressionTests: 12`, `totalMs: 4471.13ms`
- `POST /api/analyze/upload` (mixed TS + Markdown w/ TS fence + CSS + `package-lock.json` + `pyproject.toml`) -> `200 OK`, `overallConfidence: "high"`, `aiStatus: "completed"`, `manifestsScanned: ["package-lock.json", "pyproject.toml"]`, `vulnCount: 8`, `regressionTests: 4`, `limitations: []`
- `POST /api/analyze/github` (`https://github.com/vercel/ai/pull/25985`) -> `200 OK`, **`29/29` PR files analyzed** (`0` omitted), `manifestsScanned: 10`, `depStatus: "complete"`, `vulnCount: 48`, `aiStatus: "completed"`, `regressionTests: 2`, `limitations: []`, `totalMs: 6154.97ms`
- `POST /api/analyze/github` (`https://github.com/expressjs/express/pull/7599`) -> `200 OK`, `diffFilesCount: 5`, fetched `8` unchanged reverse-context source files, `aiStatus: "completed"`, `confidence: "high"`, `regressionTests: 5`, `limitations: []`

---

## 3. Quality Score Breakdown (Phase 4 Pre-Deploy Audit)

| Criterion | Weight | Verified Score | Evidence & Honest Deductions |
| :--- | :---: | :---: | :--- |
| Code Quality | 15 | **15.0** | Modular monolith, strict TS (`0` errors, no `any`/`@ts-ignore`), ESLint `0` errors/warnings, shared Zod & helper boundaries |
| Security | 20 | **20.0** | Server-only secrets (`35/35` client chunks clean), `0` runtime `npm audit` vulns, SSRF allowlist + `redirect: 'error'`, zip-slip checks, `<untrusted_repository_data>` isolation + secret redaction pre-AI, zero uploaded code execution |
| Core Functionality | 20 | **20.0** | Unified pipeline across Upload, Dual-Snippet, GitHub PR (paginated to `200` with patch fallback), Demo; `package-lock.json` + `pyproject.toml` OSV lookups; live Gemini reasoning + deterministic regression tests; SelfCheck live & E2E |
| Analysis Accuracy | 15 | **14.5** | `deep_ast` + `TypeChecker` alias/ESM/JSX/barrel resolution + Python relative imports + repo context fetching + honest confidence derivation. **(-0.5)** Progressive adapters beyond TS/JS/Python lack semantic compiler type checkers and monorepo cross-package workspace aliases (`@org/pkg`) require relative/barrel edges |
| Testing & Reliability | 10 | **10.0** | `90/90` Vitest tests across `17` files + live production server verification (`health`, `selfcheck live/e2e`, `demo`, `upload`, `expressjs/express#7599`, `vercel/ai#25985`) + bounded budgets & Gemini HTTP 503 retry |
| UI/UX & Accessibility | 10 | **10.0** | Semantic landmarks, skip link, ARIA tablists/alerts, React Flow graph controls & Inspector + accessible table fallback, stale UI limits fixed, fallback regression test rendering |
| Performance | 5 | **5.0** | Bounded parallel OSV (concurrency `5`, `5s` budget) + GitHub `/contents` (concurrency `4`, `12s` budget) + lockfile pin cap (`120`); `4.47s` demo & `6.15s` 29-file/10-manifest PR |
| Deployment Readiness | 5 | **4.0** | Next.js production build & `.nvmrc` (`26.x`) verified clean, `.env.example` sanitized. **(-1.0 pre-deploy holdback)**: Vercel environment variables (`GEMINI_API_KEY`, `GEMINI_MODEL`, `GITHUB_TOKEN`) and Preview/Production live verification execute in Phase 6–7 (**projected post-deploy score: `99.5 / 100`** once Vercel URL passes live verification) |
| **Pre-Deploy Total** | **100** | **98.5** | **Honest Phase 4 Score: `98.5 / 100` (Target after Phase 6 Vercel verification: `99.5 / 100`)** |

---

## 4. Remaining Honest Limitations & Deployment Blockers Before Phase 6

1. **Vercel Environment Variables & Deployment (Phase 6):** Remote Vercel project `changeimpact-ai` (`prj_dEiLTHANaZAWhVZqsNPwQHVRdvQ3`) currently lacks `GEMINI_API_KEY`, `GEMINI_MODEL`, and `GITHUB_TOKEN` (and has a legacy `Gemini` key) until Phase 6 sets them, deploys Preview, verifies routes via Vercel protection access, and obtains explicit approval before promoting to Production.
2. **Progressive Semantic Type Depth:** Go, Rust, Java, C/C++, PHP, C#, Kotlin, Swift, Ruby, and Dart remain intentionally rated `partial_structural` or `lexical` without language-server/compiler semantic resolution, matching the transparent Capability Registry contract.
3. **Ephemeral Warm-Instance Caching:** Per-instance TTL caches and rate limiters operate best-effort across warm Next.js serverless invocations.

# API Integration Report — ChangeImpact AI

**Status:** Phase 0/Pre-Phase 1 Integration Discovery & Core Client Implementation  
**Environment Check:** Executed without printing secret values. No `.env*` files exist in the workspace yet; `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GITHUB_TOKEN`, and `GH_TOKEN` are currently **not configured** in the environment.

---

## 1. Summary Matrix

| Provider | Official Documentation | Purpose | Authentication Requirement | Free-Tier Availability | Environment Variable(s) | Implementation Status | Testing Status | Remaining Manual Setup |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Google Gemini API** | https://ai.google.dev/gemini-api/docs & https://googleapis.github.io/js-genai/ | Generate structured JSON change explanations, impact hypotheses, security explanations, and regression test recommendations. | **Required** for live AI reasoning (`GEMINI_API_KEY` and explicit `GEMINI_MODEL`); degrades gracefully to deterministic-only mode when unset. | **Yes** (Google AI Studio Free Tier on eligible models, subject to RPM/TPM/RPD limits; some projects require billing profile verification if `limit: 0` occurs; verify current availability on Gemini API models/deprecations docs). | `GEMINI_API_KEY` (server-only), `GEMINI_MODEL` (required for live calls; no hardcoded default; verify against official Gemini deprecations page) | Implemented in `src/integrations/gemini/client.ts` using official `v1beta/models/{model}:generateContent` structured JSON endpoint (`responseMimeType`, `responseJsonSchema`), timeout, prompt-injection delimiters, and strict response validation. (*Pending Phase 1 code fix:* remove hardcoded `gemini-2.5-flash` fallback and wire `@google/genai` + `zod`.) | **5/5 unit tests passing** (`tests/integrations/gemini.test.ts` via `node --test`: missing-key fallback, prompt-injection escaping, structured JSON parsing, malformed response rejection, error key-leak check, timeout). Live API call **not yet tested** (no key configured). | User must create/copy a `GEMINI_API_KEY` from Google AI Studio (`https://aistudio.google.com/apikey`) and set a supported `GEMINI_MODEL` in `.env.local` and Vercel env vars. |
| **GitHub REST API** | https://docs.github.com/en/rest | Read-only retrieval of public PR metadata, changed files list, and base/head file contents. | **Optional** for public repos in general, **required (`GITHUB_TOKEN`) for reliable live demos** (single PR consumes `2 + 2N` calls vs. `60 req/hr` unauth limit). | **Yes** (60 req/hr unauthenticated per IP; 5,000 req/hr authenticated with a free PAT). | `GITHUB_TOKEN` (required for live demos; server-only) | Implemented in `src/integrations/github/client.ts` using `https://api.github.com` (`X-GitHub-Api-Version: 2022-11-28`), strict SSRF PR URL parser (rejecting `.`/`..` segments), `encodeURIComponent` on owner/repo/PR file path segments, `redirect: 'error'`, 512 KB cap, rate-limit header extraction, and timeout. (*Pending Phase 1 code fix:* unify `DEFAULT_MAX_FILES` from `30` to `<= 15`.) | **5/5 unit tests passing** (`tests/integrations/github.test.ts` via `node --test`: valid URL & SSRF blocking, PR + base/head Base64 decode, path-traversal rejection, 403 rate-limit handling without token leakage). Live PR fetch **not tested**. | Add a read-only `GITHUB_TOKEN` to `.env.local` and Vercel env vars for demos (since 1 PR with `N = 15` files uses up to `2 + 2(15) = 32` requests). |
| **OSV.dev API** | https://google.github.io/osv.dev/api/ | Batch dependency vulnerability lookup (`POST /v1/querybatch`) and CVE/GHSA detail lookup (`GET /v1/vulns/{id}`). | **None required**. | **Yes** (completely free public API; no hard rate limit documented; max 1,000 queries per batch; 32 MiB HTTP/1.1 response cap). | `OSV_API_BASE_URL` (optional, defaults to `https://api.osv.dev`) | Implemented in `src/integrations/osv/client.ts` with batch chunking, detail enrichment, best-effort per-instance in-memory TTL cache, HTTPS enforcement, timeout, and strict schema validation. | **4/4 unit tests passing** (`tests/integrations/osv.test.ts` via `node --test`: batch + detail validation & caching, malformed response rejection, timeout, non-HTTPS rejection). Live API call **not tested**. | None required (works out of the box with no credentials). |

---

## 2. Detailed Notes per Integration

### A. Google Gemini API
- **Official Endpoint & SDK:** Official SDK is `@google/genai` (replaces deprecated `@google/generative-ai`), calling `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`.
- **Model Selection & Deprecations:** Models must **not** rely on a hardcoded default; configure `GEMINI_MODEL` explicitly via environment variable and verify model availability against the current Google Gemini API models & deprecations page (`https://ai.google.dev/gemini-api/docs/models` and deprecations docs) before deployment.
- **Quotas & Privacy Considerations:** Free-tier requests are governed by RPM, TPM, and RPD limits (resetting midnight PT), and Free Tier data may be reviewed by Google for product improvement. Accordingly, ChangeImpact AI **always redacts secrets before constructing Gemini prompts** and isolates untrusted repo text inside `<untrusted_repository_data>` tags.
- **Safety Controls Implemented:** `x-goog-api-key` sent only from server code; error messages never echo the key; `AbortController` timeout (`18s` default); JSON schema enforced both in request (`responseJsonSchema`) and client-side runtime validation.

### B. GitHub REST API
- **Official Endpoints Used (Strictly Read-Only `GET`):**
  - `GET /repos/{owner}/{repo}/pulls/{pull_number}`
  - `GET /repos/{owner}/{repo}/pulls/{pull_number}/files?per_page=100` (paginated up to `GITHUB_MAX_PR_PAGES = 3`)
  - `GET /repos/{owner}/{repo}/contents/{path}?ref={sha}`
  - `GET /repos/{owner}/{repo}/git/trees/{head_sha}?recursive=1` (bounded optional context lookup when authenticated)
- **Call Budget & Quotas:** Each PR analysis paginates `/files` up to `200` files, prioritizes manifests/source files for full `/contents` retrieval (`40` authenticated / `15` unauthenticated, concurrency `4`, `12s` budget), and falls back to PR unified diff `patch` extraction for remaining files so zero changed files are silently omitted. **`GITHUB_TOKEN` is required for reliable live demos** (raising the quota from **60 req/hr** unauthenticated to **5,000 req/hr**). The `/contents` JSON endpoint omits Base64 `content` for files `> 1 MB`, safely handled by our **512 KB per-file cap** + patch fallback.
- **Caching, Timeouts & Resilience:** Module-level lazily created `getSharedGitHubClient()` caches PR snapshots (60s short TTL) and immutable commit-SHA file contents (10m TTL, bounded LRU cap of 200 entries) plus coalesces identical in-flight PR requests. Request timeouts (`10s`) cover both HTTP headers and JSON body reads. Controlled retries with exponential backoff (max 2 retries, 5s wait cap) honor `Retry-After` and `X-RateLimit-Reset` headers and fail fast on long hourly resets, returning distinct `GITHUB_AUTH_ERROR` (401 invalid/expired token), `GITHUB_FORBIDDEN` (403 insufficient permissions), `GITHUB_RATE_LIMITED` (429 primary quota), and `GITHUB_SECONDARY_RATE_LIMITED` (429 abuse/secondary limits) with `meta.githubRateLimit` quota/reset details.
- **Safety Controls Implemented:** Server-only `GITHUB_TOKEN` (`Authorization: Bearer`), error/log token redaction, strict SSRF validator allowing only `https://github.com/<owner>/<repo>/pull/<number>` (rejecting `.` and `..` segments, private IPs, credentials in URL, non-443 ports), `redirect: 'error'` on `fetch`, path-traversal checks (`.`, `..`, `\0`) and `encodeURIComponent` segment encoding applied to both PR URL segments and returned PR file paths, bounded to `GITHUB_MAX_FILES = 200`.

### C. OSV.dev API
- **Official Endpoints Used:**
  - `POST https://api.osv.dev/v1/querybatch` (up to `1,000` queries/request; returns `{ id, modified }` stubs)
  - `GET https://api.osv.dev/v1/vulns/{id}` (fetches severity, aliases, summary, `affected` `ECOSYSTEM`/`SEMVER` fixed versions, and references)
- **Restrictions:** No authentication required; `32 MiB` response limit over HTTP/1.1.
- **Safety & Efficiency Controls Implemented:** Module-level lazily created shared `OsvClient` with best-effort per-instance in-memory 5-minute TTL cache (survives across requests on a warm instance; serverless instances do not share memory), parallel detail lookups capped at concurrency `5` (`maxDetailLookups = 40`), `5000ms` total OSV step time budget covering both headers and response body reads (`response.json()`), alias deduplication (`aliases` list), package/range-filtered `fixedVersions` (no git commit hashes), and URL protocol filtering (`http:`/`https:` only) on external advisory references. Supported manifests and lockfiles: `package.json`, `package-lock.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml`.

### D. Other Architectural Dependencies (Not External Runtime APIs)
- **Vercel:** Deployment platform configured during Phase 11 (requires setting `GEMINI_API_KEY` and optional `GITHUB_TOKEN` in Vercel Project Environment Variables).
- **TypeScript Compiler API & `web-tree-sitter` (WASM):** Local in-process static parsing libraries installed in Phase 1/3; no external API calls or credentials required.

---

## 3. Verification Evidence

Executed `node --test tests/integrations/osv.test.ts tests/integrations/github.test.ts tests/integrations/gemini.test.ts`:
- **Total Suites:** 4
- **Total Tests:** 14
- **Passed:** 14
- **Failed:** 0
- **Skipped:** 0
- **Note:** Integration tests used injected mock `fetch` transports to deterministically verify request headers, timeouts, SSRF blocks, malformed JSON rejection, caching, and secret non-leakage offline. Live authenticated calls to Gemini and live network calls to OSV/GitHub remain untested until credentials/Phase 8 end-to-end wiring.

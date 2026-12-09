# API Contracts — ChangeImpact AI

All API routes live under `src/app/api/`, validate inputs and outputs with **one shared Zod schema per contract as the single source of truth** (e.g., `src/lib/validation/`), enforce resource limits and best-effort rate limits, and return standardized JSON envelopes.

---

## 1. Common Response & Error Envelope

### Success Envelope
```json
{
  "ok": true,
  "data": { ... },
  "meta": {
    "requestId": "req_01J...",
    "durationMs": 420,
    "stageDurationsMs": {
      "languageDetectionMs": 1.2,
      "parsingMs": 18.4,
      "codeIntelligenceMs": 2.1,
      "diffAnalysisMs": 1.5,
      "impactAnalysisMs": 0.9,
      "securityAnalysisMs": 1.1,
      "dependencyAnalysisMs": 290.0,
      "geminiReasoningMs": 0.1,
      "evidenceValidationMs": 0.4,
      "reportGenerationMs": 0.6
    },
    "githubRateLimit": {
      "limit": 5000,
      "remaining": 4968,
      "resetAt": "2026-12-09T06:24:00.000Z",
      "authenticated": true,
      "cached": false
    }
  }
}
```

### Error Envelope
```json
{
  "ok": false,
  "error": {
    "code": "INVALID_GITHUB_URL",
    "message": "Only public https://github.com/<owner>/<repo>/pull/<number> URLs are supported.",
    "retryable": false
  },
  "meta": {
    "requestId": "req_01J..."
  }
}
```

Standard error codes: `VALIDATION_ERROR`, `FILE_LIMIT_EXCEEDED`, `ARCHIVE_UNSAFE`, `INVALID_GITHUB_URL`, `SSRF_BLOCKED`, `GITHUB_AUTH_ERROR`, `GITHUB_FORBIDDEN`, `GITHUB_RATE_LIMITED`, `GITHUB_SECONDARY_RATE_LIMITED`, `GITHUB_NOT_FOUND`, `RATE_LIMITED`, `ANALYSIS_TIMEOUT`, `INTERNAL_ERROR`.

---

## 2. `GET /api/health`

Verifies server liveness and non-sensitive configuration availability.

**Response `200 OK`:**
```json
{
  "ok": true,
  "data": {
    "status": "healthy",
    "version": "0.1.0",
    "timestamp": "2026-12-09T05:24:00.000Z",
    "capabilities": {
      "geminiConfigured": true,
      "osvEnabled": true,
      "githubTokenConfigured": false
    }
  }
}
```

---

## 3. `GET /api/languages`

Returns the transparent **Language Capability Registry** so UI and clients know exact per-language support. Driven by a single shared Zod schema (`LanguageCapabilitiesSchema`). Note: per-file runtime `capabilityTier` in analysis reports may downgrade if a parser falls back (e.g., syntax-only JS/TS without `ts.Program` + `TypeChecker`, or Python fallback).

**Response `200 OK`:**
```json
{
  "ok": true,
  "data": {
    "languages": [
      {
        "languageId": "typescript",
        "displayName": "TypeScript",
        "tier": "deep_ast",
        "extensions": [".ts", ".tsx", ".mts", ".cts"],
        "detection": true,
        "syntaxParsing": "full_ast",
        "functionExtraction": true,
        "classExtraction": true,
        "importExtraction": true,
        "dependencyMapping": true,
        "callRelationshipAnalysis": "ast_call_graph",
        "changeImpactAnalysis": "symbol_and_graph",
        "securityRules": "language_rules_and_secrets",
        "testRecommendations": true,
        "parserBackend": "typescript-compiler-api",
        "limitations": [
          "Full ast_call_graph requires ts.Program + TypeChecker; syntax-only fallback degrades unresolved cross-file calls."
        ]
      },
      {
        "languageId": "python",
        "displayName": "Python",
        "tier": "partial_structural",
        "extensions": [".py", ".pyw"],
        "detection": true,
        "syntaxParsing": "partial_structural",
        "functionExtraction": true,
        "classExtraction": true,
        "importExtraction": true,
        "dependencyMapping": true,
        "callRelationshipAnalysis": "heuristic",
        "changeImpactAnalysis": "file_level_heuristic",
        "securityRules": "language_rules_and_secrets",
        "testRecommendations": true,
        "parserBackend": "web-tree-sitter-wasm",
        "limitations": [
          "MVP provides partial_structural extraction; dynamic imports and runtime dispatch are not resolved."
        ]
      }
    ]
  }
}
```

---

## 4. `POST /api/analyze/upload`

Analyzes uploaded old & new code versions (including optional dual-snippet comparison mode once enabled). Accepts `multipart/form-data` (files or `.zip` archives) or structured JSON file arrays (capped at **4 MB** request body to stay safely under Vercel's 4.5 MB serverless limit).

### Request (JSON mode or Multipart form fields)
- `projectName`: `string` (optional, max 100 chars)
- `inputMode`: `"upload" | "snippet"` (optional, default `"upload"` — both normalize to canonical `CodeSnapshotPair` and share the exact same pipeline)
- `beforeFiles` / `beforeArchive`: array of `{ path, content }` or `.zip` file
- `afterFiles` / `afterArchive`: array of `{ path, content }` or `.zip` file
- `includeAiExplanation`: `boolean` (default `true`; falls back cleanly if Gemini unavailable or `GEMINI_MODEL` unset)

### Limits Enforced
- Max request body: `4 MB` (Vercel default serverless payload limit is `4.5 MB`)
- Max uncompressed archive: `25 MB`
- Max files per snapshot: `200`
- Max individual file size: `512 KB`
- Rate limiting & OSV caching: **best-effort per warm serverless instance** (not globally consistent across cold starts)

### Response `200 OK` (`EngineeringImpactReport`)
```json
{
  "ok": true,
  "data": {
    "reportId": "rep_...",
    "sourceType": "upload",
    "projectName": "auth-service",
    "generatedAt": "2026-12-09T05:25:00.000Z",
    "executiveSummary": {
      "headline": "...",
      "overallRiskLevel": "high",
      "riskScore": 74,
      "scoreCaveats": [],
      "summaryText": "...",
      "aiStatus": "completed"
    },
    "languages": {
      "detected": [
        { "languageId": "typescript", "fileCount": 4, "tier": "deep_ast", "confidence": 0.98 }
      ],
      "limitations": []
    },
    "diff": {
      "files": [
        {
          "path": "src/auth/verify.ts",
          "status": "modified",
          "languageId": "typescript",
          "capabilityTier": "deep_ast",
          "addedLines": 14,
          "removedLines": 6,
          "hunks": [
            {
              "oldStart": 10,
              "oldLines": 6,
              "newStart": 10,
              "newLines": 14,
              "lines": ["-  return legacyVerify(token);", "+  return strictVerify(token, clockSkewSec);"]
            }
          ],
          "changedFunctions": ["verifySessionToken"],
          "changedClasses": [],
          "modifiedImports": ["jsonwebtoken"]
        }
      ]
    },
    "impact": {
      "nodes": [
        {
          "id": "fn:src/auth/verify.ts:verifySessionToken",
          "label": "verifySessionToken",
          "filePath": "src/auth/verify.ts",
          "kind": "function",
          "impactState": "changed",
          "source": "deterministic",
          "confidence": 1.0
        }
      ],
      "edges": [
        {
          "id": "edge_1",
          "sourceId": "fn:src/api/orders.ts:createOrder",
          "targetId": "fn:src/auth/verify.ts:verifySessionToken",
          "relation": "calls",
          "source": "deterministic",
          "confidence": 0.95
        }
      ],
      "affectedModulesCount": 3
    },
    "security": {
      "secretsRedactedCount": 1,
      "findings": [
        {
          "id": "sec_1",
          "category": "secret_exposure",
          "severity": "critical",
          "title": "Potential hardcoded API key detected",
          "filePath": "src/config/keys.ts",
          "line": 12,
          "evidence": "const STRIPE_KEY = \"sk_live_[REDACTED:stripe:4f2a]\";",
          "remediation": "Move credential to server-side environment variables and rotate the exposed key.",
          "confidence": 0.96,
          "source": "deterministic",
          "verificationStatus": "verified"
        }
      ]
    },
    "dependencies": {
      "status": "complete",
      "versionBasis": "Declared manifest version ranges (lower-bound extraction from package.json, requirements.txt, go.mod, Cargo.toml), not resolved lockfile pins.",
      "manifestsScanned": ["package.json"],
      "vulnerabilities": [
        {
          "packageName": "lodash",
          "ecosystem": "npm",
          "version": "4.17.20",
          "osvId": "GHSA-35jh-r3h4-6jhm",
          "aliases": ["CVE-2021-23337"],
          "severity": "high",
          "summary": "Command Injection in lodash",
          "fixedVersions": ["4.17.21"],
          "filePath": "package.json"
        }
      ]
    },
    "aiReasoning": {
      "status": "completed",
      "changeExplanation": "...",
      "impactExplanations": [],
      "riskHypotheses": [],
      "regressionTests": [
        {
          "id": "test_1",
          "title": "Verify expired JWT rejection in createOrder",
          "targetFile": "src/api/orders.ts",
          "targetSymbol": "createOrder",
          "priority": "high",
          "rationale": "...",
          "executionStatus": "recommended_not_executed",
          "verificationStatus": "verified"
        }
      ],
      "improvements": []
    },
    "confidenceAndLimitations": {
      "overallConfidence": "high",
      "informationalNotes": [
        "Checked 1 manifest/lockfile(s) (package.json) against OSV.dev."
      ],
      "limitations": [],
      "unverifiedFindingsRejected": 0
    },
    "recommendedActions": []
  }
}
```

---

## 5. `POST /api/analyze/github`

Analyzes a public GitHub Pull Request using the exact same core pipeline.

### Request Body
```json
{
  "prUrl": "https://github.com/owner/repo/pull/123",
  "includeAiExplanation": true
}
```

### Validation Rules & Call Budget
- Strict URL validation: `https:` only, exact host `github.com`, no credentials, path `/<owner>/<repo>/pull/<number>`, explicitly **rejects `.` and `..` segments** in owner/repo, and applies `encodeURIComponent` to all owner/repo/ref/file path segments.
- PR file paths returned by GitHub (`filename`, `previous_filename`) undergo the same traversal validation (reject `.`, `..`, `\0`, leading `/`) and segment-wise `encodeURIComponent` encoding before `/contents/` requests.
- Bounded up to `200` changed PR files (`GITHUB_MAX_PR_PAGES = 3`, `per_page=100`, max `512 KB` per file).
- **Bounded Content Fetching & Patch Fallback:** Prioritizes manifests and source code files for full `/contents` retrieval (`40` files authenticated / `15` unauthenticated, concurrency `4`, `12s` budget); remaining PR files use GitHub's unified diff `patch` reconstruction so zero changed files are silently omitted. When authenticated on small PRs, up to `8` unchanged repository source files are fetched via `git/trees` to resolve downstream callers. **`GITHUB_TOKEN` is required for reliable live demos** vs. the `60 req/hr` unauthenticated IP quota.

### Response
Same `EngineeringImpactReport` schema as `POST /api/analyze/upload` with `sourceType: "github_pr"` and additional `prMetadata` (`owner`, `repo`, `pullNumber`, `title`, `baseSha`, `headSha`).

---

## 6. `POST /api/analyze/demo`

Runs the controlled multi-file demonstration scenario (original vs. modified code) live through the real pipeline—never returning hardcoded report JSON.

### Request Body
```json
{
  "scenarioId": "polyglot-auth-billing-change",
  "includeAiExplanation": true
}
```

### Response
Same `EngineeringImpactReport` schema with `sourceType: "demo_fixture"`.

---

## 7. `GET /api/selfcheck`

Returns real diagnostic status across the six hackathon evaluation criteria by reading a **build-time verification manifest** (generated during CI/build—`/api/selfcheck` does **not** execute tests, `tsc`, or `eslint` at runtime on serverless) combined with live boolean environment-readiness checks and Language Capability Registry metadata.

**Response `200 OK`:**
```json
{
  "ok": true,
  "data": {
    "generatedAt": "2026-12-09T05:25:00.000Z",
    "overallReadiness": "attention_required",
    "criteria": [
      {
        "criterion": "Code Quality",
        "checks": [
          {
            "id": "ts-strict",
            "label": "TypeScript strict compilation",
            "status": "passed",
            "details": "tsconfig strict=true verified",
            "lastCheckedAt": "..."
          }
        ]
      }
    ]
  }
}
```
Allowed check statuses: `"passed" | "failed" | "not_checked" | "needs_attention"`.

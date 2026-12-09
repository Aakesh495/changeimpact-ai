# System Architecture — ChangeImpact AI

**Architecture Pattern:** Modular Monolith (Next.js App Router + TypeScript Strict Mode)  
**Deployment Target:** Vercel (Serverless Node.js Runtime)

---

## 1. Architectural Philosophy

ChangeImpact AI is structured as a **Modular Monolith** with strict separation between:
1. **Presentation Layer (`src/app`, `src/components`)** — Next.js pages, accessible UI components, Monaco diff view, React Flow impact graph, and report views. No business logic or direct external API secrets.
2. **API & Trust Boundary Layer (`src/app/api`)** — Request validation (Zod), rate limiting, size/timeout enforcement, SSRF checks, safe error serialization.
3. **Core Analysis Engines (`src/engines`)** — Pure TypeScript domain modules operating on normalized in-memory snapshots. Zero UI dependencies.
4. **External Integrations (`src/integrations`)** — Isolated clients for Google Gemini, GitHub REST API, and OSV.dev with timeouts, retries/fallbacks, and strict output schemas.
5. **Cross-Cutting Security & Validation (`src/lib`)** — Secret redaction, archive extraction guards, path sanitization, prompt-injection framing, and resource limits.

---

## 2. End-to-End Analysis Pipeline

Both **Upload Code** (files/zip or optional dual-snippet) and **GitHub PR** converge into a single canonical `CodeSnapshotPair` (replacing any legacy references to `AnalysisInputSnapshot`) before entering the shared pipeline:

```
+-----------------------+       +---------------------------+
|   Upload (Files/Zip)  |       |  Public GitHub PR URL     |
|  - Size/count limits  |       |  - SSRF allowlist check   |
|  - Zip-slip/bomb guard|       |  - Read-only REST fetch   |
+-----------+-----------+       +-------------+-------------+
            |                                 |
            +----------------+----------------+
                             v
              [ Normalized CodeSnapshotPair ]
                (beforeFiles[], afterFiles[])
                             |
                             v
        +-----------------------------------------+
        | 1. Language Detection Engine            |
        |    Ext + Content + Syntax + Registry    |
        +--------------------+--------------------+
                             v
        +-----------------------------------------+
        | 2. Parser Manager & Language Adapters   |
        |    TS/JS Compiler AST | Python Adapter  |
        |    Progressive / Fallback Lexical       |
        +--------------------+--------------------+
                             v
        +-----------------------------------------+
        | 3. Code Intelligence Engine             |
        |    Common Code Representation (CCR)     |
        |    Symbols, Imports, Call/Ref Edges     |
        +--------------------+--------------------+
                             v
        +-----------------------------------------+
        | 4. Diff Analyzer                        |
        |    Line Diffs -> Changed Functions,     |
        |    Changed Classes, Modified Imports    |
        +--------------------+--------------------+
                             v
        +-----------------------------------------+
        | 5. Change Impact Analyzer               |
        |    BFS/DFS Graph Traversal              |
        |    Direct + Transitive Affected Nodes   |
        +--------------------+--------------------+
                             v
        +-----------------------------------------+
        | 6. Security & Dependency Analyzers      |
        |    - Secret Scan & Masking              |
        |    - Static Security Rules              |
        |    - Manifest Parse + OSV.dev Batch API |
        +--------------------+--------------------+
                             v
        +-----------------------------------------+
        | 7. Redaction & Prompt Sanitization      |
        |    Mask secrets + untrusted-data framing|
        +--------------------+--------------------+
                             v
        +-----------------------------------------+
        | 8. Gemini Reasoning Engine              |
        |    Structured JSON + Zod Validation     |
        |    (Graceful fallback if unavailable)   |
        +--------------------+--------------------+
                             v
        +-----------------------------------------+
        | 9. Evidence Validator                   |
        |    Verify file paths, line ranges,      |
        |    symbols; tag confirmed vs inferred   |
        +--------------------+--------------------+
                             v
        +-----------------------------------------+
        | 10. Report Generator                    |
        |     Complete EngineeringImpactReport    |
        +-----------------------------------------+
```

---

## 3. Module Responsibilities

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Language Detection** | `src/engines/language-detection/` | Detect file languages via extension, shebang/content signatures, and syntax patterns; compute project-level language breakdown and uncertainty; query the Capability Registry. |
| **Parsers** | `src/engines/parsers/` | Manage `LanguageAdapter` instances; parse source text into AST/CST without executing code; extract functions, classes, methods, imports, exports, and call sites. JS/TS uses `ts.Program` + `ts.TypeChecker` for deterministic `ast_call_graph` (syntax-only fallback lowers file tier); Python uses `partial_structural` (`web-tree-sitter` WASM or deterministic structural fallback) in MVP. Capability tiers are computed per file at runtime. |
| **Code Intelligence** | `src/engines/code-intelligence/` | Normalize adapter outputs into the Common Code Representation (`CCRProject`), resolve module import paths across files, and build directed dependency & call graphs. |
| **Diff Analysis** | `src/engines/diff-analysis/` | Compute unified/hunk diffs between before/after files and map modified line ranges to enclosing functions, classes, and import declarations. |
| **Impact Analysis** | `src/engines/impact-analysis/` | Traverse reverse-dependency and reverse-call edges from changed symbols/files using bounded BFS; produce impact nodes, edges, depth, and confirmed vs. inferred classification. |
| **Security Analysis** | `src/engines/security-analysis/` | Scan for high-entropy & patterned secrets, mask secrets before AI transmission, and evaluate static security rules (AST/pattern-based) with CWE/severity metadata. |
| **Dependency Analysis** | `src/engines/dependency-analysis/` | Parse dependency manifests (`package.json`, `package-lock.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml`, etc.) and correlate with OSV.dev vulnerabilities. |
| **Evidence Validation** | `src/engines/evidence-validation/` | Cross-check all static and AI-generated findings against actual file paths, line counts, and parsed symbol inventories; reject hallucinated paths or label unverified AI hypotheses. |
| **Report Generator** | `src/engines/report-generator/` | Assemble executive summary, metrics, impact graph data, findings, regression test suggestions, limitations, and recommended next actions. |
| **SelfCheck Engine** | `src/engines/selfcheck/` | Read the **build-time verification manifest** (generated during CI/build) combined with live boolean env-presence checks; `/api/selfcheck` cannot execute Vitest, TSC, or ESLint at runtime on serverless. |
| **Gemini Integration** | `src/integrations/gemini/` | Server-side `@google/genai` / official REST client with strict timeouts, redacted context payload, untrusted-code boundary prompts, model configured solely via `GEMINI_MODEL`, and strict schema/Zod validation. |
| **GitHub Integration** | `src/integrations/github/` | Read-only GitHub REST API client (`maxFiles <= 15`, budget `2 + 2N` calls) with SSRF validation (rejecting `.`/`..` segments and encoding path segments), PR URL parser, bounded file fetching, and graceful rate-limit error mapping. |
| **OSV Integration** | `src/integrations/osv/` | Bounded batch client for `https://api.osv.dev/v1/querybatch` with best-effort per-instance in-memory TTL caching (not globally shared on serverless) and timeout handling. |

---

## 4. Common Code Representation (CCR) Design

To ensure language independence, all parsers emit a unified `ParsedFile` structure:

- **File Identity:** `path`, `languageId`, `confidence`, `capabilityTier` (computed **per file at runtime**—fallback parsing lowers that file's reported `capabilityTier`)
- **Symbols (`CodeSymbol[]`):** `id`, `name`, `kind` (`function | class | method | variable | interface | type`), `startLine`, `endLine`, `signature`, `exported`, `parentSymbolId`
- **Imports (`ImportRef[]`):** `source`, `resolvedPath?`, `specifiers[]`, `line`
- **Calls / References (`CallRef[]`):** `callerSymbolId`, `calleeName`, `line`, `resolvedTargetId?`
- **Diagnostics / Limitations:** `parseStatus` (`parsed | partial | unsupported`), `limitations[]`

Downstream engines (**Diff Analyzer**, **Impact Analyzer**, **Report Generator**) operate solely on CCR types—never on language-specific AST nodes.

---

## 5. Development Conventions

1. **TypeScript Strictness:** `strict: true`, `noUncheckedIndexedAccess: true`, explicit return types on public engine functions.
2. **Error Handling:** Use typed `AppError` / result objects (`code`, `message`, `httpStatus`, `safeDetails`). Never leak stack traces or internal env values to API responses.
3. **Validation:** Every API input, uploaded archive entry, GitHub response, OSV response, and Gemini JSON output is parsed via **Zod** (with one shared Zod schema per contract as the single source of truth).
4. **No Side Effects or Implicit Persistence:** All uploaded files remain in server memory buffers for the request lifecycle only and are never written to disk or executed. On the client, reports live strictly in in-memory React application state—never automatically persisted to `localStorage` or `sessionStorage`. Any future persistence feature must be explicit, user-initiated, and privacy-conscious.
5. **Serverless Best-Effort Limits & Caches:** In-memory rate limiters and OSV TTL caches are best-effort per warm Vercel serverless instance and do not share state across cold starts or concurrent instances.
6. **Deterministic Testing:** Engines must be pure functions (or accept injected integration clients) so unit/integration tests run offline without requiring live Gemini or GitHub credentials.

---

## 6. Complete Root-Level Project Structure

```text
changeimpact-ai/
├── docs/                                  # [Phase 0] Architecture, PRD, Threat Model, Specs
│   ├── PRD.md                             # [Phase 0]
│   ├── ARCHITECTURE.md                    # [Phase 0]
│   ├── THREAT-MODEL.md                    # [Phase 0]
│   ├── LANGUAGE-CAPABILITIES.md           # [Phase 0]
│   ├── API-CONTRACTS.md                   # [Phase 0]
│   ├── API-INTEGRATIONS.md                # [Pre-Phase 1 Built]
│   ├── DEVELOPMENT-ROADMAP.md             # [Phase 0]
│   └── EVALUATION-MAPPING.md              # [Phase 0]
├── src/
│   ├── app/
│   │   ├── globals.css                    # [Phase 1] Dark futuristic theme tokens & Tailwind
│   │   ├── layout.tsx                     # [Phase 1] Root layout, fonts, accessible nav landmark
│   │   ├── page.tsx                       # [Phase 1 shell -> Phase 9 full] Landing page
│   │   ├── dashboard/page.tsx             # [Phase 1 shell -> Phase 9 full] Launcher & overview
│   │   ├── analyze/page.tsx               # [Phase 1 shell -> Phase 9 full] Analysis workspace
│   │   ├── selfcheck/page.tsx             # [Phase 1 shell -> Phase 9 full] SelfCheck dashboard
│   │   └── api/
│   │       ├── health/route.ts            # [Phase 1] System health & env presence endpoint
│   │       ├── languages/route.ts         # [Phase 2] Capability registry endpoint
│   │       ├── analyze/
│   │       │   ├── upload/route.ts        # [Phase 8] Files/zip upload + snippet payload
│   │       │   ├── github/route.ts        # [Phase 8] Read-only public GitHub PR analysis
│   │       │   └── demo/route.ts          # [Phase 8] Controlled demo fixture pipeline
│   │       └── selfcheck/route.ts         # [Phase 9] Build-time manifest + env presence check
│   ├── components/
│   │   ├── ui/                            # [Phase 1] Base shadcn/ui accessible primitives
│   │   ├── layout/                        # [Phase 1] Navbar, Footer, Theme/App shell
│   │   ├── landing/                       # [Phase 9] Hero, animated pipeline, language showcase
│   │   ├── upload/                        # [Phase 9] Upload dropzone & optional dual-snippet mode
│   │   ├── github/                        # [Phase 9] Public PR URL input & validation UI
│   │   ├── code-editor/                   # [Phase 9] Monaco diff viewer & file explorer
│   │   ├── impact/                        # [Phase 9] React Flow graph + accessible table
│   │   ├── security/                      # [Phase 9] Findings, masked secrets, OSV table
│   │   ├── reports/                       # [Phase 9] Engineering report & safe export view
│   │   └── selfcheck/                     # [Phase 9] Criteria status & evidence view
│   ├── engines/
│   │   ├── language-detection/            # [Phase 2] Detector + Capability Registry
│   │   ├── parsers/                       # [Phase 3] ParserManager + TS/JS, Python, Fallback
│   │   ├── code-intelligence/             # [Phase 4] CCR builder, import/call graphs
│   │   ├── diff-analysis/                 # [Phase 5] Line hunks & changed symbol mapping
│   │   ├── impact-analysis/               # [Phase 5] Bounded BFS impact traversal
│   │   ├── security-analysis/             # [Phase 6] Secret scanner/redactor + static rules
│   │   ├── dependency-analysis/           # [Phase 6] Manifest parsers + OSV correlation
│   │   ├── evidence-validation/           # [Phase 7] Claim/path/line verifier
│   │   ├── report-generator/              # [Phase 7] EngineeringImpactReport assembler
│   │   ├── selfcheck/                     # [Phase 9] Criteria & verification collector
│   │   └── pipeline.ts                    # [Phase 7] Single unified pipeline orchestrator
│   ├── integrations/
│   │   ├── osv/                           # [Pre-Phase 1 Built] OSV.dev batch client (Zod/SDK alignment in Phase 1/6)
│   │   ├── gemini/                        # [Pre-Phase 1 Built] Server-only Gemini client (@google/genai + Zod in Phase 1/7)
│   │   └── github/                        # [Pre-Phase 1 Built] Read-only GitHub REST client (Phase 1/8 alignment)
│   ├── lib/
│   │   ├── limits/                        # [Phase 1] File/size/timeout & rate limits
│   │   ├── validation/                    # [Phase 1] AppError, Zod envelopes, health schema
│   │   ├── security/                      # [Phase 6] SSRF, path traversal, zip guard, framing
│   │   ├── fixtures/                      # [Phase 8] Controlled demonstration repository
│   │   └── utils/                         # [Phase 1] Shared pure helpers (cn, safe JSON)
│   └── types/
│       └── analysis.ts                    # [Phase 1] Core CCR, API & Report TypeScript types
├── tests/
│   ├── setup.ts                           # [Phase 1] Vitest & Testing Library setup
│   ├── api/health.test.ts                 # [Phase 1] Initial health & contract tests
│   ├── languages/                         # [Phase 2] Detection & registry tests
│   ├── parsers/                           # [Phase 3] AST extraction fixture tests
│   ├── impact/                            # [Phase 4-5] CCR, diff, impact traversal tests
│   ├── security/                          # [Phase 6] Secret redaction, SSRF, zip, rule tests
│   ├── integrations/                      # [Pre-Phase 1 Built: 3 files, 4 suites, 14 tests; Vitest alignment in Phase 1/7-8]
│   ├── ui/                                # [Phase 9-10] Component & accessibility tests
│   └── fixtures/                          # [Phase 3+] Multi-language & security test repos
├── .env.example                           # [Pre-Phase 1 Built] Required & optional env var template
├── .gitignore                             # [Phase 1] Git ignore rules (secrets, node_modules, .next)
├── eslint.config.mjs                      # [Phase 1] ESLint flat config for Next.js + TS
├── next.config.ts                         # [Phase 1] Next.js config (headers, WASM/tracing prep)
├── package.json                           # [Phase 1] Dependencies & scripts
├── package-lock.json                      # [Phase 1] Locked dependency tree
├── README.md                              # [Phase 1] Setup, features, env, tests, security, deploy
├── tsconfig.json                          # [Phase 1] Strict TypeScript configuration
└── vitest.config.ts                       # [Phase 1] Vitest + React Testing Library config
```

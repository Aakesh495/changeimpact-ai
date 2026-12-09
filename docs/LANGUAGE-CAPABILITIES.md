# Language Capability Specification — ChangeImpact AI

**Core Promise:** *"Any Language. Any Codebase. Understand Every Change."*  
**Honesty Rule:** Never claim deep semantic analysis for languages that only have lexical or diff-only support. Every language adapter declares its exact capabilities in the **Capability Registry**.

---

## 1. Capability Tiers

Every language in the Capability Registry is explicitly classified into one of four honest tiers:

| Tier | Label | What It Actually Performs | What It Does NOT Claim |
| :--- | :--- | :--- | :--- |
| **Deep AST** | `deep_ast` | Full syntax AST parsing, accurate function/class/method/import extraction, cross-file import resolution, intra/inter-file call & reference edges, language-specific static security rules, targeted regression test recommendations. | Whole-program compiler type-checking across external `node_modules`/site-packages or dynamic runtime reflection. |
| **Partial Structural** | `partial_structural` | Syntax/structural extraction (via `web-tree-sitter` WASM or bounded structural parser) for top-level functions, classes/structs, and imports, plus conservative intra-file impact and manifest OSV checks. | Full call-graph resolution, overload/trait dispatch, or language-specific deep taint rules. |
| **Lexical** | `lexical` | Extension/shebang/syntax language detection, line-level diff hunks, regex/entropy secret scanning & redaction, manifest OSV lookup (if applicable), and AI-assisted explanation clearly labeled `heuristic` / `ai_inferred`. | Reliable AST symbol boundaries, import resolution, or deterministic call-graph edges. |
| **Unsupported** | `unsupported` | Unknown/unrecognized text files: UTF-8 line-level diff and secret scanning only, with explicit limitation banner. | Language-aware parsing, symbol extraction, security AST rules, or deterministic impact edges. |

---

## 2. Capability Matrix Schema

Every entry in `src/engines/language-detection/registry.ts` implements:

```ts
export type CapabilityTier =
  | 'deep_ast'
  | 'partial_structural'
  | 'lexical'
  | 'unsupported';

export interface LanguageCapabilities {
  languageId: string;
  displayName: string;
  tier: CapabilityTier;
  extensions: string[];
  detection: boolean;
  syntaxParsing: 'full_ast' | 'partial_structural' | 'none';
  functionExtraction: boolean;
  classExtraction: boolean;
  importExtraction: boolean;
  dependencyMapping: boolean;
  callRelationshipAnalysis: 'ast_call_graph' | 'heuristic' | 'none';
  changeImpactAnalysis: 'symbol_and_graph' | 'file_level_heuristic' | 'diff_only';
  securityRules: 'language_rules_and_secrets' | 'secrets_and_generic_rules' | 'secrets_only';
  testRecommendations: boolean;
  parserBackend: string;
  limitations: string[];
}
```

---

## 3. Complete Per-Language Capability Breakdown

### A. Initial Deep-Analysis Languages (MVP Tier: Deep AST — Conditionally Resolved)

| Language | Extensions | Capability Tier (MVP) | Syntax Parsing | Funcs / Classes | Imports & Dep Map | Call Relationships | Impact Scope | Security Rules | Test Recs | Parser Backend |
| :--- | :--- | :--- | :--- | :---: | :---: | :--- | :--- | :--- | :---: | :--- |
| **TypeScript** | `.ts`, `.tsx`, `.mts`, `.cts` | **Deep AST** (downgrades per file if fallback) | `full_ast` | ✅ | ✅ | `ast_call_graph` (requires `ts.Program` + `TypeChecker`) | `symbol_and_graph` | `language_rules_and_secrets` | ✅ | TypeScript Compiler API |
| **JavaScript** | `.js`, `.jsx`, `.mjs`, `.cjs` | **Deep AST** (downgrades per file if fallback) | `full_ast` | ✅ | ✅ | `ast_call_graph` (requires `ts.Program` + `TypeChecker`) | `symbol_and_graph` | `language_rules_and_secrets` | ✅ | TypeScript Compiler API (`allowJs`) |
| **Python** | `.py`, `.pyw` | **Partial Structural** (MVP) | `partial_structural` | ✅ | ✅ | `heuristic` | `file_level_heuristic` | `language_rules_and_secrets` | ✅ | `web-tree-sitter` WASM / deterministic structural fallback |

> [!NOTE]
> **Per-File Runtime Capability Computation & Downgrades:**
> Capability tiers are computed **per file at runtime**, never merely assumed from file extension:
> - **JS/TS `ast_call_graph` Requirement:** Deterministic cross-file call-graph resolution (`ast_call_graph`) requires `ts.Program` + `ts.TypeChecker`. If a file is parsed in syntax-only mode without `TypeChecker` binding (or encounters parse recovery errors), unresolved cross-file calls degrade to `heuristic` and that file's runtime `capabilityTier` downgrades accordingly.
> - **Python MVP Tier (`partial_structural`):** In the MVP, Python uses `web-tree-sitter` WASM or a deterministic structural fallback (`partial_structural`), extracting functions, classes, imports, and intra-file structural edges without claiming full Python semantic type resolution. If parsing fails on malformed syntax, that file degrades to `lexical`.

### B. Progressive Expansion Languages (MVP vs. Phase 12)

| Language | Extensions | MVP Tier | Phase 12 Target Tier | MVP Capabilities | Explicit MVP Limitations |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Java** | `.java` | **Lexical** (or Partial Structural if WASM loaded) | **Partial Structural** (`web-tree-sitter`) | Detection, line diff, secret scan/redaction, `pom.xml`/`build.gradle` note, AI heuristic | No deterministic Java call graph in MVP |
| **Go** | `.go` | **Lexical** | **Partial Structural** (`web-tree-sitter`) | Detection, line diff, secret scan, `go.mod` OSV lookup, AI heuristic | No deterministic Go symbol/call graph in MVP |
| **Rust** | `.rs` | **Lexical** | **Partial Structural** (`web-tree-sitter`) | Detection, line diff, secret scan, `Cargo.toml` OSV lookup, AI heuristic | No macro expansion or trait call graph in MVP |
| **C** | `.c`, `.h` | **Lexical** | **Partial Structural** | Detection (with `.h` C/C++ disambiguation), line diff, secret scan, AI heuristic | No preprocessor/header macro expansion |
| **C++** | `.cpp`, `.cc`, `.cxx`, `.hpp` | **Lexical** | **Partial Structural** | Detection, line diff, secret scan, AI heuristic | No template/header AST resolution |
| **PHP** | `.php` | **Lexical** | **Partial Structural** | Detection, line diff, secret scan, `composer.json` OSV lookup, AI heuristic | No PHP AST call graph in MVP |
| **C#** | `.cs` | **Lexical** | **Partial Structural** | Detection, line diff, secret scan, AI heuristic | No Roslyn semantic model in MVP |
| **Kotlin** | `.kt`, `.kts` | **Lexical** | **Lexical / Partial** | Detection, line diff, secret scan, AI heuristic | Diff + secret analysis only |
| **Swift** | `.swift` | **Lexical** | **Lexical / Partial** | Detection, line diff, secret scan, AI heuristic | Diff + secret analysis only |
| **Ruby** | `.rb` | **Lexical** | **Lexical / Partial** | Detection, line diff, secret scan, AI heuristic | Diff + secret analysis only |
| **Dart** | `.dart` | **Lexical** | **Lexical / Partial** | Detection, line diff, secret scan, `pubspec.yaml` OSV lookup, AI heuristic | Diff + secret analysis only |

### C. Unsupported / Unknown & Binary Files

| Category | Capability Tier | Behavior |
| :--- | :--- | :--- |
| **Unknown Text Extension** (e.g., `.xyz`, extensionless unrecognized text) | **Unsupported** | Line diff + secret scanning/redaction only; `syntaxParsing: "none"`, `changeImpactAnalysis: "diff_only"`; explicit limitation emitted in report. |
| **Binary / Oversized Files** | **Unsupported (Skipped)** | Safely skipped with size/binary reason recorded in report limitations; never parsed or sent to Gemini. |
| **Documentation / Styles / Config / Markup** (`.md`, `.css`, `.json`, `.yaml`, `.html`, `.sh`, etc.) | **Lexical** | Cleanly separated from programming ASTs so embedded code blocks never trigger false TypeScript/JS syntax errors; receives line diff + secret scanning. |
| **Package Manifests & Lockfiles** (`package.json`, `package-lock.json`, `requirements.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml`) | **Manifest Intelligence** | Parsed for package ecosystem + resolved pins (`package-lock.json`) / lower-bound constraints and queried against **OSV.dev**. |

---

## 4. Multi-Signal Language Detection Strategy

1. **Extension Mapping:** Primary lookup via lowercase file extension and special filenames (`Dockerfile`, `Makefile`, `requirements.txt`, `package.json`).
2. **Content & Shebang Inspection:** Checks `#!/usr/bin/env python3`, `#!/usr/bin/env node`, `<?php`, etc., especially when extensions are missing or ambiguous (`.h` C vs. C++).
3. **Syntax & Version Heuristics:** Detects signals such as Python 3 type hints/f-strings, TypeScript type annotations/interfaces, ES Modules (`import/export`) vs. CommonJS (`require/module.exports`), JSX/TSX syntax.
4. **Confidence & Uncertainty Reporting:**
   - `0.95 – 1.00`: Extension + syntax signals match.
   - `0.70 – 0.94`: Extension match only, or content-only match without extension.
   - `< 0.70`: Ambiguous / unknown; flagged with explicit uncertainty in the report.
5. **Multi-Language Repository Summary:** Computes file counts, line counts, and capability coverage breakdown across all detected languages in a single analysis.

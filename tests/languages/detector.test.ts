import { describe, expect, it } from 'vitest';
import { detectLanguage, summarizeProjectLanguages } from '@/engines/language-detection/detector';
import {
  downgradeCapabilityTier,
  getLanguageCapabilities,
} from '@/engines/language-detection/registry';

describe('Language Detection Engine & Capability Registry', () => {
  it('detects TypeScript, JavaScript, and Python with high confidence and version hints', () => {
    const ts = detectLanguage(
      'src/auth/verify.ts',
      'export interface User { id: string }\nexport function verify(u: User): boolean { return true; }',
    );
    expect(ts.languageId).toBe('typescript');
    expect(ts.tier).toBe('deep_ast');
    expect(ts.confidence).toBeGreaterThanOrEqual(0.95);

    const js = detectLanguage(
      'src/legacy.js',
      'const jwt = require("jsonwebtoken");\nmodule.exports = { verify: () => true };',
    );
    expect(js.languageId).toBe('javascript');
    expect(js.versionHint).toBe('CommonJS');

    const py = detectLanguage(
      'worker/tasks.py',
      '#!/usr/bin/env python3\ndef process_order(order_id: str) -> bool:\n    return True\n',
    );
    expect(py.languageId).toBe('python');
    expect(py.tier).toBe('partial_structural');
    expect(py.versionHint).toBe('Python 3');
  });

  it('detects progressive languages and disambiguates .h C vs C++ headers', () => {
    const go = detectLanguage('cmd/main.go', 'package main\nfunc main() {}');
    expect(go.languageId).toBe('go');
    expect(go.tier).toBe('partial_structural');

    const rust = detectLanguage('src/lib.rs', 'use std::fmt;\npub fn run() {}');
    expect(rust.languageId).toBe('rust');
    expect(rust.tier).toBe('partial_structural');

    const java = detectLanguage('App.java', 'public class App {}');
    expect(java.languageId).toBe('java');

    const cppHeader = detectLanguage('include/vec.h', 'namespace math { class Vec {}; }');
    expect(cppHeader.languageId).toBe('cpp');

    const cHeader = detectLanguage('include/util.h', 'int add(int a, int b);');
    expect(cHeader.languageId).toBe('c');

    for (const [path, expected] of [
      ['index.php', 'php'],
      ['Program.cs', 'csharp'],
      ['Main.kt', 'kotlin'],
      ['App.swift', 'swift'],
      ['script.rb', 'ruby'],
      ['main.dart', 'dart'],
    ] as const) {
      expect(detectLanguage(path, '// code').languageId).toBe(expected);
    }
  });

  it('handles content-based detection without extension and flags unknown files as uncertain', () => {
    const pyNoExt = detectLanguage('bin/run_sync', '#!/usr/bin/env python3\nprint("hi")\n');
    expect(pyNoExt.languageId).toBe('python');
    expect(pyNoExt.signals).toContain('shebang:python');

    const unknown = detectLanguage('notes.xyz', 'plain arbitrary notes without code');
    expect(unknown.languageId).toBe('unknown');
    expect(unknown.tier).toBe('unsupported');
    expect(unknown.uncertain).toBe(true);
  });

  it('summarizes multi-language repositories and downgrades tiers monotonically', () => {
    const { summary } = summarizeProjectLanguages([
      { path: 'src/index.ts', content: 'export const a: number = 1;' },
      { path: 'worker/run.py', content: 'def run():\n  pass' },
      { path: 'package.json', content: '{"name": "demo"}' },
    ]);

    expect(summary.isMultiLanguage).toBe(true);
    expect(summary.languages.map((l) => l.languageId)).toContain('typescript');
    expect(summary.languages.map((l) => l.languageId)).toContain('python');
    expect(getLanguageCapabilities('nonexistent').tier).toBe('unsupported');
    expect(downgradeCapabilityTier('deep_ast', 'partial_structural')).toBe('partial_structural');
    expect(downgradeCapabilityTier('lexical', 'deep_ast')).toBe('lexical');
  });

  it('detects extensionless files by syntax/shebang, TS-in-.js mismatch, manifests, and empty inputs', () => {
    expect(detectLanguage('bin/run_node', '#!/usr/bin/env node\nconsole.log(1);').languageId).toBe('javascript');
    expect(detectLanguage('bin/run_ruby', '#!/usr/bin/env ruby\nputs "hi"').languageId).toBe('ruby');
    expect(detectLanguage('web/index', '<?php echo "hi"; ?>').languageId).toBe('php');
    expect(detectLanguage('cmd/app', 'package main\nfunc main() {}').languageId).toBe('go');
    expect(detectLanguage('lib/core', 'use std::io;\npub fn run() -> u32 { 1 }').languageId).toBe('rust');
    expect(detectLanguage('src/Order', 'package com.acme;\npublic class Order {}').languageId).toBe('java');

    const jsWithTsSyntax = detectLanguage(
      'src/typed.js',
      'export interface Bad { id: string; }\nexport function check(x: string): boolean { return true; }',
    );
    expect(jsWithTsSyntax.languageId).toBe('javascript');
    expect(jsWithTsSyntax.signals).toContain('mismatch:ts_syntax_in_js_ext');
    expect(jsWithTsSyntax.uncertain).toBe(true);

    const emptyUnknown = detectLanguage('', '');
    expect(emptyUnknown.languageId).toBe('unknown');
    expect(emptyUnknown.uncertain).toBe(true);

    for (const manifest of ['package-lock.json', 'pyproject.toml', 'go.mod', 'Cargo.toml']) {
      expect(detectLanguage(manifest, '').languageId).toBe('manifest');
    }
  });

  it('classifies markdown, CSS, markup, shell, and config files accurately without TS misclassification', () => {
    const readmeWithTsSnippet = detectLanguage(
      'README.md',
      '# Guide\n```ts\nexport interface User { id: string }\nexport function greet(u: User): string { return u.id; }\n```',
    );
    expect(readmeWithTsSnippet.languageId).toBe('documentation');
    expect(readmeWithTsSnippet.uncertain).toBe(false);
    expect(readmeWithTsSnippet.confidence).toBeGreaterThanOrEqual(0.95);

    expect(detectLanguage('src/styles/globals.css', 'body { color: #fff; }').languageId).toBe('stylesheet');
    expect(detectLanguage('public/index.html', '<!doctype html><html></html>').languageId).toBe('markup');
    expect(detectLanguage('scripts/deploy.sh', '#!/usr/bin/env bash\necho ok').languageId).toBe('shell');
    expect(detectLanguage('tsconfig.json', '{"compilerOptions":{}}').languageId).toBe('config');
    expect(detectLanguage('.gitignore', 'node_modules/\n.env.local').languageId).toBe('config');
    expect(detectLanguage('.env.example', 'GEMINI_MODEL=').languageId).toBe('config');
  });
});

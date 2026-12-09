import { describe, expect, it } from 'vitest';
import { summarizeProjectLanguages } from '@/engines/language-detection/detector';
import { TypeScriptLanguageAdapter } from '@/engines/parsers/adapters/typescript-adapter';
import { ParserManager } from '@/engines/parsers/manager';

describe('ParserManager & Multi-Language Adapters', () => {
  it('parses TypeScript & JavaScript with ts.Program + TypeChecker for deep_ast call resolution', () => {
    const files = [
      {
        path: 'src/auth.ts',
        content: [
          'export class AuthService {',
          '  verify(token: string): boolean {',
          '    return token.length > 10;',
          '  }',
          '}',
          'export function verifyToken(token: string): boolean {',
          '  return token.startsWith("tok_");',
          '}',
        ].join('\n'),
      },
      {
        path: 'src/orders.js',
        content: [
          'import { verifyToken } from "./auth";',
          'export function createOrder(token) {',
          '  return verifyToken(token);',
          '}',
        ].join('\n'),
      },
    ];

    const { perFile } = summarizeProjectLanguages(files);
    const manager = new ParserManager();
    const parsed = manager.parseProjectFiles(files, perFile);

    const auth = parsed.find((p) => p.path === 'src/auth.ts')!;
    expect(auth.capabilityTier).toBe('deep_ast');
    expect(auth.symbols.map((s) => s.name)).toEqual(
      expect.arrayContaining(['AuthService', 'verify', 'verifyToken']),
    );

    const orders = parsed.find((p) => p.path === 'src/orders.js')!;
    expect(orders.capabilityTier).toBe('deep_ast');
    expect(orders.imports[0]?.source).toBe('./auth');
    const verifyCall = orders.calls.find((c) => c.calleeName === 'verifyToken');
    expect(verifyCall?.resolvedTargetId).toBeDefined();
  });

  it('downgrades TypeScript/JS capabilityTier per file when parsed without TypeChecker', () => {
    const file = {
      path: 'src/lonely.ts',
      content: 'export function ping() { return pong(); }',
    };
    const { perFile } = summarizeProjectLanguages([file]);
    const adapter = new TypeScriptLanguageAdapter();
    const parsed = adapter.parse(file, perFile.get(file.path)!);

    expect(parsed.capabilityTier).toBe('partial_structural');
    expect(parsed.limitations.some((l) => l.includes('TypeChecker'))).toBe(true);
  });

  it('parses Python as partial_structural and downgrades malformed Python to lexical', () => {
    const files = [
      {
        path: 'billing/worker.py',
        content: [
          'from billing.tax import calc_tax',
          'class InvoiceWorker:',
          '    def run(self, amount: float) -> float:',
          '        return calc_tax(amount)',
          '',
          'def healthcheck():',
          '    return True',
        ].join('\n'),
      },
      {
        path: 'billing/broken.py',
        content: 'def oops(:\n    return ((((',
      },
    ];

    const { perFile } = summarizeProjectLanguages(files);
    const parsed = new ParserManager().parseProjectFiles(files, perFile);

    const worker = parsed.find((p) => p.path === 'billing/worker.py')!;
    expect(worker.capabilityTier).toBe('partial_structural');
    expect(worker.imports[0]?.source).toBe('billing.tax');
    expect(worker.symbols.map((s) => s.name)).toEqual(
      expect.arrayContaining(['InvoiceWorker', 'run', 'healthcheck']),
    );
    expect(worker.calls.some((c) => c.calleeName === 'calc_tax')).toBe(true);

    const broken = parsed.find((p) => p.path === 'billing/broken.py')!;
    expect(broken.capabilityTier).toBe('lexical');
    expect(broken.parseStatus).toBe('partial');
  });

  it('parses Go, Rust, Java (partial_structural) and unknown files (unsupported) honestly', () => {
    const files = [
      { path: 'main.go', content: 'package main\nimport "fmt"\nfunc Handle() { fmt.Println("ok") }' },
      { path: 'lib.rs', content: 'use std::io;\npub struct Engine {}\npub fn start() {}' },
      { path: 'App.java', content: 'import java.util.List;\npublic class App {\n  public void run() {}\n}' },
      { path: 'notes.xyz', content: 'arbitrary text content' },
    ];

    const { perFile } = summarizeProjectLanguages(files);
    const parsed = new ParserManager().parseProjectFiles(files, perFile);

    expect(parsed.find((p) => p.path === 'main.go')?.capabilityTier).toBe('partial_structural');
    expect(parsed.find((p) => p.path === 'main.go')?.symbols[0]?.name).toBe('Handle');
    expect(parsed.find((p) => p.path === 'lib.rs')?.symbols.map((s) => s.name)).toEqual(
      expect.arrayContaining(['Engine', 'start']),
    );
    expect(parsed.find((p) => p.path === 'App.java')?.symbols.map((s) => s.name)).toEqual(
      expect.arrayContaining(['App', 'run']),
    );
    expect(parsed.find((p) => p.path === 'notes.xyz')?.capabilityTier).toBe('unsupported');
    expect(parsed.find((p) => p.path === 'notes.xyz')?.parseStatus).toBe('unsupported');
  });
});

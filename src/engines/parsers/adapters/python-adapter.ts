import { downgradeCapabilityTier } from '@/engines/language-detection/registry';
import type { LanguageDetectionResult } from '@/engines/language-detection/detector';
import type { LanguageAdapter } from '@/engines/parsers/types';
import type { CallRef, CodeFileEntry, CodeSymbol, ImportRef, ParsedFile } from '@/types/analysis';

const PY_BUILTIN_SKIP = new Set([
  'print',
  'len',
  'str',
  'int',
  'float',
  'bool',
  'list',
  'dict',
  'set',
  'tuple',
  'range',
  'enumerate',
  'isinstance',
  'super',
  'ValueError',
  'TypeError',
  'RuntimeError',
  'Exception',
]);

function countIndent(line: string): number {
  const match = line.match(/^(\s*)/);
  return match?.[1]?.replace(/\t/g, '    ').length ?? 0;
}

function stripStringsAndComments(line: string): string {
  let out = '';
  let inQuote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    const prev = i > 0 ? line[i - 1] : '';
    if (inQuote) {
      if (ch === inQuote && prev !== '\\') {
        inQuote = null;
      }
      continue;
    }
    if (ch === '#') break;
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      out += ' ';
      continue;
    }
    out += ch;
  }
  return out;
}

function hasSevereUnbalancedBrackets(content: string): boolean {
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  let quote: '"' | "'" | null = null;
  let triple = false;
  let inComment = false;

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i]!;
    if (inComment) {
      if (ch === '\n') inComment = false;
      continue;
    }
    if (quote) {
      if (triple) {
        if (content.slice(i, i + 3) === quote.repeat(3)) {
          quote = null;
          triple = false;
          i += 2;
        }
      } else if (ch === '\\') {
        i += 1;
      } else if (ch === quote || ch === '\n') {
        quote = null;
      }
      continue;
    }

    if (ch === '#') {
      inComment = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (content.slice(i, i + 3) === ch.repeat(3)) {
        quote = ch;
        triple = true;
        i += 2;
      } else {
        quote = ch;
        triple = false;
      }
      continue;
    }

    if (ch === '(') parens += 1;
    else if (ch === ')') parens -= 1;
    else if (ch === '[') brackets += 1;
    else if (ch === ']') brackets -= 1;
    else if (ch === '{') braces += 1;
    else if (ch === '}') braces -= 1;
    if (parens < -1 || brackets < -1 || braces < -1) return true;
  }
  return parens !== 0 || brackets !== 0 || braces !== 0;
}

/**
 * Python Structural Adapter (MVP: partial_structural).
 * Extracts classes, top-level/nested functions, methods, imports, and heuristic calls
 * using indentation-aware scanning without executing uploaded Python code.
 */
export class PythonLanguageAdapter implements LanguageAdapter {
  readonly id = 'python-structural-ast';
  readonly supportedLanguages = ['python'] as const;

  parse(file: CodeFileEntry, detection: LanguageDetectionResult): ParsedFile {
    const lines = file.content.split(/\r?\n/);
    const symbols: CodeSymbol[] = [];
    const imports: ImportRef[] = [];
    const calls: CallRef[] = [];
    const limitations: string[] = [
      'MVP Python adapter operates in partial_structural mode; dynamic attributes and runtime imports are not resolved.',
    ];

    const malformed = hasSevereUnbalancedBrackets(file.content);
    const capabilityTier = malformed
      ? downgradeCapabilityTier(detection.tier, 'lexical')
      : downgradeCapabilityTier(detection.tier, 'partial_structural');

    if (malformed) {
      limitations.push('Unbalanced delimiters detected in Python file; downgraded runtime tier to lexical.');
    }

    const blockStack: Array<{ indent: number; symbol: CodeSymbol }> = [];

    const closeBlocksAboveOrAt = (indent: number, lineNum: number) => {
      while (blockStack.length > 0 && blockStack[blockStack.length - 1]!.indent >= indent) {
        const popped = blockStack.pop()!;
        popped.symbol.endLine = Math.max(popped.symbol.startLine, lineNum - 1);
      }
    };

    for (let i = 0; i < lines.length; i += 1) {
      const lineNum = i + 1;
      const rawLine = lines[i]!;
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const indent = countIndent(rawLine);
      // Do not close an enclosing def/class block on a multi-line signature closing paren/bracket
      if (!/^[)\]}]/.test(trimmed)) {
        closeBlocksAboveOrAt(indent, lineNum);
      }

      // `import a, b as c`
      const importMatch = trimmed.match(/^import\s+(.+)$/);
      if (importMatch?.[1]) {
        const parts = importMatch[1].split(',').map((p) => p.trim().split(/\s+as\s+/)[0]!.trim());
        for (const src of parts) {
          if (src) {
            imports.push({ source: src, specifiers: [src], line: lineNum });
          }
        }
        continue;
      }

      // `from pkg.mod import fn1, fn2`
      const fromImportMatch = trimmed.match(/^from\s+([A-Za-z0-9_.]+)\s+import\s+(.+)$/);
      if (fromImportMatch?.[1] && fromImportMatch[2]) {
        const specifiers = fromImportMatch[2]
          .replace(/[()]/g, '')
          .split(',')
          .map((s) => s.trim().split(/\s+as\s+/)[0]!.trim())
          .filter(Boolean);
        imports.push({
          source: fromImportMatch[1],
          specifiers,
          line: lineNum,
        });
        continue;
      }

      // Class declaration
      const classMatch = trimmed.match(/^class\s+([A-Za-z_]\w*)\b.*:/);
      if (classMatch?.[1]) {
        const sym: CodeSymbol = {
          id: `class:${file.path}:${classMatch[1]}:${lineNum}`,
          name: classMatch[1],
          kind: 'class',
          startLine: lineNum,
          endLine: lineNum,
          exported: !classMatch[1].startsWith('_'),
        };
        symbols.push(sym);
        blockStack.push({ indent, symbol: sym });
        continue;
      }

      // Function / async function / method declaration
      const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
      if (defMatch?.[1]) {
        const enclosingClass = [...blockStack].reverse().find((b) => b.symbol.kind === 'class')?.symbol;
        const kind = enclosingClass ? 'method' : 'function';
        const sym: CodeSymbol = {
          id: `${kind}:${file.path}:${defMatch[1]}:${lineNum}`,
          name: defMatch[1],
          kind,
          startLine: lineNum,
          endLine: lineNum,
          exported: !defMatch[1].startsWith('_'),
          parentSymbolId: enclosingClass?.id,
        };
        symbols.push(sym);
        blockStack.push({ indent, symbol: sym });
        continue;
      }

      // Call expression heuristic inside active block or module scope (excluding comments/strings)
      const owner = blockStack[blockStack.length - 1]?.symbol.id;
      const codeOnly = stripStringsAndComments(trimmed);
      const callRegex = /\b([A-Za-z_]\w*)\s*\(/g;
      let match: RegExpExecArray | null;
      while ((match = callRegex.exec(codeOnly)) !== null) {
        const name = match[1];
        if (name && !PY_BUILTIN_SKIP.has(name) && name !== 'if' && name !== 'while' && name !== 'for' && name !== 'return') {
          calls.push({
            callerSymbolId: owner,
            calleeName: name,
            line: lineNum,
          });
        }
      }
    }

    closeBlocksAboveOrAt(-1, lines.length + 1);

    return {
      path: file.path,
      languageId: 'python',
      confidence: detection.confidence,
      capabilityTier,
      symbols,
      imports,
      calls,
      parseStatus: malformed ? 'partial' : 'parsed',
      limitations,
    };
  }
}

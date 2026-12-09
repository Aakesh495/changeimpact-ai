import { downgradeCapabilityTier, getLanguageCapabilities } from '@/engines/language-detection/registry';
import type { LanguageDetectionResult } from '@/engines/language-detection/detector';
import type { LanguageAdapter } from '@/engines/parsers/types';
import type { CodeFileEntry, CodeSymbol, ImportRef, ParsedFile } from '@/types/analysis';

function extractGo(file: CodeFileEntry): { symbols: CodeSymbol[]; imports: ImportRef[] } {
  const symbols: CodeSymbol[] = [];
  const imports: ImportRef[] = [];
  const lines = file.content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const trimmed = lines[i]!.trim();

    const imp = trimmed.match(/^(?:import\s+)?(?:\w+\s+)?"([^"]+)"$/);
    if (imp?.[1] && (trimmed.startsWith('import ') || lines.slice(Math.max(0, i - 10), i).some((l) => l.includes('import (')))) {
      imports.push({ source: imp[1], specifiers: [imp[1].split('/').pop() ?? imp[1]], line: lineNum });
      continue;
    }

    const fn = trimmed.match(/^func\s+(?:\([^)]+\)\s+)?([A-Za-z_]\w*)\s*\(/);
    if (fn?.[1]) {
      symbols.push({
        id: `function:${file.path}:${fn[1]}:${lineNum}`,
        name: fn[1],
        kind: 'function',
        startLine: lineNum,
        endLine: lineNum,
        exported: /^[A-Z]/.test(fn[1]),
      });
      continue;
    }

    const st = trimmed.match(/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)\b/);
    if (st?.[1]) {
      symbols.push({
        id: `class:${file.path}:${st[1]}:${lineNum}`,
        name: st[1],
        kind: 'class',
        startLine: lineNum,
        endLine: lineNum,
        exported: /^[A-Z]/.test(st[1]),
      });
    }
  }
  return { symbols, imports };
}

function extractRust(file: CodeFileEntry): { symbols: CodeSymbol[]; imports: ImportRef[] } {
  const symbols: CodeSymbol[] = [];
  const imports: ImportRef[] = [];
  const lines = file.content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const trimmed = lines[i]!.trim();

    const useMatch = trimmed.match(/^(?:pub\s+)?use\s+([^;]+);/);
    if (useMatch?.[1]) {
      imports.push({ source: useMatch[1], specifiers: [useMatch[1]], line: lineNum });
      continue;
    }

    const fnMatch = trimmed.match(/^(pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*[<(]/);
    if (fnMatch?.[2]) {
      symbols.push({
        id: `function:${file.path}:${fnMatch[2]}:${lineNum}`,
        name: fnMatch[2],
        kind: 'function',
        startLine: lineNum,
        endLine: lineNum,
        exported: Boolean(fnMatch[1]),
      });
      continue;
    }

    const structMatch = trimmed.match(/^(pub\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)\b/);
    if (structMatch?.[2]) {
      symbols.push({
        id: `class:${file.path}:${structMatch[2]}:${lineNum}`,
        name: structMatch[2],
        kind: 'class',
        startLine: lineNum,
        endLine: lineNum,
        exported: Boolean(structMatch[1]),
      });
    }
  }
  return { symbols, imports };
}

function extractJava(file: CodeFileEntry): { symbols: CodeSymbol[]; imports: ImportRef[] } {
  const symbols: CodeSymbol[] = [];
  const imports: ImportRef[] = [];
  const lines = file.content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const trimmed = lines[i]!.trim();

    const impMatch = trimmed.match(/^import\s+(?:static\s+)?([^;]+);/);
    if (impMatch?.[1]) {
      imports.push({ source: impMatch[1], specifiers: [impMatch[1]], line: lineNum });
      continue;
    }

    const clsMatch = trimmed.match(/^(?:public|protected|private)?\s*(?:abstract|final)?\s*(?:class|interface|enum|record)\s+([A-Za-z_]\w*)\b/);
    if (clsMatch?.[1]) {
      symbols.push({
        id: `class:${file.path}:${clsMatch[1]}:${lineNum}`,
        name: clsMatch[1],
        kind: 'class',
        startLine: lineNum,
        endLine: lineNum,
        exported: /\bpublic\b/.test(trimmed),
      });
      continue;
    }

    const methodMatch = trimmed.match(/^(?:public|protected|private)\s+(?:static\s+)?[\w<>\[\]]+\s+([A-Za-z_]\w*)\s*\(/);
    if (methodMatch?.[1]) {
      symbols.push({
        id: `method:${file.path}:${methodMatch[1]}:${lineNum}`,
        name: methodMatch[1],
        kind: 'method',
        startLine: lineNum,
        endLine: lineNum,
        exported: /\bpublic\b/.test(trimmed),
      });
    }
  }
  return { symbols, imports };
}

function extractCLikeIncludes(file: CodeFileEntry): ImportRef[] {
  const imports: ImportRef[] = [];
  const lines = file.content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i]!.trim().match(/^#include\s+[<"]([^>"]+)[>"]/);
    if (match?.[1]) {
      imports.push({ source: match[1], specifiers: [match[1]], line: i + 1 });
    }
  }
  return imports;
}

export class ProgressiveLanguageAdapter implements LanguageAdapter {
  readonly id = 'progressive-structural-and-lexical';
  readonly supportedLanguages = [
    'go',
    'rust',
    'java',
    'c',
    'cpp',
    'php',
    'csharp',
    'kotlin',
    'swift',
    'ruby',
    'dart',
    'manifest',
    'unknown',
  ] as const;

  parse(file: CodeFileEntry, detection: LanguageDetectionResult): ParsedFile {
    const caps = getLanguageCapabilities(detection.languageId);

    if (detection.languageId === 'go') {
      const { symbols, imports } = extractGo(file);
      return {
        path: file.path,
        languageId: 'go',
        confidence: detection.confidence,
        capabilityTier: downgradeCapabilityTier(detection.tier, 'partial_structural'),
        symbols,
        imports,
        calls: [],
        parseStatus: 'partial',
        limitations: [...caps.limitations],
      };
    }

    if (detection.languageId === 'rust') {
      const { symbols, imports } = extractRust(file);
      return {
        path: file.path,
        languageId: 'rust',
        confidence: detection.confidence,
        capabilityTier: downgradeCapabilityTier(detection.tier, 'partial_structural'),
        symbols,
        imports,
        calls: [],
        parseStatus: 'partial',
        limitations: [...caps.limitations],
      };
    }

    if (detection.languageId === 'java') {
      const { symbols, imports } = extractJava(file);
      return {
        path: file.path,
        languageId: 'java',
        confidence: detection.confidence,
        capabilityTier: downgradeCapabilityTier(detection.tier, 'partial_structural'),
        symbols,
        imports,
        calls: [],
        parseStatus: 'partial',
        limitations: [...caps.limitations],
      };
    }

    const imports =
      detection.languageId === 'c' || detection.languageId === 'cpp'
        ? extractCLikeIncludes(file)
        : [];

    const isUnsupported = detection.languageId === 'unknown';

    return {
      path: file.path,
      languageId: detection.languageId,
      confidence: detection.confidence,
      capabilityTier: isUnsupported ? 'unsupported' : downgradeCapabilityTier(detection.tier, 'lexical'),
      symbols: [],
      imports,
      calls: [],
      parseStatus: isUnsupported ? 'unsupported' : 'partial',
      limitations: [...caps.limitations],
    };
  }
}

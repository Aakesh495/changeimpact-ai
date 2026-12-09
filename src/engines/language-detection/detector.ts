import { getLanguageCapabilities, NON_CODE_LANGUAGE_IDS } from '@/engines/language-detection/registry';
import type { CapabilityTier, CodeFileEntry } from '@/types/analysis';

export interface LanguageDetectionResult {
  languageId: string;
  displayName: string;
  tier: CapabilityTier;
  confidence: number;
  versionHint?: string;
  signals: string[];
  uncertain: boolean;
}

export interface ProjectLanguageSummaryItem {
  languageId: string;
  displayName: string;
  fileCount: number;
  tier: CapabilityTier;
  confidence: number;
}

export interface ProjectLanguageSummary {
  languages: ProjectLanguageSummaryItem[];
  isMultiLanguage: boolean;
  uncertainFiles: string[];
}

const EXTENSION_MAP: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.pyw': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.php': 'php',
  '.cs': 'csharp',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.swift': 'swift',
  '.rb': 'ruby',
  '.dart': 'dart',
  '.md': 'documentation',
  '.mdx': 'documentation',
  '.markdown': 'documentation',
  '.txt': 'documentation',
  '.rst': 'documentation',
  '.css': 'stylesheet',
  '.scss': 'stylesheet',
  '.sass': 'stylesheet',
  '.less': 'stylesheet',
  '.html': 'markup',
  '.htm': 'markup',
  '.xml': 'markup',
  '.svg': 'markup',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.json': 'config',
  '.jsonc': 'config',
  '.yaml': 'config',
  '.yml': 'config',
  '.toml': 'config',
  '.ini': 'config',
  '.conf': 'config',
  '.cfg': 'config',
  '.env': 'config',
  '.properties': 'config',
};

const SPECIAL_MANIFEST_NAMES = new Set([
  'package.json',
  'package-lock.json',
  'requirements.txt',
  'pyproject.toml',
  'go.mod',
  'cargo.toml',
  'pubspec.yaml',
  'composer.json',
]);

const SPECIAL_CONFIG_NAMES = new Set([
  'dockerfile',
  'makefile',
  '.gitignore',
  '.gitattributes',
  '.dockerignore',
  '.editorconfig',
  '.eslintrc',
  '.prettierrc',
  '.npmrc',
  '.nvmrc',
  '.browserslistrc',
  '.env',
]);

function isManifestFileName(baseName: string): boolean {
  return (
    SPECIAL_MANIFEST_NAMES.has(baseName) ||
    /^requirements[-_.].+\.txt$/.test(baseName)
  );
}

function isConfigFileName(baseName: string): boolean {
  return SPECIAL_CONFIG_NAMES.has(baseName) || baseName.startsWith('.env.');
}

function getExtension(filePath: string): string {
  const base = filePath.split('/').pop() ?? filePath;
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0) return '';
  return base.slice(dotIdx).toLowerCase();
}

function getBaseName(filePath: string): string {
  return (filePath.split('/').pop() ?? filePath).toLowerCase();
}

function detectVersionHint(languageId: string, header: string): string | undefined {
  if (languageId === 'python') {
    if (/^#!.*python3/m.test(header) || /\bdef\s+\w+\([^)]*:\s*[A-Za-z_[\]|]+\)|->\s*[A-Za-z_[\]|]+:|f["']/m.test(header)) {
      return 'Python 3';
    }
  }
  if (languageId === 'typescript') {
    if (/\b(?:interface|type|enum)\s+\w+|:\s*(?:string|number|boolean|unknown|Record<)/m.test(header)) {
      return 'TypeScript (ESNext/TSX)';
    }
  }
  if (languageId === 'javascript') {
    if (/^\s*(?:import|export)\s+/m.test(header)) {
      return 'ES Modules';
    }
    if (/\b(?:require\(|module\.exports)\b/.test(header)) {
      return 'CommonJS';
    }
  }
  if (languageId === 'go') {
    const goVer = header.match(/^go\s+(\d+\.\d+)/m);
    if (goVer?.[1]) return `Go ${goVer[1]}`;
  }
  return undefined;
}

function detectByContent(header: string): { languageId: string; signal: string; confidence: number } | null {
  const firstLine = header.split(/\r?\n/, 1)[0] ?? '';

  if (/^#!.*\bpython[23]?\b/i.test(firstLine)) {
    return { languageId: 'python', signal: 'shebang:python', confidence: 0.92 };
  }
  if (/^#!.*\b(?:node|deno|bun)\b/i.test(firstLine)) {
    return { languageId: 'javascript', signal: 'shebang:node', confidence: 0.88 };
  }
  if (/^#!.*\bruby\b/i.test(firstLine)) {
    return { languageId: 'ruby', signal: 'shebang:ruby', confidence: 0.9 };
  }
  if (/^<\?php\b/m.test(header)) {
    return { languageId: 'php', signal: 'tag:php', confidence: 0.95 };
  }
  if (/\b(?:interface|type)\s+[A-Z]\w*\s*[={]|\bexport\s+(?:async\s+)?function\s+\w+\([^)]*:\s*\w+/m.test(header)) {
    return { languageId: 'typescript', signal: 'syntax:typescript', confidence: 0.84 };
  }
  if (/\bdef\s+\w+\s*\([^)]*\)\s*(?:->\s*[\w[\]| ]+)?\s*:|\bfrom\s+\w+\s+import\s+/m.test(header)) {
    return { languageId: 'python', signal: 'syntax:python', confidence: 0.84 };
  }
  if (/^\s*package\s+main\b[\s\S]*\bfunc\s+\w+\(/m.test(header)) {
    return { languageId: 'go', signal: 'syntax:go', confidence: 0.85 };
  }
  if (/\bfn\s+\w+\([^)]*\)\s*(?:->\s*[\w:&<>]+)?\s*\{/m.test(header) && /\b(?:let\s+mut|pub\s+fn|use\s+\w+::)\b/.test(header)) {
    return { languageId: 'rust', signal: 'syntax:rust', confidence: 0.85 };
  }
  if (/\bpublic\s+class\s+\w+|\bpackage\s+[a-z][a-z0-9_.]*;/m.test(header)) {
    return { languageId: 'java', signal: 'syntax:java', confidence: 0.8 };
  }
  if (/\b(?:const|let|function)\s+\w+\s*=|\bmodule\.exports\b/m.test(header)) {
    return { languageId: 'javascript', signal: 'syntax:javascript', confidence: 0.72 };
  }
  return null;
}

export function detectLanguage(filePath: string, content: string): LanguageDetectionResult {
  const header = content.slice(0, 4096);
  const baseName = getBaseName(filePath);
  const ext = getExtension(filePath);
  const signals: string[] = [];

  if (isManifestFileName(baseName)) {
    const cap = getLanguageCapabilities('manifest');
    return {
      languageId: 'manifest',
      displayName: cap.displayName,
      tier: cap.tier,
      confidence: 0.98,
      signals: [`manifest:${baseName}`],
      uncertain: false,
    };
  }

  if (isConfigFileName(baseName)) {
    const cap = getLanguageCapabilities('config');
    return {
      languageId: 'config',
      displayName: cap.displayName,
      tier: cap.tier,
      confidence: 0.95,
      signals: [`config:${baseName}`],
      uncertain: false,
    };
  }

  let languageId = EXTENSION_MAP[ext];
  let confidence = 0;

  if (languageId) {
    signals.push(`extension:${ext}`);
    confidence = NON_CODE_LANGUAGE_IDS.has(languageId) ? 0.96 : 0.88;

    // Disambiguate .h between C and C++
    if (ext === '.h' && /\b(?:class\s+\w+|namespace\s+\w+|template\s*<|#include\s*<iostream>)\b/.test(header)) {
      languageId = 'cpp';
      signals.push('syntax:cpp_header_disambiguation');
      confidence = 0.9;
    }

    // Never reinterpret documentation, stylesheets, configs, or markup as executable code from embedded snippets
    if (!NON_CODE_LANGUAGE_IDS.has(languageId)) {
      const contentMatch = detectByContent(header);
      if (contentMatch && contentMatch.languageId === languageId) {
        signals.push(contentMatch.signal);
        confidence = Math.min(0.99, Math.max(confidence, 0.96));
      } else if (contentMatch && ext === '.js' && contentMatch.languageId === 'typescript') {
        signals.push('mismatch:ts_syntax_in_js_ext');
        confidence = 0.72;
      }
    }
  } else {
    const contentMatch = detectByContent(header);
    if (contentMatch) {
      languageId = contentMatch.languageId;
      signals.push(contentMatch.signal);
      confidence = contentMatch.confidence;
    } else {
      languageId = 'unknown';
      signals.push(ext ? `unknown_extension:${ext}` : 'no_extension');
      confidence = 0.2;
    }
  }

  const cap = getLanguageCapabilities(languageId);
  const versionHint = detectVersionHint(languageId, header);

  return {
    languageId,
    displayName: cap.displayName,
    tier: cap.tier,
    confidence: Number(confidence.toFixed(2)),
    versionHint,
    signals,
    uncertain: confidence < 0.75 || languageId === 'unknown',
  };
}

export function summarizeProjectLanguages(
  files: Array<Pick<CodeFileEntry, 'path' | 'content'>>,
): {
  perFile: Map<string, LanguageDetectionResult>;
  summary: ProjectLanguageSummary;
} {
  const perFile = new Map<string, LanguageDetectionResult>();
  const grouped = new Map<
    string,
    { languageId: string; displayName: string; fileCount: number; tier: CapabilityTier; confidenceSum: number }
  >();
  const uncertainFiles: string[] = [];

  for (const file of files) {
    const det = detectLanguage(file.path, file.content);
    perFile.set(file.path, det);
    if (det.uncertain) {
      uncertainFiles.push(file.path);
    }

    const existing = grouped.get(det.languageId);
    if (existing) {
      existing.fileCount += 1;
      existing.confidenceSum += det.confidence;
    } else {
      grouped.set(det.languageId, {
        languageId: det.languageId,
        displayName: det.displayName,
        fileCount: 1,
        tier: det.tier,
        confidenceSum: det.confidence,
      });
    }
  }

  const languages: ProjectLanguageSummaryItem[] = Array.from(grouped.values())
    .map((g) => ({
      languageId: g.languageId,
      displayName: g.displayName,
      fileCount: g.fileCount,
      tier: g.tier,
      confidence: Number((g.confidenceSum / g.fileCount).toFixed(2)),
    }))
    .sort((a, b) => b.fileCount - a.fileCount);

  const codeLanguages = languages.filter((l) => !NON_CODE_LANGUAGE_IDS.has(l.languageId));

  return {
    perFile,
    summary: {
      languages,
      isMultiLanguage: codeLanguages.length > 1,
      uncertainFiles,
    },
  };
}

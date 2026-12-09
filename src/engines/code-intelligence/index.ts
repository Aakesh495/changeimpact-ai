import path from 'node:path';
import { toPosixPath } from '@/lib/utils/path';
import type { CodeSymbol, ImpactEdge, ParsedFile } from '@/types/analysis';

export interface IndexedSymbol extends CodeSymbol {
  filePath: string;
}

export interface CCRProject {
  files: ParsedFile[];
  filesByPath: Map<string, ParsedFile>;
  symbolsById: Map<string, IndexedSymbol>;
  reverseFileDependents: Map<string, Set<string>>;
  reverseSymbolCallers: Map<string, Set<string>>;
  edges: ImpactEdge[];
}

function resolveImportPath(
  fromFile: string,
  importSource: string,
  languageId: string,
  knownFiles: Set<string>,
): string | undefined {
  // TypeScript / JavaScript relative (including ESM .js->.ts) or `@/` alias resolution
  if (languageId === 'typescript' || languageId === 'javascript') {
    const candidateBases: string[] = [];
    if (importSource.startsWith('.')) {
      const dir = path.posix.dirname(toPosixPath(fromFile));
      const normalized = path.posix.normalize(path.posix.join(dir, importSource));
      candidateBases.push(normalized);
      const strippedEsm = normalized.replace(/\.(?:m?jsx?|cjs)$/, '');
      if (strippedEsm !== normalized) {
        candidateBases.push(strippedEsm);
      }
    } else if (importSource.startsWith('@/')) {
      const sub = importSource.slice(2);
      const cleanSub = sub.replace(/\.(?:m?jsx?|cjs)$/, '');
      candidateBases.push(`src/${sub}`, sub);
      if (cleanSub !== sub) {
        candidateBases.push(`src/${cleanSub}`, cleanSub);
      }
      // Monorepo / nested src prefix match (e.g. apps/web/src/...)
      const srcIdx = toPosixPath(fromFile).indexOf('/src/');
      if (srcIdx > 0) {
        const prefix = toPosixPath(fromFile).slice(0, srcIdx + 5);
        candidateBases.push(`${prefix}${sub}`);
        if (cleanSub !== sub) candidateBases.push(`${prefix}${cleanSub}`);
      }
    }
    if (candidateBases.length === 0) return undefined;

    const extensions = ['', '.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js'];
    for (const base of candidateBases) {
      for (const ext of extensions) {
        const candidate = `${base}${ext}`;
        if (knownFiles.has(candidate)) {
          return candidate;
        }
      }
    }
    return undefined;
  }

  // Python relative (`from .tax import x`, `from ..utils import y`) & dotted module resolution
  if (languageId === 'python') {
    const relMatch = importSource.match(/^(\.+)(.*)$/);
    if (relMatch) {
      const dots = relMatch[1]!.length;
      const rest = (relMatch[2] ?? '').replace(/\./g, '/');
      let dir = path.posix.dirname(toPosixPath(fromFile));
      for (let i = 1; i < dots; i += 1) {
        dir = path.posix.dirname(dir);
      }
      const joined = rest ? path.posix.normalize(path.posix.join(dir, rest)) : dir;
      for (const candidate of [`${joined}.py`, `${joined}/__init__.py`]) {
        if (knownFiles.has(candidate)) return candidate;
      }
    }

    const dotted = importSource.replace(/^\.+/, '').replace(/\./g, '/');
    if (!dotted) return undefined;
    const candidates = [`${dotted}.py`, `${dotted}/__init__.py`];
    const firstSegment = toPosixPath(fromFile).split('/')[0];
    if (firstSegment && !dotted.startsWith(`${firstSegment}/`)) {
      candidates.push(`${firstSegment}/${dotted}.py`, `${firstSegment}/${dotted}/__init__.py`);
    }
    for (const candidate of candidates) {
      if (knownFiles.has(candidate)) {
        return candidate;
      }
    }
  }

  return undefined;
}

export function buildCodeIntelligenceGraph(parsedFiles: ParsedFile[]): CCRProject {
  const filesByPath = new Map<string, ParsedFile>();
  const knownFiles = new Set<string>();
  const symbolsById = new Map<string, IndexedSymbol>();
  const symbolsByFileAndName = new Map<string, IndexedSymbol>();
  const symbolsByFileAndLine = new Map<string, IndexedSymbol>();
  const reverseFileDependents = new Map<string, Set<string>>();
  const reverseSymbolCallers = new Map<string, Set<string>>();
  const edges: ImpactEdge[] = [];
  const edgeKeys = new Set<string>();

  for (const file of parsedFiles) {
    filesByPath.set(file.path, file);
    knownFiles.add(file.path);
    for (const sym of file.symbols) {
      const indexed: IndexedSymbol = { ...sym, filePath: file.path };
      symbolsById.set(sym.id, indexed);
      symbolsByFileAndName.set(`${file.path}::${sym.name}`, indexed);
      symbolsByFileAndLine.set(`${file.path}:${sym.startLine}`, indexed);
    }
  }

  const addEdge = (edge: Omit<ImpactEdge, 'id'>) => {
    const key = `${edge.sourceId}->${edge.targetId}:${edge.relation}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ id: `edge_${edges.length + 1}`, ...edge });
  };

  for (const file of parsedFiles) {
    const importedFiles: string[] = [];

    for (const imp of file.imports) {
      const resolved = resolveImportPath(file.path, imp.source, file.languageId, knownFiles);
      if (resolved && resolved !== file.path) {
        imp.resolvedPath = resolved;
        importedFiles.push(resolved);

        let deps = reverseFileDependents.get(resolved);
        if (!deps) {
          deps = new Set<string>();
          reverseFileDependents.set(resolved, deps);
        }
        deps.add(file.path);

        addEdge({
          sourceId: `file:${file.path}`,
          targetId: `file:${resolved}`,
          relation: 'imports',
          source: 'deterministic',
          confidence: 0.98,
        });
      }
    }

    for (const call of file.calls) {
      const callerId = call.callerSymbolId ?? `file:${file.path}`;
      let targetSymbol: IndexedSymbol | undefined;
      let confidence = 0.95;

      // 1. Exact TypeChecker resolution via file:name:line signature (line first for aliases/defaults)
      if (call.resolvedTargetId) {
        const lastColon = call.resolvedTargetId.lastIndexOf(':');
        const secondLastColon =
          lastColon > 0 ? call.resolvedTargetId.lastIndexOf(':', lastColon - 1) : -1;
        if (lastColon > 0 && secondLastColon > 0) {
          const tFile = call.resolvedTargetId.slice(0, secondLastColon);
          const tName = call.resolvedTargetId.slice(secondLastColon + 1, lastColon);
          const tLine = call.resolvedTargetId.slice(lastColon + 1);
          targetSymbol =
            symbolsByFileAndLine.get(`${tFile}:${tLine}`) ??
            symbolsByFileAndName.get(`${tFile}::${tName}`);
        }
      }

      // 2. Local symbol in the same file
      if (!targetSymbol) {
        targetSymbol = symbolsByFileAndName.get(`${file.path}::${call.calleeName}`);
        confidence = 0.85;
      }

      // 3. Imported file matching exported symbol name (helpful for JS/Python partial resolution)
      if (!targetSymbol) {
        for (const impFile of importedFiles) {
          const candidate = symbolsByFileAndName.get(`${impFile}::${call.calleeName}`);
          if (candidate) {
            targetSymbol = candidate;
            confidence = file.capabilityTier === 'deep_ast' ? 0.88 : 0.72;
            break;
          }
        }
      }

      if (targetSymbol && targetSymbol.id !== callerId) {
        call.resolvedTargetId = targetSymbol.id;
        let callers = reverseSymbolCallers.get(targetSymbol.id);
        if (!callers) {
          callers = new Set<string>();
          reverseSymbolCallers.set(targetSymbol.id, callers);
        }
        callers.add(callerId);

        addEdge({
          sourceId: callerId,
          targetId: targetSymbol.id,
          relation: 'calls',
          source: 'deterministic',
          confidence,
        });
      }
    }
  }

  return {
    files: parsedFiles,
    filesByPath,
    symbolsById,
    reverseFileDependents,
    reverseSymbolCallers,
    edges,
  };
}

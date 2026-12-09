import path from 'node:path';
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

function normalizePosix(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function resolveImportPath(
  fromFile: string,
  importSource: string,
  languageId: string,
  knownFiles: Set<string>,
): string | undefined {
  // TypeScript / JavaScript relative or `@/` alias resolution
  if (languageId === 'typescript' || languageId === 'javascript') {
    let candidateBase: string | undefined;
    if (importSource.startsWith('.')) {
      const dir = path.posix.dirname(normalizePosix(fromFile));
      candidateBase = path.posix.normalize(path.posix.join(dir, importSource));
    } else if (importSource.startsWith('@/')) {
      candidateBase = `src/${importSource.slice(2)}`;
    }
    if (!candidateBase) return undefined;

    const extensions = ['', '.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js'];
    for (const ext of extensions) {
      const candidate = `${candidateBase}${ext}`;
      if (knownFiles.has(candidate)) {
        return candidate;
      }
    }
    return undefined;
  }

  // Python dotted module resolution
  if (languageId === 'python') {
    const dotted = importSource.replace(/^\.+/, '').replace(/\./g, '/');
    if (!dotted) return undefined;
    for (const candidate of [`${dotted}.py`, `${dotted}/__init__.py`]) {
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

      // 1. Exact TypeChecker resolution via file:name:line signature
      if (call.resolvedTargetId) {
        const [tFile, tName] = call.resolvedTargetId.split(':');
        if (tFile && tName) {
          targetSymbol = symbolsByFileAndName.get(`${tFile}::${tName}`);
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

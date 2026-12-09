import type { CCRProject } from '@/engines/code-intelligence';
import type { DiffAnalysisResult } from '@/engines/diff-analysis';
import { RESOURCE_LIMITS } from '@/lib/limits';
import type { ImpactEdge, ImpactNode } from '@/types/analysis';

export interface ImpactAnalysisResult {
  nodes: ImpactNode[];
  edges: ImpactEdge[];
  affectedModulesCount: number;
}

export function analyzeChangeImpact(
  diff: DiffAnalysisResult,
  graph: CCRProject,
): ImpactAnalysisResult {
  const nodesMap = new Map<string, ImpactNode>();
  const affectedFiles = new Set<string>();
  const queue: Array<{ nodeId: string; depth: number }> = [];
  const visited = new Set<string>();

  const registerNode = (node: ImpactNode) => {
    const existing = nodesMap.get(node.id);
    if (!existing) {
      nodesMap.set(node.id, node);
      return;
    }
    const rank = { changed: 3, directly_affected: 2, transitively_affected: 1 };
    if (rank[node.impactState] > rank[existing.impactState]) {
      nodesMap.set(node.id, node);
    }
  };

  // Seed 1: Changed files
  for (const diffFile of diff.files) {
    const fileNodeId = `file:${diffFile.path}`;
    const parsed = graph.filesByPath.get(diffFile.path);
    const confidence = parsed ? Math.max(0.5, parsed.confidence) : 0.7;

    registerNode({
      id: fileNodeId,
      label: diffFile.path,
      filePath: diffFile.path,
      kind: 'file',
      impactState: 'changed',
      source: 'deterministic',
      confidence,
    });
    queue.push({ nodeId: fileNodeId, depth: 0 });
    visited.add(fileNodeId);
  }

  // Seed 2: Changed symbols
  for (const symId of diff.changedSymbolIds) {
    const sym = graph.symbolsById.get(symId);
    if (!sym) continue;
    registerNode({
      id: sym.id,
      label: sym.name,
      filePath: sym.filePath,
      kind: sym.kind === 'class' ? 'class' : sym.kind === 'method' ? 'method' : 'function',
      impactState: 'changed',
      source: 'deterministic',
      confidence: 0.98,
    });
    queue.push({ nodeId: sym.id, depth: 0 });
    visited.add(sym.id);
  }

  // Bounded BFS over reverse callers & reverse file dependents
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= RESOURCE_LIMITS.MAX_GRAPH_TRAVERSAL_DEPTH) continue;
    const nextDepth = current.depth + 1;
    const impactState: ImpactNode['impactState'] =
      nextDepth === 1 ? 'directly_affected' : 'transitively_affected';

    if (current.nodeId.startsWith('file:')) {
      const targetFile = current.nodeId.slice('file:'.length);
      const dependents = graph.reverseFileDependents.get(targetFile);
      if (dependents) {
        for (const depFile of dependents) {
          const depNodeId = `file:${depFile}`;
          affectedFiles.add(depFile);
          registerNode({
            id: depNodeId,
            label: depFile,
            filePath: depFile,
            kind: 'file',
            impactState,
            source: 'deterministic',
            confidence: 0.95,
          });
          if (!visited.has(depNodeId)) {
            visited.add(depNodeId);
            queue.push({ nodeId: depNodeId, depth: nextDepth });
          }
        }
      }
    } else {
      const callers = graph.reverseSymbolCallers.get(current.nodeId);
      if (callers) {
        for (const callerId of callers) {
          if (callerId.startsWith('file:')) {
            const fPath = callerId.slice('file:'.length);
            affectedFiles.add(fPath);
            registerNode({
              id: callerId,
              label: fPath,
              filePath: fPath,
              kind: 'file',
              impactState,
              source: 'deterministic',
              confidence: 0.9,
            });
          } else {
            const sym = graph.symbolsById.get(callerId);
            if (sym) {
              affectedFiles.add(sym.filePath);
              registerNode({
                id: sym.id,
                label: sym.name,
                filePath: sym.filePath,
                kind: sym.kind === 'class' ? 'class' : sym.kind === 'method' ? 'method' : 'function',
                impactState,
                source: 'deterministic',
                confidence: 0.92,
              });
            }
          }
          if (!visited.has(callerId)) {
            visited.add(callerId);
            queue.push({ nodeId: callerId, depth: nextDepth });
          }
        }
      }
    }
  }

  // Keep edges relevant to impacted subgraph
  const activeIds = new Set(nodesMap.keys());
  const relevantEdges = graph.edges.filter(
    (edge) => activeIds.has(edge.sourceId) && activeIds.has(edge.targetId),
  );

  for (const diffFile of diff.files) {
    affectedFiles.delete(diffFile.path);
  }

  return {
    nodes: Array.from(nodesMap.values()),
    edges: relevantEdges,
    affectedModulesCount: affectedFiles.size,
  };
}

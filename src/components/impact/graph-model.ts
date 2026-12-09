import type {
  DependencyStatus,
  DependencyVulnerability,
  DiffFileSummary,
  EngineeringImpactReport,
  GeminiImpactHypothesis,
  ImpactEdge,
  ImpactNode,
  SecurityFinding,
} from '@/types/analysis';

export type GraphVisualState =
  | 'changed'
  | 'confirmed_impact'
  | 'ai_inferred'
  | 'security_risk'
  | 'unaffected';

export type GraphImpactType =
  | 'changed'
  | 'direct'
  | 'indirect'
  | 'external_dependency'
  | 'ai_inferred'
  | 'unaffected';

export type SeverityLevel = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'none';

export interface NodeEvidenceItem {
  id: string;
  kind: 'diff_hunk' | 'security' | 'dependency' | 'ai_hypothesis' | 'ast_relation';
  title: string;
  detail: string;
  line?: number;
  source: 'deterministic' | 'ai_inferred';
  verificationStatus: 'verified' | 'unverified' | 'rejected' | 'not_applicable';
}

export interface EnrichedGraphNode {
  id: string;
  label: string;
  filePath: string;
  kind: ImpactNode['kind'] | 'external_dependency';
  visualState: GraphVisualState;
  impactType: GraphImpactType;
  depth: number | null;
  language: string;
  changeStatus: DiffFileSummary['status'] | 'unchanged' | 'external';
  addedLines: number;
  removedLines: number;
  changedFunctions: string[];
  changedClasses: string[];
  modifiedImports: string[];
  securityFindings: SecurityFinding[];
  vulnerabilities: DependencyVulnerability[];
  aiHypotheses: GeminiImpactHypothesis[];
  evidenceItems: NodeEvidenceItem[];
  maxSeverity: SeverityLevel;
  hasSecurityRisk: boolean;
  isCriticalHotspot: boolean;
  confidence: number;
  source: 'deterministic' | 'ai_inferred' | 'mixed';
  verificationStatus: 'verified' | 'unverified' | 'rejected' | 'not_applicable';
  incomingEdges: EnrichedGraphEdge[];
  outgoingEdges: EnrichedGraphEdge[];
  collapsibleChildCount: number;
}

export interface EnrichedGraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relation: ImpactEdge['relation'] | 'depends_on';
  source: 'deterministic' | 'ai_inferred';
  confidence: number;
  directionLabel: string;
}

export interface EnrichedImpactGraph {
  nodes: EnrichedGraphNode[];
  edges: EnrichedGraphEdge[];
  nodeById: Map<string, EnrichedGraphNode>;
  counts: {
    total: number;
    changed: number;
    direct: number;
    indirect: number;
    aiInferred: number;
    externalDependencies: number;
    securityRiskNodes: number;
    unaffected: number;
    hotspots: number;
  };
  dataCompleteness: {
    hasMissingDependencies: boolean;
    dependenciesStatus?: DependencyStatus;
    aiStatus?: EngineeringImpactReport['aiReasoning']['status'];
    hasPartialParsers: boolean;
  };
}

export interface GraphFilterOptions {
  search: string;
  impactType: 'all' | GraphImpactType | 'security_risk';
  severity: 'all' | Exclude<SeverityLevel, 'info'>;
  source: 'all' | 'deterministic' | 'ai_inferred';
  focusNodeId: string | null;
  collapsedNodeIds: ReadonlySet<string>;
  showAllLargeGraph: boolean;
  largeGraphLimit?: number;
}

export interface PositionedGraph {
  visibleNodes: EnrichedGraphNode[];
  visibleEdges: EnrichedGraphEdge[];
  positions: Map<string, { x: number; y: number }>;
  hiddenByCapCount: number;
  hiddenByCollapseByParent: Map<string, number>;
  focusNodeIds: Set<string> | null;
  focusEdgeIds: Set<string> | null;
}

const SEVERITY_ORDER: Record<SeverityLevel, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
  none: 0,
};

function maxSeverityOf(a: SeverityLevel, b: SeverityLevel): SeverityLevel {
  return SEVERITY_ORDER[a] >= SEVERITY_ORDER[b] ? a : b;
}

function normalizePosix(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

export function inferLanguageDisplay(
  filePath: string,
  diffByPath: Map<string, DiffFileSummary>,
): string {
  const diff = diffByPath.get(filePath);
  if (diff?.languageId) {
    return diff.languageId;
  }
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.ts') || lower.endsWith('.tsx') || lower.endsWith('.mts') || lower.endsWith('.cts')) {
    return 'typescript';
  }
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return 'javascript';
  }
  if (lower.endsWith('.py') || lower.endsWith('.pyw')) {
    return 'python';
  }
  if (
    lower.endsWith('package.json') ||
    lower.endsWith('requirements.txt') ||
    lower.endsWith('go.mod') ||
    lower.endsWith('cargo.toml')
  ) {
    return 'manifest';
  }
  if (lower.endsWith('.go')) return 'go';
  if (lower.endsWith('.rs')) return 'rust';
  if (lower.endsWith('.java')) return 'java';
  return 'unknown';
}

export interface BuildEnrichedGraphInput {
  nodes: ImpactNode[];
  edges: ImpactEdge[];
  diffFiles?: DiffFileSummary[];
  securityFindings?: SecurityFinding[];
  vulnerabilities?: DependencyVulnerability[];
  aiReasoning?: EngineeringImpactReport['aiReasoning'];
  languagesDetected?: EngineeringImpactReport['languages']['detected'];
  dependenciesStatus?: DependencyStatus;
  manifestsScanned?: string[];
}

export function buildEnrichedImpactGraph(input: BuildEnrichedGraphInput): EnrichedImpactGraph {
  const diffByPath = new Map<string, DiffFileSummary>();
  for (const df of input.diffFiles ?? []) {
    diffByPath.set(normalizePosix(df.path), df);
  }

  const securityByFile = new Map<string, SecurityFinding[]>();
  for (const finding of input.securityFindings ?? []) {
    const key = normalizePosix(finding.filePath);
    const list = securityByFile.get(key) ?? [];
    list.push(finding);
    securityByFile.set(key, list);
  }

  const vulnsByFile = new Map<string, DependencyVulnerability[]>();
  for (const vuln of input.vulnerabilities ?? []) {
    const key = normalizePosix(vuln.filePath);
    const list = vulnsByFile.get(key) ?? [];
    list.push(vuln);
    vulnsByFile.set(key, list);
  }

  const aiByFile = new Map<string, GeminiImpactHypothesis[]>();
  for (const hyp of input.aiReasoning?.impactExplanations ?? []) {
    const key = normalizePosix(hyp.affectedFile);
    const list = aiByFile.get(key) ?? [];
    list.push(hyp);
    aiByFile.set(key, list);
  }

  const rawNodeMap = new Map<
    string,
    {
      id: string;
      label: string;
      filePath: string;
      kind: EnrichedGraphNode['kind'];
      impactState: ImpactNode['impactState'] | 'unaffected';
      source: 'deterministic' | 'ai_inferred' | 'mixed';
      confidence: number;
      vulns: DependencyVulnerability[];
      aiHyps: GeminiImpactHypothesis[];
    }
  >();

  for (const node of input.nodes) {
    const cleanPath = normalizePosix(node.filePath);
    rawNodeMap.set(node.id, {
      id: node.id,
      label: node.label,
      filePath: cleanPath,
      kind: node.kind,
      impactState: node.impactState,
      source: node.source,
      confidence: node.confidence,
      vulns: [],
      aiHyps: aiByFile.get(cleanPath) ?? [],
    });
  }

  const edgeList: EnrichedGraphEdge[] = [];
  const edgeKeys = new Set<string>();
  const addEdge = (edge: EnrichedGraphEdge) => {
    const key = `${edge.sourceId}->${edge.targetId}:${edge.relation}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edgeList.push(edge);
  };

  for (const e of input.edges) {
    if (!rawNodeMap.has(e.sourceId) || !rawNodeMap.has(e.targetId)) continue;
    addEdge({
      id: e.id,
      sourceId: e.sourceId,
      targetId: e.targetId,
      relation: e.relation,
      source: e.source,
      confidence: e.confidence,
      directionLabel: e.relation === 'ai_inferred' ? 'AI-inferred impact' : e.relation,
    });
  }

  // Add real external vulnerable dependencies from OSV.dev linked from their manifest file
  const groupedExternalDeps = new Map<string, DependencyVulnerability[]>();
  for (const vuln of input.vulnerabilities ?? []) {
    const depKey = `${normalizePosix(vuln.filePath)}::${vuln.ecosystem}:${vuln.packageName}@${vuln.version}`;
    const existing = groupedExternalDeps.get(depKey) ?? [];
    existing.push(vuln);
    groupedExternalDeps.set(depKey, existing);
  }

  for (const [depKey, vulns] of groupedExternalDeps.entries()) {
    const sample = vulns[0];
    if (!sample) continue;
    const manifestPath = normalizePosix(sample.filePath);
    const manifestNodeId = `file:${manifestPath}`;

    if (!rawNodeMap.has(manifestNodeId)) {
      rawNodeMap.set(manifestNodeId, {
        id: manifestNodeId,
        label: manifestPath,
        filePath: manifestPath,
        kind: 'file',
        impactState: 'unaffected',
        source: 'deterministic',
        confidence: 1,
        vulns: [],
        aiHyps: [],
      });
    }

    const extId = `ext:${depKey}`;
    rawNodeMap.set(extId, {
      id: extId,
      label: `${sample.packageName}@${sample.version}`,
      filePath: manifestPath,
      kind: 'external_dependency',
      impactState: 'transitively_affected',
      source: 'deterministic',
      confidence: 0.96,
      vulns,
      aiHyps: [],
    });

    addEdge({
      id: `edge_dep_${extId}`,
      sourceId: manifestNodeId,
      targetId: extId,
      relation: 'depends_on',
      source: 'deterministic',
      confidence: 0.98,
      directionLabel: 'depends_on',
    });
  }

  // Include non-vulnerable, unchanged scanned manifests as unaffected baseline nodes only when code nodes already exist
  if (rawNodeMap.size > 0) {
    for (const manifest of input.manifestsScanned ?? []) {
      const cleanManifest = normalizePosix(manifest);
      const manifestId = `file:${cleanManifest}`;
      if (!rawNodeMap.has(manifestId) && !diffByPath.has(cleanManifest)) {
        rawNodeMap.set(manifestId, {
          id: manifestId,
          label: cleanManifest,
          filePath: cleanManifest,
          kind: 'file',
          impactState: 'unaffected',
          source: 'deterministic',
          confidence: 1,
          vulns: [],
          aiHyps: [],
        });
      }
    }
  }

  // Add evidence-checked Gemini impact hypotheses not already represented by a matching file/symbol node
  const changedFileIds = Array.from(rawNodeMap.values())
    .filter((n) => n.kind === 'file' && n.impactState === 'changed')
    .map((n) => n.id);

  for (const [idx, hyp] of (input.aiReasoning?.impactExplanations ?? []).entries()) {
    const cleanFile = normalizePosix(hyp.affectedFile);
    const existingForSymbol = hyp.affectedSymbol
      ? Array.from(rawNodeMap.values()).find(
          (n) => n.filePath === cleanFile && n.label === hyp.affectedSymbol,
        )
      : undefined;
    const existingForFile = rawNodeMap.get(`file:${cleanFile}`);

    const targetNode = existingForSymbol ?? existingForFile;
    if (targetNode) {
      if (!targetNode.aiHyps.includes(hyp)) {
        targetNode.aiHyps.push(hyp);
      }
      if (targetNode.source === 'deterministic' && targetNode.impactState !== 'changed') {
        targetNode.source = 'mixed';
      }
      continue;
    }

    const aiNodeId = `ai:${cleanFile}:${hyp.affectedSymbol ?? idx}`;
    rawNodeMap.set(aiNodeId, {
      id: aiNodeId,
      label: hyp.affectedSymbol ? `${hyp.affectedSymbol}` : cleanFile,
      filePath: cleanFile,
      kind: hyp.affectedSymbol ? 'function' : 'file',
      impactState: 'transitively_affected',
      source: 'ai_inferred',
      confidence: hyp.confidence === 'high' ? 0.78 : hyp.confidence === 'medium' ? 0.6 : 0.42,
      vulns: [],
      aiHyps: [hyp],
    });

    const sourceAnchor = changedFileIds[0];
    if (sourceAnchor) {
      addEdge({
        id: `edge_ai_${idx + 1}`,
        sourceId: sourceAnchor,
        targetId: aiNodeId,
        relation: 'ai_inferred',
        source: 'ai_inferred',
        confidence: hyp.confidence === 'high' ? 0.78 : 0.55,
        directionLabel: 'AI-inferred impact',
      });
    }
  }

  // Compute hop depths from changed seeds along propagation direction:
  // For 'imports'/'calls'/'references', caller/importer depends on callee/target, so impact flows targetId -> sourceId.
  // For 'depends_on' and 'ai_inferred', impact flows sourceId -> targetId.
  const propagationAdj = new Map<string, string[]>();
  const addProp = (from: string, to: string) => {
    const list = propagationAdj.get(from) ?? [];
    list.push(to);
    propagationAdj.set(from, list);
  };

  for (const edge of edgeList) {
    if (edge.relation === 'depends_on' || edge.relation === 'ai_inferred') {
      addProp(edge.sourceId, edge.targetId);
    } else {
      addProp(edge.targetId, edge.sourceId);
    }
  }

  const depthById = new Map<string, number>();
  const bfsQueue: string[] = [];
  for (const n of rawNodeMap.values()) {
    if (n.impactState === 'changed') {
      depthById.set(n.id, 0);
      bfsQueue.push(n.id);
    }
  }

  while (bfsQueue.length > 0) {
    const curr = bfsQueue.shift()!;
    const currDepth = depthById.get(curr) ?? 0;
    for (const nextId of propagationAdj.get(curr) ?? []) {
      if (!depthById.has(nextId)) {
        depthById.set(nextId, currDepth + 1);
        bfsQueue.push(nextId);
      }
    }
  }

  // Fallback depths if edges were sparse
  for (const n of rawNodeMap.values()) {
    if (depthById.has(n.id)) continue;
    if (n.impactState === 'directly_affected') depthById.set(n.id, 1);
    else if (n.impactState === 'transitively_affected') depthById.set(n.id, 2);
  }

  // Build final EnrichedGraphNode objects
  const nodeById = new Map<string, EnrichedGraphNode>();

  for (const raw of rawNodeMap.values()) {
    const diff = diffByPath.get(raw.filePath);
    const fileSec = raw.kind === 'external_dependency' ? [] : securityByFile.get(raw.filePath) ?? [];
    const fileVulns = raw.kind === 'external_dependency' ? raw.vulns : vulnsByFile.get(raw.filePath) ?? [];

    let maxSeverity: SeverityLevel = 'none';
    for (const sf of fileSec) {
      maxSeverity = maxSeverityOf(maxSeverity, sf.severity);
    }
    for (const v of fileVulns) {
      const mapped = v.severity === 'unknown' ? 'medium' : v.severity;
      maxSeverity = maxSeverityOf(maxSeverity, mapped);
    }

    const hasSecurityRisk = fileSec.length > 0 || fileVulns.length > 0;
    const depth = depthById.get(raw.id) ?? null;

    let impactType: GraphImpactType;
    if (raw.kind === 'external_dependency') {
      impactType = 'external_dependency';
    } else if (raw.source === 'ai_inferred') {
      impactType = 'ai_inferred';
    } else if (raw.impactState === 'changed') {
      impactType = 'changed';
    } else if (raw.impactState === 'directly_affected' || depth === 1) {
      impactType = 'direct';
    } else if (raw.impactState === 'transitively_affected') {
      impactType = 'indirect';
    } else {
      impactType = 'unaffected';
    }

    let visualState: GraphVisualState;
    if (raw.kind === 'external_dependency') {
      visualState = hasSecurityRisk ? 'security_risk' : 'confirmed_impact';
    } else if (raw.source === 'ai_inferred') {
      visualState = 'ai_inferred';
    } else if (raw.impactState === 'changed') {
      visualState = 'changed';
    } else if (raw.impactState === 'unaffected') {
      visualState = hasSecurityRisk ? 'security_risk' : 'unaffected';
    } else {
      visualState = 'confirmed_impact';
    }

    const evidenceItems: NodeEvidenceItem[] = [];
    if (diff && raw.kind !== 'external_dependency') {
      const firstHunk = diff.hunks[0];
      evidenceItems.push({
        id: `ev_diff_${raw.id}`,
        kind: 'diff_hunk',
        title: `Diff (${diff.status}): +${diff.addedLines} / -${diff.removedLines} lines`,
        detail: firstHunk
          ? firstHunk.lines.slice(0, 4).join('\n')
          : `${diff.changedFunctions.length} changed function(s)`,
        line: firstHunk?.newStart || undefined,
        source: 'deterministic',
        verificationStatus: 'verified',
      });
    }
    for (const sf of fileSec) {
      evidenceItems.push({
        id: `ev_sec_${sf.id}_${raw.id}`,
        kind: 'security',
        title: `[${sf.severity.toUpperCase()}] ${sf.title}`,
        detail: sf.evidence,
        line: sf.line,
        source: sf.source,
        verificationStatus: sf.verificationStatus,
      });
    }
    for (const v of fileVulns) {
      evidenceItems.push({
        id: `ev_osv_${v.osvId}_${raw.id}`,
        kind: 'dependency',
        title: `${v.osvId} (${v.severity.toUpperCase()}) — ${v.packageName}@${v.version}`,
        detail: v.summary ?? (v.fixedVersions.length > 0 ? `Fixed in: ${v.fixedVersions.join(', ')}` : 'See OSV advisory'),
        source: 'deterministic',
        verificationStatus: 'verified',
      });
    }
    for (const [idx, hyp] of raw.aiHyps.entries()) {
      evidenceItems.push({
        id: `ev_ai_${idx}_${raw.id}`,
        kind: 'ai_hypothesis',
        title: `AI Hypothesis (${hyp.confidence}): ${hyp.title}`,
        detail: hyp.rationale,
        source: 'ai_inferred',
        verificationStatus: 'unverified',
      });
    }

    const verificationStatus: EnrichedGraphNode['verificationStatus'] =
      raw.source === 'ai_inferred'
        ? 'unverified'
        : fileSec.some((f) => f.verificationStatus === 'rejected')
          ? 'rejected'
          : 'verified';

    nodeById.set(raw.id, {
      id: raw.id,
      label: raw.label,
      filePath: raw.filePath,
      kind: raw.kind,
      visualState,
      impactType,
      depth,
      language:
        raw.kind === 'external_dependency'
          ? fileVulns[0]?.ecosystem ?? 'package'
          : inferLanguageDisplay(raw.filePath, diffByPath),
      changeStatus:
        raw.kind === 'external_dependency'
          ? 'external'
          : diff?.status ?? 'unchanged',
      addedLines: diff?.addedLines ?? 0,
      removedLines: diff?.removedLines ?? 0,
      changedFunctions: diff?.changedFunctions ?? [],
      changedClasses: diff?.changedClasses ?? [],
      modifiedImports: diff?.modifiedImports ?? [],
      securityFindings: fileSec,
      vulnerabilities: fileVulns,
      aiHypotheses: raw.aiHyps,
      evidenceItems,
      maxSeverity,
      hasSecurityRisk,
      isCriticalHotspot: false,
      confidence: raw.confidence,
      source: raw.source,
      verificationStatus,
      incomingEdges: [],
      outgoingEdges: [],
      collapsibleChildCount: 0,
    });
  }

  for (const edge of edgeList) {
    const src = nodeById.get(edge.sourceId);
    const dst = nodeById.get(edge.targetId);
    if (!src || !dst) continue;
    src.outgoingEdges.push(edge);
    dst.incomingEdges.push(edge);
  }

  // Determine critical impact hotspots & collapsible branch sizes deterministically
  for (const node of nodeById.values()) {
    const degree = node.incomingEdges.length + node.outgoingEdges.length;
    const propChildren = getDirectPropagationChildren(node.id, edgeList);
    node.collapsibleChildCount = propChildren.length;

    const severeSecurity = node.maxSeverity === 'critical' || node.maxSeverity === 'high';
    node.isCriticalHotspot =
      (node.impactType === 'changed' && propChildren.length >= 1) ||
      (degree >= 2 && severeSecurity) ||
      degree >= 3;
  }

  const enrichedNodes = Array.from(nodeById.values());
  const counts = {
    total: enrichedNodes.length,
    changed: enrichedNodes.filter((n) => n.impactType === 'changed').length,
    direct: enrichedNodes.filter((n) => n.impactType === 'direct').length,
    indirect: enrichedNodes.filter((n) => n.impactType === 'indirect').length,
    aiInferred: enrichedNodes.filter((n) => n.impactType === 'ai_inferred').length,
    externalDependencies: enrichedNodes.filter((n) => n.impactType === 'external_dependency').length,
    securityRiskNodes: enrichedNodes.filter((n) => n.hasSecurityRisk).length,
    unaffected: enrichedNodes.filter((n) => n.visualState === 'unaffected').length,
    hotspots: enrichedNodes.filter((n) => n.isCriticalHotspot).length,
  };

  return {
    nodes: enrichedNodes,
    edges: edgeList,
    nodeById,
    counts,
    dataCompleteness: {
      hasMissingDependencies:
        input.dependenciesStatus !== undefined && input.dependenciesStatus !== 'complete',
      dependenciesStatus: input.dependenciesStatus,
      aiStatus: input.aiReasoning?.status,
      hasPartialParsers: Boolean(
        input.languagesDetected?.some((l) => l.tier !== 'deep_ast'),
      ),
    },
  };
}

function getDirectPropagationChildren(nodeId: string, edges: EnrichedGraphEdge[]): string[] {
  const children: string[] = [];
  for (const edge of edges) {
    if (edge.relation === 'depends_on' || edge.relation === 'ai_inferred') {
      if (edge.sourceId === nodeId) children.push(edge.targetId);
    } else {
      if (edge.targetId === nodeId) children.push(edge.sourceId);
    }
  }
  return children;
}

export function computeFocusSubgraph(
  focusNodeId: string,
  edges: EnrichedGraphEdge[],
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>([focusNodeId]);
  const edgeIds = new Set<string>();

  // Traverse both upstream and downstream from focusNodeId
  const queueForward = [focusNodeId];
  const visitedForward = new Set<string>([focusNodeId]);
  while (queueForward.length > 0) {
    const curr = queueForward.shift()!;
    for (const e of edges) {
      if (e.sourceId === curr) {
        edgeIds.add(e.id);
        nodeIds.add(e.targetId);
        if (!visitedForward.has(e.targetId)) {
          visitedForward.add(e.targetId);
          queueForward.push(e.targetId);
        }
      }
    }
  }

  const queueBackward = [focusNodeId];
  const visitedBackward = new Set<string>([focusNodeId]);
  while (queueBackward.length > 0) {
    const curr = queueBackward.shift()!;
    for (const e of edges) {
      if (e.targetId === curr) {
        edgeIds.add(e.id);
        nodeIds.add(e.sourceId);
        if (!visitedBackward.has(e.sourceId)) {
          visitedBackward.add(e.sourceId);
          queueBackward.push(e.sourceId);
        }
      }
    }
  }

  return { nodeIds, edgeIds };
}

export function computeTraversalStages(
  graph: EnrichedImpactGraph,
): Array<{ depth: number; nodeIds: Set<string>; edgeIds: Set<string> }> {
  const maxDepth = graph.nodes.reduce(
    (max, n) => (n.depth !== null && n.depth > max ? n.depth : max),
    0,
  );
  const stages: Array<{ depth: number; nodeIds: Set<string>; edgeIds: Set<string> }> = [];
  const cumulativeNodes = new Set<string>();

  for (let d = 0; d <= maxDepth; d += 1) {
    for (const n of graph.nodes) {
      if (n.depth === d) {
        cumulativeNodes.add(n.id);
      }
    }
    const edgeIds = new Set<string>();
    for (const e of graph.edges) {
      if (cumulativeNodes.has(e.sourceId) && cumulativeNodes.has(e.targetId)) {
        edgeIds.add(e.id);
      }
    }
    stages.push({
      depth: d,
      nodeIds: new Set(cumulativeNodes),
      edgeIds,
    });
  }
  return stages;
}

export function layoutVisibleGraph(
  graph: EnrichedImpactGraph,
  options: GraphFilterOptions,
): PositionedGraph {
  const largeGraphLimit = options.largeGraphLimit ?? 40;
  const searchLower = options.search.trim().toLowerCase();

  // 1. Compute collapsed descendants (only hide downstream nodes reached through collapsed parents)
  const hiddenByCollapse = new Set<string>();
  const hiddenByCollapseByParent = new Map<string, number>();

  for (const collapsedId of options.collapsedNodeIds) {
    if (!graph.nodeById.has(collapsedId)) continue;
    const stack = [...getDirectPropagationChildren(collapsedId, graph.edges)];
    const hiddenForThisParent = new Set<string>();
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (curr === collapsedId || hiddenForThisParent.has(curr)) continue;
      const node = graph.nodeById.get(curr);
      if (!node || node.impactType === 'changed') continue;
      hiddenForThisParent.add(curr);
      hiddenByCollapse.add(curr);
      for (const next of getDirectPropagationChildren(curr, graph.edges)) {
        stack.push(next);
      }
    }
    if (hiddenForThisParent.size > 0) {
      hiddenByCollapseByParent.set(collapsedId, hiddenForThisParent.size);
    }
  }

  // 2. Apply user filters
  const filtered = graph.nodes.filter((node) => {
    if (hiddenByCollapse.has(node.id)) return false;

    if (searchLower) {
      const haystack = [
        node.label,
        node.filePath,
        node.language,
        ...node.vulnerabilities.map((v) => `${v.packageName} ${v.osvId}`),
        ...node.securityFindings.map((f) => `${f.title} ${f.category}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchLower)) return false;
    }

    if (options.impactType !== 'all') {
      if (options.impactType === 'security_risk') {
        if (!node.hasSecurityRisk) return false;
      } else if (node.impactType !== options.impactType) {
        return false;
      }
    }

    if (options.severity !== 'all') {
      if (node.maxSeverity !== options.severity) return false;
    }

    if (options.source !== 'all') {
      if (options.source === 'deterministic' && node.source === 'ai_inferred') return false;
      if (options.source === 'ai_inferred' && node.source === 'deterministic') return false;
    }

    return true;
  });

  // 3. Progressive large-graph cap
  let visibleNodes = filtered;
  let hiddenByCapCount = 0;
  if (!options.showAllLargeGraph && filtered.length > largeGraphLimit) {
    const prioritized = [...filtered].sort((a, b) => {
      const priority = (n: EnrichedGraphNode) =>
        (n.impactType === 'changed' ? 1000 : 0) +
        (n.hasSecurityRisk ? 400 : 0) +
        (n.isCriticalHotspot ? 200 : 0) +
        (n.depth !== null ? Math.max(0, 50 - n.depth * 10) : 0);
      return priority(b) - priority(a);
    });
    visibleNodes = prioritized.slice(0, largeGraphLimit);
    hiddenByCapCount = filtered.length - visibleNodes.length;
  }

  const visibleIdSet = new Set(visibleNodes.map((n) => n.id));
  const visibleEdges = graph.edges.filter(
    (e) => visibleIdSet.has(e.sourceId) && visibleIdSet.has(e.targetId),
  );

  // 4. Layered column layout by impact depth / category
  const columnMap = new Map<number, EnrichedGraphNode[]>();
  for (const node of visibleNodes) {
    let col: number;
    if (node.impactType === 'changed') {
      col = 0;
    } else if (node.impactType === 'external_dependency') {
      col = 3;
    } else if (node.impactType === 'ai_inferred') {
      col = 3;
    } else if (node.impactType === 'unaffected') {
      col = 4;
    } else if (node.depth !== null) {
      col = Math.min(3, Math.max(1, node.depth));
    } else {
      col = 2;
    }
    const list = columnMap.get(col) ?? [];
    list.push(node);
    columnMap.set(col, list);
  }

  const orderedCols = Array.from(columnMap.keys()).sort((a, b) => a - b);
  const positions = new Map<string, { x: number; y: number }>();

  orderedCols.forEach((colKey, visualColIdx) => {
    const colNodes = columnMap.get(colKey) ?? [];
    colNodes.sort((a, b) => {
      if (a.hasSecurityRisk !== b.hasSecurityRisk) return a.hasSecurityRisk ? -1 : 1;
      if (a.filePath !== b.filePath) return a.filePath.localeCompare(b.filePath);
      return a.label.localeCompare(b.label);
    });

    colNodes.forEach((node, rowIdx) => {
      positions.set(node.id, {
        x: visualColIdx * 320 + 36,
        y: rowIdx * 136 + 36,
      });
    });
  });

  // 5. Optional focus isolation highlighting
  let focusNodeIds: Set<string> | null = null;
  let focusEdgeIds: Set<string> | null = null;
  if (options.focusNodeId && visibleIdSet.has(options.focusNodeId)) {
    const sub = computeFocusSubgraph(options.focusNodeId, visibleEdges);
    focusNodeIds = sub.nodeIds;
    focusEdgeIds = sub.edgeIds;
  }

  return {
    visibleNodes,
    visibleEdges,
    positions,
    hiddenByCapCount,
    hiddenByCollapseByParent,
    focusNodeIds,
    focusEdgeIds,
  };
}

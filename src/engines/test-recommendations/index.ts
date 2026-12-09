import type { DependencyAnalysisResult } from '@/engines/dependency-analysis';
import type { DiffAnalysisResult } from '@/engines/diff-analysis';
import type { ImpactAnalysisResult } from '@/engines/impact-analysis';
import { NON_CODE_LANGUAGE_IDS } from '@/engines/language-detection/registry';
import type { GeminiRegressionTest, SecurityFinding } from '@/types/analysis';

export interface DeterministicTestRecommendationInput {
  diff: DiffAnalysisResult;
  impact: ImpactAnalysisResult;
  securityFindings: SecurityFinding[];
  dependencies: DependencyAnalysisResult;
}

const MAX_DETERMINISTIC_RECOMMENDATIONS = 10;

export function generateDeterministicRegressionTests(
  input: DeterministicTestRecommendationInput,
): GeminiRegressionTest[] {
  const recommendations: GeminiRegressionTest[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (rec: GeminiRegressionTest) => {
    if (recommendations.length >= MAX_DETERMINISTIC_RECOMMENDATIONS) return;
    const key = `${rec.targetFile}::${rec.targetSymbol ?? ''}::${rec.title.toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    recommendations.push(rec);
  };

  const securityFiles = new Set(input.securityFindings.map((f) => f.filePath));
  const hasDownstreamImpact = input.impact.affectedModulesCount > 0;

  // 1. Prioritize verified security remediations
  for (const finding of input.securityFindings.slice(0, 3)) {
    pushUnique({
      title: `Verify remediation and negative cases for ${finding.title}`,
      targetFile: finding.filePath,
      priority: finding.severity === 'critical' || finding.severity === 'high' ? 'high' : 'medium',
      rationale: `Static/secret check flagged ${finding.category}${finding.line ? ` at line ${finding.line}` : ''}. Assert unsafe inputs/secrets are blocked or safely sanitized.`,
    });
  }

  // 2. Changed functions & classes in executable source files
  for (const df of input.diff.files) {
    if (NON_CODE_LANGUAGE_IDS.has(df.languageId)) continue;

    for (const fnName of df.changedFunctions.slice(0, 3)) {
      pushUnique({
        title: `Test changed function ${fnName} in ${df.path}`,
        targetFile: df.path,
        targetSymbol: fnName,
        priority: hasDownstreamImpact || securityFiles.has(df.path) ? 'high' : 'medium',
        rationale: `Function ${fnName} was ${df.status} (+${df.addedLines}/-${df.removedLines} lines). Cover expected outputs, boundary cases, and error paths.`,
      });
    }

    for (const clsName of df.changedClasses.slice(0, 2)) {
      pushUnique({
        title: `Verify class contract for ${clsName} in ${df.path}`,
        targetFile: df.path,
        targetSymbol: clsName,
        priority: hasDownstreamImpact ? 'high' : 'medium',
        rationale: `Class/interface ${clsName} changed (${df.addedLines + df.removedLines} modified lines); verify callers construct and invoke methods without regressions.`,
      });
    }
  }

  // 3. Downstream directly/transitively affected symbols & modules
  const downstreamNodes = input.impact.nodes.filter(
    (n) => n.impactState === 'directly_affected' || n.impactState === 'transitively_affected',
  );
  // Symbols first, then module files
  const sortedDownstream = [...downstreamNodes].sort((a, b) => {
    const kindScore = (k: string) => (k === 'file' || k === 'module' ? 1 : 0);
    const stateScore = (s: string) => (s === 'directly_affected' ? 0 : 1);
    return stateScore(a.impactState) - stateScore(b.impactState) || kindScore(a.kind) - kindScore(b.kind);
  });

  for (const node of sortedDownstream.slice(0, 4)) {
    const isSymbol = node.kind !== 'file' && node.kind !== 'module';
    pushUnique({
      title: `Run downstream regression check for ${isSymbol ? `${node.label} in ` : ''}${node.filePath}`,
      targetFile: node.filePath,
      ...(isSymbol ? { targetSymbol: node.label } : {}),
      priority: node.impactState === 'directly_affected' ? 'high' : 'medium',
      rationale: `Deterministically linked as ${node.impactState.replace('_', ' ')} via import/call graph edges; confirm upstream behavioral changes do not break this dependent.`,
    });
  }

  // 4. Dependency vulnerability upgrade verification
  for (const vuln of input.dependencies.vulnerabilities.slice(0, 2)) {
    pushUnique({
      title: `Validate compatibility after upgrading ${vuln.packageName} (${vuln.osvId})`,
      targetFile: vuln.filePath,
      priority: vuln.severity === 'critical' || vuln.severity === 'high' ? 'high' : 'medium',
      rationale: `${vuln.packageName}@${vuln.version} matched ${vuln.osvId}${vuln.fixedVersions[0] ? `; verify runtime compatibility with fixed release ${vuln.fixedVersions[0]}` : ''}.`,
    });
  }

  // 5. Fallback for modified files without extracted functions (configs, manifests, partial files)
  if (recommendations.length < 3) {
    for (const df of input.diff.files.slice(0, 4)) {
      if (df.status === 'removed' || df.languageId === 'documentation') continue;
      pushUnique({
        title: `Verify integration behavior after ${df.status} ${df.path}`,
        targetFile: df.path,
        priority: df.modifiedImports.length > 0 ? 'medium' : 'low',
        rationale: `File was ${df.status} (+${df.addedLines}/-${df.removedLines} lines); add or run targeted tests covering its consumers.`,
      });
    }
  }

  return recommendations;
}

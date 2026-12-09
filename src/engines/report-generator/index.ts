import type { DependencyAnalysisResult } from '@/engines/dependency-analysis';
import type { DiffAnalysisResult } from '@/engines/diff-analysis';
import type { EvidenceValidationResult } from '@/engines/evidence-validation';
import type { ImpactAnalysisResult } from '@/engines/impact-analysis';
import type { ProjectLanguageSummary } from '@/engines/language-detection/detector';
import { NON_CODE_LANGUAGE_IDS } from '@/engines/language-detection/registry';
import type { GeminiReasoningResult } from '@/integrations/gemini/client';
import type {
  CapabilityTier,
  CodeSnapshotPair,
  DependencyStatus,
  EngineeringImpactReport,
  ParsedFile,
  StageDurations,
} from '@/types/analysis';

export interface ReportAssemblyInput {
  snapshot: CodeSnapshotPair;
  languageSummary: ProjectLanguageSummary;
  afterParsed: ParsedFile[];
  diff: DiffAnalysisResult;
  impact: ImpactAnalysisResult;
  secretsRedactedCount: number;
  dependencies: DependencyAnalysisResult;
  gemini: GeminiReasoningResult;
  evidence: EvidenceValidationResult;
  meta?: {
    totalMs: number;
    stageDurationsMs: StageDurations;
  };
}

export interface ConfidenceDerivationInput {
  fileTiers: CapabilityTier[];
  aiStatus: 'completed' | 'unavailable' | 'failed';
  dependencyStatus: DependencyStatus;
  hasUncertainFiles: boolean;
}

/**
 * Pure confidence derivation rule:
 * - If no files or all source files are unsupported -> "low".
 * - Any partial_structural/lexical/unsupported file, uncertain file, AI != "completed",
 *   or dependencyStatus != "complete" caps confidence at "medium".
 * - "high" requires all code files at "deep_ast", no uncertain files, AI "completed",
 *   and dependencyStatus "complete".
 */
export function deriveOverallConfidence(
  input: ConfidenceDerivationInput,
): 'high' | 'medium' | 'low' {
  if (input.fileTiers.length === 0) {
    return 'low';
  }

  const allUnsupported = input.fileTiers.every((t) => t === 'unsupported');
  if (allUnsupported) {
    return 'low';
  }

  const allDeepAst = input.fileTiers.every((t) => t === 'deep_ast');
  if (
    !allDeepAst ||
    input.hasUncertainFiles ||
    input.aiStatus !== 'completed' ||
    input.dependencyStatus !== 'complete'
  ) {
    return 'medium';
  }

  return 'high';
}

function computeRiskScore(input: ReportAssemblyInput): {
  score: number;
  level: EngineeringImpactReport['executiveSummary']['overallRiskLevel'];
} {
  let score = 10;
  score += Math.min(25, input.diff.files.length * 4);
  score += Math.min(20, input.impact.affectedModulesCount * 5);

  for (const f of input.evidence.securityFindings) {
    if (f.severity === 'critical') score += 25;
    else if (f.severity === 'high') score += 15;
    else if (f.severity === 'medium') score += 8;
    else score += 3;
  }

  for (const v of input.dependencies.vulnerabilities) {
    if (v.severity === 'critical') score += 20;
    else if (v.severity === 'high') score += 12;
    else score += 6;
  }

  const clamped = Math.min(100, Math.max(0, score));
  const level =
    clamped >= 75 ? 'critical' : clamped >= 50 ? 'high' : clamped >= 25 ? 'medium' : 'low';
  return { score: clamped, level };
}

export function generateEngineeringReport(input: ReportAssemblyInput): EngineeringImpactReport {
  const { score, level } = computeRiskScore(input);
  const informationalNotes: string[] = [];
  const limitations = new Set<string>();

  // Informational context (neutral facts, not degraded warnings)
  informationalNotes.push(
    input.dependencies.manifestsScanned.length > 0
      ? `Checked ${input.dependencies.manifestsScanned.length} manifest/lockfile(s) (${input.dependencies.manifestsScanned.join(', ')}) against OSV.dev.`
      : 'No supported dependency manifests or lockfiles (package.json, package-lock.json, requirements.txt, pyproject.toml, go.mod, Cargo.toml) were present in the modified snapshot.',
  );
  informationalNotes.push(`Dependency version basis: ${input.dependencies.versionBasis}`);

  // Degraded-service & parser limitations
  const nonCodeSummarized = new Set<string>();
  for (const pf of input.afterParsed) {
    if (NON_CODE_LANGUAGE_IDS.has(pf.languageId) && pf.languageId !== 'unknown') {
      if (!nonCodeSummarized.has(pf.languageId)) {
        nonCodeSummarized.add(pf.languageId);
        const firstLim = pf.limitations[0];
        if (firstLim) {
          informationalNotes.push(`${pf.languageId}: ${firstLim}`);
        }
      }
      continue;
    }
    for (const lim of pf.limitations) {
      limitations.add(`${pf.path}: ${lim}`);
    }
  }
  if (input.languageSummary.uncertainFiles.length > 0) {
    limitations.add(
      `Low language detection confidence for: ${input.languageSummary.uncertainFiles.join(', ')}.`,
    );
  }
  if (input.dependencies.warning) {
    limitations.add(input.dependencies.warning);
  }
  if (input.gemini.status !== 'completed' && input.gemini.reason) {
    limitations.add(input.gemini.reason);
  }

  const executableFileTiers = input.afterParsed
    .filter((pf) => !NON_CODE_LANGUAGE_IDS.has(pf.languageId))
    .map((pf) => pf.capabilityTier);
  const effectiveTiers =
    executableFileTiers.length > 0
      ? executableFileTiers
      : input.afterParsed.map((pf) => pf.capabilityTier);

  const overallConfidence = deriveOverallConfidence({
    fileTiers: effectiveTiers,
    aiStatus: input.gemini.status,
    dependencyStatus: input.dependencies.status,
    hasUncertainFiles: input.languageSummary.uncertainFiles.length > 0,
  });

  const scoreCaveats: string[] = [];
  if (input.dependencies.status === 'unavailable') {
    scoreCaveats.push(
      'riskScore and riskLevel were computed without a complete dependency check (OSV.dev unavailable).',
    );
  } else if (input.dependencies.status === 'partial') {
    scoreCaveats.push(
      'riskScore and riskLevel were computed with only a partial OSV.dev dependency check (time budget or lookup cap reached).',
    );
  }

  const recommendedActions: string[] = [];
  if (input.secretsRedactedCount > 0) {
    recommendedActions.push(
      `Rotate ${input.secretsRedactedCount} detected secret(s) immediately and move them to server-side environment variables.`,
    );
  }
  if (input.dependencies.vulnerabilities.length > 0) {
    recommendedActions.push(
      `Upgrade ${input.dependencies.vulnerabilities.length} unique vulnerable dependency issue(s) flagged by OSV.dev.`,
    );
  }
  if (input.dependencies.status !== 'complete') {
    recommendedActions.push(
      'Re-run dependency vulnerability checks once OSV.dev connectivity/budget completes.',
    );
  }
  if (input.evidence.regressionTests.length > 0) {
    recommendedActions.push(
      `Author and execute the ${input.evidence.regressionTests.length} recommended regression test case(s) (currently not executed).`,
    );
  }
  if (input.impact.affectedModulesCount > 0) {
    recommendedActions.push(
      `Review ${input.impact.affectedModulesCount} downstream dependent module(s) identified in the impact graph.`,
    );
  }
  if (recommendedActions.length === 0) {
    recommendedActions.push('Proceed with standard code review and run your repository test suite.');
  }

  const depHeadlinePart =
    input.dependencies.status === 'complete'
      ? `${input.dependencies.vulnerabilities.length} dependency issue(s)`
      : input.dependencies.status === 'partial'
        ? `partial dependency check (${input.dependencies.vulnerabilities.length} resolved)`
        : 'dependency check unavailable';

  const headline = `${input.diff.files.length} changed file(s), ${input.impact.affectedModulesCount} downstream module(s) affected, ${input.evidence.securityFindings.length} security finding(s), ${depHeadlinePart}.`;

  const depSummarySentence =
    input.dependencies.status === 'complete'
      ? `Found ${input.dependencies.vulnerabilities.length} unique OSV.dev dependency issue(s).`
      : input.dependencies.status === 'partial'
        ? `Dependency vulnerability check was partial (${input.dependencies.vulnerabilities.length} unique issue(s) resolved before budget/cap limit).`
        : 'Dependency vulnerability check could not be completed (OSV.dev unavailable).';

  const deterministicSummary = [
    `Analyzed ${input.snapshot.afterFiles.length} file(s) across ${input.languageSummary.languages.length} language group(s).`,
    `Detected ${input.diff.files.length} modified/added/removed file(s), ${input.impact.affectedModulesCount} downstream affected module(s),`,
    `and ${input.evidence.securityFindings.length} static/secret security finding(s).`,
    depSummarySentence,
  ].join(' ');

  return {
    reportId: `rep_${crypto.randomUUID()}`,
    sourceType: input.snapshot.sourceType,
    projectName: input.snapshot.projectName,
    generatedAt: new Date().toISOString(),
    executiveSummary: {
      headline,
      overallRiskLevel: level,
      riskScore: score,
      scoreCaveats,
      summaryText:
        input.gemini.status === 'completed' && input.gemini.output
          ? input.gemini.output.changeSummary
          : deterministicSummary,
      aiStatus: input.gemini.status,
    },
    languages: {
      detected: input.languageSummary.languages.map((l) => ({
        languageId: l.languageId,
        fileCount: l.fileCount,
        tier: l.tier,
        confidence: l.confidence,
      })),
      limitations: Array.from(limitations).slice(0, 20),
    },
    diff: {
      files: input.diff.files,
    },
    impact: {
      nodes: input.impact.nodes,
      edges: input.impact.edges,
      affectedModulesCount: input.impact.affectedModulesCount,
    },
    security: {
      secretsRedactedCount: input.secretsRedactedCount,
      findings: input.evidence.securityFindings,
    },
    dependencies: {
      status: input.dependencies.status,
      versionBasis: input.dependencies.versionBasis,
      manifestsScanned: input.dependencies.manifestsScanned,
      vulnerabilities: input.dependencies.vulnerabilities,
      ...(input.dependencies.warning ? { warning: input.dependencies.warning } : {}),
    },
    aiReasoning: {
      status: input.gemini.status,
      changeExplanation: input.gemini.output?.changeSummary,
      impactExplanations: input.evidence.impactExplanations,
      regressionTests: input.evidence.regressionTests,
      improvements: input.gemini.output?.improvements ?? [],
      reason: input.gemini.reason,
    },
    confidenceAndLimitations: {
      overallConfidence,
      informationalNotes,
      limitations: Array.from(limitations).slice(0, 20),
      unverifiedFindingsRejected: input.evidence.unverifiedFindingsRejected,
    },
    recommendedActions,
    ...(input.meta ? { meta: input.meta } : {}),
  };
}

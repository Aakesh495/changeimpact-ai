import type { DependencyAnalysisResult } from '@/engines/dependency-analysis';
import type { DiffAnalysisResult } from '@/engines/diff-analysis';
import type { EvidenceValidationResult } from '@/engines/evidence-validation';
import type { ImpactAnalysisResult } from '@/engines/impact-analysis';
import type { ProjectLanguageSummary } from '@/engines/language-detection/detector';
import type { GeminiReasoningResult } from '@/integrations/gemini/client';
import type { CodeSnapshotPair, EngineeringImpactReport, ParsedFile } from '@/types/analysis';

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
  const limitations = new Set<string>();

  for (const pf of input.afterParsed) {
    for (const lim of pf.limitations) {
      limitations.add(`${pf.path}: ${lim}`);
    }
  }
  if (input.languageSummary.uncertainFiles.length > 0) {
    limitations.add(
      `Low language detection confidence for: ${input.languageSummary.uncertainFiles.join(', ')}.`,
    );
  }
  if (input.dependencies.degradedNote) {
    limitations.add(input.dependencies.degradedNote);
  }
  if (input.gemini.status !== 'completed' && input.gemini.reason) {
    limitations.add(input.gemini.reason);
  }

  const hasDeepAst = input.languageSummary.languages.some((l) => l.tier === 'deep_ast');
  const overallConfidence: EngineeringImpactReport['confidenceAndLimitations']['overallConfidence'] =
    hasDeepAst && input.languageSummary.uncertainFiles.length === 0
      ? 'high'
      : input.languageSummary.languages.some((l) => l.tier === 'partial_structural')
        ? 'medium'
        : 'low';

  const recommendedActions: string[] = [];
  if (input.secretsRedactedCount > 0) {
    recommendedActions.push(
      `Rotate ${input.secretsRedactedCount} detected secret(s) immediately and move them to server-side environment variables.`,
    );
  }
  if (input.dependencies.vulnerabilities.length > 0) {
    recommendedActions.push(
      `Upgrade ${input.dependencies.vulnerabilities.length} vulnerable dependency package(s) flagged by OSV.dev.`,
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

  const headline = `${input.diff.files.length} changed file(s), ${input.impact.affectedModulesCount} downstream module(s) affected, ${input.evidence.securityFindings.length} security finding(s).`;

  const deterministicSummary = [
    `Analyzed ${input.snapshot.afterFiles.length} file(s) across ${input.languageSummary.languages.length} language group(s).`,
    `Detected ${input.diff.files.length} modified/added/removed file(s), ${input.impact.affectedModulesCount} downstream affected module(s),`,
    `${input.evidence.securityFindings.length} static/secret security finding(s), and ${input.dependencies.vulnerabilities.length} OSV.dev dependency issue(s).`,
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
      manifestsScanned: input.dependencies.manifestsScanned,
      vulnerabilities: input.dependencies.vulnerabilities,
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
      notes: Array.from(limitations).slice(0, 20),
      unverifiedFindingsRejected: input.evidence.unverifiedFindingsRejected,
    },
    recommendedActions,
  };
}

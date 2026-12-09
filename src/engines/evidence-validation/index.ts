import type { CCRProject } from '@/engines/code-intelligence';
import type { GeminiReasoningResult } from '@/integrations/gemini/client';
import type {
  CodeFileEntry,
  EngineeringImpactReport,
  GeminiImpactHypothesis,
  SecurityFinding,
} from '@/types/analysis';

export interface EvidenceValidationResult {
  securityFindings: SecurityFinding[];
  impactExplanations: GeminiImpactHypothesis[];
  regressionTests: EngineeringImpactReport['aiReasoning']['regressionTests'];
  unverifiedFindingsRejected: number;
}

export function validateReportEvidence(
  files: CodeFileEntry[],
  graph: CCRProject,
  rawSecurityFindings: SecurityFinding[],
  geminiResult: GeminiReasoningResult,
): EvidenceValidationResult {
  const fileLineCounts = new Map<string, number>();
  for (const file of files) {
    fileLineCounts.set(file.path, file.content.split(/\r?\n/).length);
  }

  const symbolNamesByFile = new Map<string, Set<string>>();
  for (const parsedFile of graph.files) {
    symbolNamesByFile.set(
      parsedFile.path,
      new Set(parsedFile.symbols.map((s) => s.name)),
    );
  }

  let unverifiedFindingsRejected = 0;

  // 1. Verify deterministic security findings
  const securityFindings: SecurityFinding[] = [];
  for (const finding of rawSecurityFindings) {
    const lineMax = fileLineCounts.get(finding.filePath);
    if (lineMax === undefined) {
      unverifiedFindingsRejected += 1;
      continue;
    }
    if (finding.line !== undefined && (finding.line < 1 || finding.line > lineMax)) {
      unverifiedFindingsRejected += 1;
      continue;
    }
    securityFindings.push(finding);
  }

  // 2. Verify Gemini AI impact hypotheses and regression test targets
  const impactExplanations: GeminiImpactHypothesis[] = [];
  const regressionTests: EngineeringImpactReport['aiReasoning']['regressionTests'] = [];

  if (geminiResult.status === 'completed' && geminiResult.output) {
    for (const hyp of geminiResult.output.impactExplanations) {
      if (!fileLineCounts.has(hyp.affectedFile)) {
        unverifiedFindingsRejected += 1;
        continue;
      }
      if (hyp.affectedSymbol) {
        const syms = symbolNamesByFile.get(hyp.affectedFile);
        if (syms && syms.size > 0 && !syms.has(hyp.affectedSymbol)) {
          impactExplanations.push({ ...hyp, confidence: 'low' });
          continue;
        }
      }
      impactExplanations.push(hyp);
    }

    geminiResult.output.regressionTests.forEach((test, idx) => {
      if (!fileLineCounts.has(test.targetFile)) {
        unverifiedFindingsRejected += 1;
        return;
      }
      const syms = symbolNamesByFile.get(test.targetFile);
      const symbolVerified =
        !test.targetSymbol || Boolean(syms && syms.has(test.targetSymbol));

      regressionTests.push({
        id: `test_rec_${idx + 1}`,
        title: test.title,
        targetFile: test.targetFile,
        targetSymbol: test.targetSymbol,
        priority: test.priority,
        rationale: test.rationale,
        executionStatus: 'recommended_not_executed',
        verificationStatus: symbolVerified ? 'verified' : 'unverified',
      });
    });
  }

  return {
    securityFindings,
    impactExplanations,
    regressionTests,
    unverifiedFindingsRejected,
  };
}

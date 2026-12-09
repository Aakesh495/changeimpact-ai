import { buildCodeIntelligenceGraph } from '@/engines/code-intelligence';
import { analyzeDependencies } from '@/engines/dependency-analysis';
import { analyzeSnapshotDiff } from '@/engines/diff-analysis';
import { validateReportEvidence } from '@/engines/evidence-validation';
import { analyzeChangeImpact } from '@/engines/impact-analysis';
import { summarizeProjectLanguages } from '@/engines/language-detection/detector';
import { ParserManager } from '@/engines/parsers/manager';
import { generateEngineeringReport } from '@/engines/report-generator';
import { runStaticSecurityRules } from '@/engines/security-analysis/rules';
import { scanAndRedactSecrets } from '@/engines/security-analysis/secrets';
import { GeminiClient, type GeminiReasoningResult } from '@/integrations/gemini/client';
import { OsvClient } from '@/integrations/osv/client';
import { CodeSnapshotPairSchema } from '@/lib/validation';
import type { CodeSnapshotPair, EngineeringImpactReport } from '@/types/analysis';

export interface PipelineDependencies {
  geminiClient?: Pick<GeminiClient, 'generateImpactReasoning'>;
  osvClient?: Pick<OsvClient, 'queryBatch'>;
  includeAiExplanation?: boolean;
}

/**
 * Single Unified Analysis Pipeline.
 * Every input source (file/zip upload, dual-snippet, GitHub PR, controlled demo)
 * normalizes to CodeSnapshotPair and executes this exact pipeline.
 */
export async function analyzeCodeSnapshotPair(
  rawSnapshot: CodeSnapshotPair,
  deps: PipelineDependencies = {},
): Promise<EngineeringImpactReport> {
  const snapshot = CodeSnapshotPairSchema.parse(rawSnapshot);
  const includeAi = deps.includeAiExplanation ?? true;

  // 1. Language Detection
  const beforeLangs = summarizeProjectLanguages(snapshot.beforeFiles);
  const afterLangs = summarizeProjectLanguages(snapshot.afterFiles);

  // 2. Parser Manager (AST / Structural / Lexical, never executing uploaded code)
  const parserManager = new ParserManager();
  const beforeParsed = parserManager.parseProjectFiles(snapshot.beforeFiles, beforeLangs.perFile);
  const afterParsed = parserManager.parseProjectFiles(snapshot.afterFiles, afterLangs.perFile);

  // 3. Code Intelligence Graph (CCR)
  const afterGraph = buildCodeIntelligenceGraph(afterParsed);

  // 4. Diff Analyzer
  const diff = analyzeSnapshotDiff(snapshot.beforeFiles, snapshot.afterFiles, beforeParsed, afterParsed);

  // 5. Change Impact Analyzer
  const impact = analyzeChangeImpact(diff, afterGraph);

  // 6. Security Analyzer: Secret Scanning & Redaction MUST happen before any AI prompt
  const secretScan = scanAndRedactSecrets(snapshot.afterFiles);
  const ruleFindings = runStaticSecurityRules(secretScan.redactedFiles, afterLangs.perFile);
  const allSecurityFindings = [...secretScan.findings, ...ruleFindings];

  // 7. Dependency Vulnerability Lookup (OSV.dev)
  const osvClient = deps.osvClient ?? new OsvClient();
  const dependencies = await analyzeDependencies(snapshot.afterFiles, osvClient);

  // 8. Redacted Diff Excerpt & Gemini Reasoning
  let geminiResult: GeminiReasoningResult = {
    status: 'unavailable',
    reason: includeAi
      ? 'Gemini reasoning skipped or not configured.'
      : 'AI reasoning disabled by request.',
  };

  if (includeAi) {
    const geminiClient = deps.geminiClient ?? new GeminiClient();
    const redactedMap = new Map(secretScan.redactedFiles.map((f) => [f.path, f.content]));
    const rawDiffExcerpt = diff.files
      .map((df) => {
        const hunksText = df.hunks.map((h) => h.lines.join('\n')).join('\n...\n');
        const safeSnippet = hunksText || (redactedMap.get(df.path) ?? '').slice(0, 600);
        return `### ${df.path} (${df.status})\n${safeSnippet}`;
      })
      .join('\n\n');

    // Defense-in-depth: guarantee diff hunks (both added and removed lines) are redacted before Gemini
    const redactedDiffScan = scanAndRedactSecrets([
      { path: 'redacted-diff-excerpt.diff', content: rawDiffExcerpt },
    ]);
    const redactedDiffExcerpt = redactedDiffScan.redactedFiles[0]?.content ?? '';

    try {
      geminiResult = await geminiClient.generateImpactReasoning({
        projectName: snapshot.projectName,
        languagesSummary: afterLangs.summary.languages
          .map((l) => `${l.displayName}: ${l.fileCount} file(s) [${l.tier}]`)
          .join('\n'),
        changedFilesSummary: diff.files
          .map(
            (f) =>
              `${f.path} (${f.status}) funcs=[${f.changedFunctions.join(',')}] imports=[${f.modifiedImports.join(',')}]`,
          )
          .join('\n'),
        impactGraphSummary: `Affected modules: ${impact.affectedModulesCount}; Nodes: ${impact.nodes
          .slice(0, 30)
          .map((n) => `${n.label}(${n.impactState})`)
          .join(', ')}`,
        securityFindingsSummary:
          allSecurityFindings
            .map((s) => `${s.severity}: ${s.title} at ${s.filePath}:${s.line ?? 0}`)
            .join('\n') || 'None',
        redactedDiffExcerpt,
      });
    } catch (error) {
      geminiResult = {
        status: 'failed',
        reason: error instanceof Error ? error.message : 'Gemini request failed.',
      };
    }
  }

  // 9. Evidence Validator
  const evidence = validateReportEvidence(
    snapshot.afterFiles,
    afterGraph,
    allSecurityFindings,
    geminiResult,
  );

  // 10. Engineering Report Generator
  return generateEngineeringReport({
    snapshot,
    languageSummary: afterLangs.summary,
    afterParsed,
    diff,
    impact,
    secretsRedactedCount: secretScan.secretsRedactedCount,
    dependencies,
    gemini: geminiResult,
    evidence,
  });
}

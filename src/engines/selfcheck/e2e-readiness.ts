import { analyzeCodeSnapshotPair } from '@/engines/pipeline';
import { GeminiClient, GeminiIntegrationError } from '@/integrations/gemini/client';
import {
  getSharedGitHubClient,
  GitHubClient,
  GitHubIntegrationError,
} from '@/integrations/github/client';
import { getSharedOsvClient, type OsvClient } from '@/integrations/osv/client';
import { getEnvPresence, getServerEnv } from '@/lib/env';
import { getDemoScenario } from '@/lib/fixtures/demo-scenario';
import { EngineeringImpactReportSchema } from '@/lib/validation';
import type { CodeFileEntry, EngineeringImpactReport, SelfCheckStatus } from '@/types/analysis';

export const DEFAULT_CONTROLLED_PUBLIC_PR_URL = 'https://github.com/octocat/Hello-World/pull/1';

export interface E2EStepOutcome {
  status: SelfCheckStatus;
  details: string;
  checkedAt: string;
}

export interface E2EReadinessResult {
  checkedAt: string;
  prUrl: string;
  geminiGeneration: E2EStepOutcome;
  githubPrRetrieval: E2EStepOutcome;
  pipelineAndEvidence: E2EStepOutcome;
  reportId?: string;
}

export interface RunE2EReadinessOptions {
  rawEnv?: Record<string, string | undefined>;
  prUrl?: string;
  geminiClient?: Pick<GeminiClient, 'generateImpactReasoning' | 'isConfigured'>;
  githubClient?: Pick<GitHubClient, 'fetchPullRequestSnapshot'>;
  osvClient?: Pick<OsvClient, 'queryBatch'>;
}

function verifyReportGrounding(
  report: EngineeringImpactReport,
  snapshotPaths: Set<string>,
): { grounded: boolean; reason: string } {
  const schemaCheck = EngineeringImpactReportSchema.safeParse(report);
  if (!schemaCheck.success) {
    return {
      grounded: false,
      reason: `Report failed schema validation: ${schemaCheck.error.issues[0]?.message ?? 'invalid report'}`,
    };
  }

  if (report.diff.files.length === 0 && report.impact.nodes.length === 0) {
    return {
      grounded: false,
      reason: 'Pipeline produced 0 changed files and 0 impact nodes.',
    };
  }

  for (const df of report.diff.files) {
    if (!snapshotPaths.has(df.path)) {
      return {
        grounded: false,
        reason: `Report diff references ungrounded file path: ${df.path}`,
      };
    }
  }

  for (const hyp of report.aiReasoning.impactExplanations) {
    if (!snapshotPaths.has(hyp.affectedFile)) {
      return {
        grounded: false,
        reason: `Evidence validator allowed ungrounded AI file reference: ${hyp.affectedFile}`,
      };
    }
  }

  for (const testRec of report.aiReasoning.regressionTests) {
    if (!snapshotPaths.has(testRec.targetFile)) {
      return {
        grounded: false,
        reason: `Evidence validator allowed ungrounded regression test file: ${testRec.targetFile}`,
      };
    }
  }

  const hasVerifiedDeterministic =
    report.diff.files.length > 0 ||
    report.impact.nodes.length > 0 ||
    report.security.findings.some((f) => f.verificationStatus === 'verified');

  if (!hasVerifiedDeterministic) {
    return {
      grounded: false,
      reason: 'Report contains no deterministic grounded diff, impact, or security findings.',
    };
  }

  return {
    grounded: true,
    reason: `Report ${report.reportId} passed schema validation with ${report.diff.files.length} diff file(s), ${report.impact.nodes.length} impact node(s), and ${report.confidenceAndLimitations.unverifiedFindingsRejected} rejected unverified AI claim(s).`,
  };
}

/**
 * Executes an isolated end-to-end integration readiness check separate from lightweight connectivity probes:
 * 1. Retrieves an actual public PR and its changed files (SSRF-validated).
 * 2. Processes retrieved changes through the unified analysis pipeline.
 * 3. Verifies Gemini generates a schema-valid structured response.
 * 4. Verifies Evidence Validator + report grounding against real snapshot paths.
 */
export async function runEndToEndIntegrationCheck(
  options: RunE2EReadinessOptions = {},
): Promise<E2EReadinessResult> {
  const checkedAt = new Date().toISOString();
  const rawEnv = options.rawEnv ?? process.env;
  const env = getEnvPresence(rawEnv);
  const serverEnv = getServerEnv(rawEnv);
  const prUrl = options.prUrl ?? DEFAULT_CONTROLLED_PUBLIC_PR_URL;

  const geminiConfigured =
    options.geminiClient !== undefined
      ? options.geminiClient.isConfigured()
      : env.geminiConfigured;
  const githubConfigured =
    options.githubClient !== undefined ? true : env.githubTokenConfigured;

  const geminiClient =
    options.geminiClient ??
    new GeminiClient({
      apiKey: serverEnv.geminiApiKey ?? '',
      model: serverEnv.geminiModel ?? '',
    });
  const githubClient =
    options.githubClient ??
    (options.rawEnv
      ? new GitHubClient({ token: serverEnv.githubToken ?? '' })
      : getSharedGitHubClient());
  const osvClient = options.osvClient ?? getSharedOsvClient();

  let githubPrRetrieval: E2EStepOutcome;
  const prBeforeFiles: CodeFileEntry[] = [];
  const prAfterFiles: CodeFileEntry[] = [];
  let retrievedProjectName = '';

  if (!githubConfigured) {
    githubPrRetrieval = {
      status: 'not_configured',
      details:
        'GITHUB_TOKEN is not configured; authenticated public PR end-to-end retrieval was not executed.',
      checkedAt,
    };
  } else {
    try {
      const snapshot = await githubClient.fetchPullRequestSnapshot(prUrl);
      for (const file of snapshot.files) {
        if (file.beforeContent !== undefined) {
          prBeforeFiles.push({ path: file.path, content: file.beforeContent });
        }
        if (file.afterContent !== undefined) {
          prAfterFiles.push({ path: file.path, content: file.afterContent });
        }
      }

      if (snapshot.files.length === 0 || (prBeforeFiles.length === 0 && prAfterFiles.length === 0)) {
        githubPrRetrieval = {
          status: 'failed',
          details: `GitHub PR (${snapshot.metadata.owner}/${snapshot.metadata.repo}#${snapshot.metadata.pullNumber}) returned 0 readable file contents.`,
          checkedAt,
        };
      } else {
        retrievedProjectName = `${snapshot.metadata.owner}/${snapshot.metadata.repo}#${snapshot.metadata.pullNumber}`;
        githubPrRetrieval = {
          status: 'passed',
          details: `Retrieved ${snapshot.files.length} changed file(s) from ${retrievedProjectName} (quota ${snapshot.rateLimit.remaining ?? '—'}/${snapshot.rateLimit.limit ?? '—'}).`,
          checkedAt,
        };
      }
    } catch (error) {
      const message =
        error instanceof GitHubIntegrationError
          ? error.message
          : 'Failed to retrieve public GitHub PR.';
      githubPrRetrieval = {
        status: 'failed',
        details: message,
        checkedAt,
      };
    }
  }

  // Run unified pipeline on the retrieved PR when GitHub succeeded, or verify Gemini independently on safe fixture
  if (githubPrRetrieval.status === 'passed') {
    if (!geminiConfigured) {
      // Run deterministic pipeline on PR to verify Stages 3-5, while reporting Gemini NOT CONFIGURED honestly
      try {
        const prReport = await analyzeCodeSnapshotPair(
          {
            sourceType: 'github_pr',
            projectName: retrievedProjectName,
            beforeFiles: prBeforeFiles,
            afterFiles: prAfterFiles,
          },
          { osvClient, includeAiExplanation: false },
        );
        const snapshotPaths = new Set([
          ...prBeforeFiles.map((f) => f.path),
          ...prAfterFiles.map((f) => f.path),
        ]);
        const grounding = verifyReportGrounding(prReport, snapshotPaths);
        return {
          checkedAt,
          prUrl,
          geminiGeneration: {
            status: 'not_configured',
            details:
              'GEMINI_API_KEY and/or GEMINI_MODEL are not configured; Gemini structured output was not tested.',
            checkedAt,
          },
          githubPrRetrieval,
          pipelineAndEvidence: {
            status: 'not_configured',
            details: grounding.grounded
              ? `Deterministic pipeline & grounding succeeded on ${retrievedProjectName}, awaiting Gemini configuration for full AI+PR E2E.`
              : grounding.reason,
            checkedAt,
          },
          reportId: prReport.reportId,
        };
      } catch (error) {
        return {
          checkedAt,
          prUrl,
          geminiGeneration: {
            status: 'not_configured',
            details: 'GEMINI_API_KEY and/or GEMINI_MODEL are not configured.',
            checkedAt,
          },
          githubPrRetrieval,
          pipelineAndEvidence: {
            status: 'failed',
            details:
              error instanceof Error
                ? `Pipeline execution failed on retrieved PR: ${error.message}`
                : 'Pipeline execution failed on retrieved PR.',
            checkedAt,
          },
        };
      }
    }

    // Both GitHub PR retrieval and Gemini configured: run full live end-to-end pipeline
    try {
      const report = await analyzeCodeSnapshotPair(
        {
          sourceType: 'github_pr',
          projectName: retrievedProjectName,
          beforeFiles: prBeforeFiles,
          afterFiles: prAfterFiles,
        },
        { geminiClient, osvClient, includeAiExplanation: true },
      );

      const geminiPassed =
        report.aiReasoning.status === 'completed' &&
        Boolean(report.aiReasoning.changeExplanation?.trim());

      const geminiGeneration: E2EStepOutcome = geminiPassed
        ? {
            status: 'passed',
            details: `Gemini returned valid schema-checked JSON (${report.aiReasoning.impactExplanations.length} impact explanation(s), ${report.aiReasoning.regressionTests.length} test suggestion(s)).`,
            checkedAt,
          }
        : {
            status: 'failed',
            details:
              report.aiReasoning.reason ??
              `Gemini structured reasoning ended with status '${report.aiReasoning.status}'.`,
            checkedAt,
          };

      const snapshotPaths = new Set([
        ...prBeforeFiles.map((f) => f.path),
        ...prAfterFiles.map((f) => f.path),
      ]);
      const grounding = verifyReportGrounding(report, snapshotPaths);

      const pipelineAndEvidence: E2EStepOutcome =
        geminiPassed && grounding.grounded
          ? {
              status: 'passed',
              details: `Full E2E pipeline succeeded on ${retrievedProjectName}: ${grounding.reason}`,
              checkedAt,
            }
          : {
              status: 'failed',
              details: !geminiPassed
                ? `Pipeline processed PR ${retrievedProjectName}, but Gemini structured output failed: ${geminiGeneration.details}`
                : grounding.reason,
              checkedAt,
            };

      return {
        checkedAt,
        prUrl,
        geminiGeneration,
        githubPrRetrieval,
        pipelineAndEvidence,
        reportId: report.reportId,
      };
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Unexpected E2E pipeline failure.';
      return {
        checkedAt,
        prUrl,
        geminiGeneration: {
          status: error instanceof GeminiIntegrationError ? 'failed' : 'not_tested',
          details:
            error instanceof GeminiIntegrationError
              ? error.message
              : 'Pipeline aborted before Gemini output completed.',
          checkedAt,
        },
        githubPrRetrieval,
        pipelineAndEvidence: {
          status: 'failed',
          details: `End-to-end pipeline failed: ${msg}`,
          checkedAt,
        },
      };
    }
  }

  // GitHub PR did not succeed (either not_configured or failed); test Gemini independently on safe fixture if configured
  let geminiGeneration: E2EStepOutcome;
  if (!geminiConfigured) {
    geminiGeneration = {
      status: 'not_configured',
      details: 'GEMINI_API_KEY and/or GEMINI_MODEL are not configured.',
      checkedAt,
    };
  } else {
    try {
      const fixture = getDemoScenario('polyglot-auth-billing-change');
      const report = await analyzeCodeSnapshotPair(fixture, {
        geminiClient,
        osvClient,
        includeAiExplanation: true,
      });

      const geminiOk =
        report.aiReasoning.status === 'completed' &&
        Boolean(report.aiReasoning.changeExplanation?.trim());

      geminiGeneration = geminiOk
        ? {
            status: 'passed',
            details: `Gemini generated schema-valid structured JSON on safe fixture (${report.aiReasoning.regressionTests.length} regression test recommendation(s)).`,
            checkedAt,
          }
        : {
            status: 'failed',
            details:
              report.aiReasoning.reason ??
              `Gemini returned status '${report.aiReasoning.status}'.`,
            checkedAt,
          };
    } catch (error) {
      geminiGeneration = {
        status: 'failed',
        details:
          error instanceof Error
            ? `Gemini structured generation failed: ${error.message}`
            : 'Gemini structured generation failed.',
        checkedAt,
      };
    }
  }

  const pipelineAndEvidence: E2EStepOutcome =
    githubPrRetrieval.status === 'failed'
      ? {
          status: 'failed',
          details: `Live GitHub PR E2E aborted because PR retrieval failed: ${githubPrRetrieval.details}`,
          checkedAt,
        }
      : {
          status: !geminiConfigured || !githubConfigured ? 'not_configured' : 'not_tested',
          details:
            'Full live PR + Gemini E2E pipeline requires both GITHUB_TOKEN and GEMINI_API_KEY + GEMINI_MODEL.',
          checkedAt,
        };

  return {
    checkedAt,
    prUrl,
    geminiGeneration,
    githubPrRetrieval,
    pipelineAndEvidence,
  };
}

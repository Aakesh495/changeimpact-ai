import { z } from 'zod';

// -----------------------------------------------------------------------------
// API Error & Envelope Schemas (Single Source of Truth)
// -----------------------------------------------------------------------------

export const ApiErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'FILE_LIMIT_EXCEEDED',
  'ARCHIVE_UNSAFE',
  'INVALID_GITHUB_URL',
  'SSRF_BLOCKED',
  'GITHUB_AUTH_ERROR',
  'GITHUB_FORBIDDEN',
  'GITHUB_RATE_LIMITED',
  'GITHUB_SECONDARY_RATE_LIMITED',
  'GITHUB_NOT_FOUND',
  'RATE_LIMITED',
  'ANALYSIS_TIMEOUT',
  'INTERNAL_ERROR',
]);

export const ApiErrorBodySchema = z.object({
  code: ApiErrorCodeSchema,
  message: z.string(),
  retryable: z.boolean(),
});

export const StageDurationsSchema = z.object({
  languageDetectionMs: z.number().nonnegative(),
  parsingMs: z.number().nonnegative(),
  codeIntelligenceMs: z.number().nonnegative(),
  diffAnalysisMs: z.number().nonnegative(),
  impactAnalysisMs: z.number().nonnegative(),
  securityAnalysisMs: z.number().nonnegative(),
  dependencyAnalysisMs: z.number().nonnegative(),
  geminiReasoningMs: z.number().nonnegative(),
  evidenceValidationMs: z.number().nonnegative(),
  reportGenerationMs: z.number().nonnegative(),
});

export const GitHubRateLimitSchema = z.object({
  limit: z.number().int().nonnegative().optional(),
  remaining: z.number().int().nonnegative().optional(),
  used: z.number().int().nonnegative().optional(),
  resetAt: z.string().optional(),
  retryAfterSeconds: z.number().int().nonnegative().optional(),
  resource: z.string().optional(),
  authenticated: z.boolean(),
  cached: z.boolean().optional(),
});

export const ApiMetaSchema = z.object({
  requestId: z.string(),
  durationMs: z.number().nonnegative().optional(),
  stageDurationsMs: StageDurationsSchema.optional(),
  githubRateLimit: GitHubRateLimitSchema.optional(),
});

export const ApiErrorEnvelopeSchema = z.object({
  ok: z.literal(false),
  error: ApiErrorBodySchema,
  meta: ApiMetaSchema,
});

export function createSuccessEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    ok: z.literal(true),
    data: dataSchema,
    meta: ApiMetaSchema,
  });
}

// -----------------------------------------------------------------------------
// Health Schema
// -----------------------------------------------------------------------------

export const HealthCapabilitiesSchema = z.object({
  geminiConfigured: z.boolean(),
  geminiKeyConfigured: z.boolean(),
  geminiModelConfigured: z.boolean(),
  osvEnabled: z.boolean(),
  githubTokenConfigured: z.boolean(),
});

export const HealthResponseDataSchema = z.object({
  status: z.enum(['healthy', 'degraded']),
  version: z.string(),
  timestamp: z.string(),
  capabilities: HealthCapabilitiesSchema,
  githubRateLimit: GitHubRateLimitSchema.optional(),
});

// -----------------------------------------------------------------------------
// Language Capability Registry Schemas
// -----------------------------------------------------------------------------

export const CapabilityTierSchema = z.enum([
  'deep_ast',
  'partial_structural',
  'lexical',
  'unsupported',
]);

export const LanguageCapabilitiesSchema = z.object({
  languageId: z.string().min(1),
  displayName: z.string().min(1),
  tier: CapabilityTierSchema,
  extensions: z.array(z.string()),
  detection: z.boolean(),
  syntaxParsing: z.enum(['full_ast', 'partial_structural', 'none']),
  functionExtraction: z.boolean(),
  classExtraction: z.boolean(),
  importExtraction: z.boolean(),
  dependencyMapping: z.boolean(),
  callRelationshipAnalysis: z.enum(['ast_call_graph', 'heuristic', 'none']),
  changeImpactAnalysis: z.enum(['symbol_and_graph', 'file_level_heuristic', 'diff_only']),
  securityRules: z.enum(['language_rules_and_secrets', 'secrets_and_generic_rules', 'secrets_only']),
  testRecommendations: z.boolean(),
  parserBackend: z.string(),
  limitations: z.array(z.string()),
});

export const LanguagesResponseDataSchema = z.object({
  languages: z.array(LanguageCapabilitiesSchema),
});

// -----------------------------------------------------------------------------
// Normalized Snapshot & Analysis Domain Schemas
// -----------------------------------------------------------------------------

export const CodeFileEntrySchema = z.object({
  path: z.string().min(1),
  content: z.string(),
});

export const CodeSnapshotPairSchema = z.object({
  sourceType: z.enum(['upload', 'github_pr', 'demo_fixture', 'snippet']),
  projectName: z.string().min(1).max(120),
  beforeFiles: z.array(CodeFileEntrySchema),
  afterFiles: z.array(CodeFileEntrySchema),
});

export const DiffHunkSchema = z.object({
  oldStart: z.number().int().nonnegative(),
  oldLines: z.number().int().nonnegative(),
  newStart: z.number().int().nonnegative(),
  newLines: z.number().int().nonnegative(),
  lines: z.array(z.string()),
});

export const DiffFileSummarySchema = z.object({
  path: z.string(),
  status: z.enum(['added', 'modified', 'removed', 'renamed']),
  languageId: z.string(),
  capabilityTier: CapabilityTierSchema,
  addedLines: z.number().int().nonnegative(),
  removedLines: z.number().int().nonnegative(),
  hunks: z.array(DiffHunkSchema),
  changedFunctions: z.array(z.string()),
  changedClasses: z.array(z.string()),
  modifiedImports: z.array(z.string()),
});

export const ImpactNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  filePath: z.string(),
  kind: z.enum(['file', 'module', 'function', 'class', 'method']),
  impactState: z.enum(['changed', 'directly_affected', 'transitively_affected']),
  source: z.enum(['deterministic', 'ai_inferred']),
  confidence: z.number().min(0).max(1),
});

export const ImpactEdgeSchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  targetId: z.string(),
  relation: z.enum(['imports', 'calls', 'references', 'ai_inferred']),
  source: z.enum(['deterministic', 'ai_inferred']),
  confidence: z.number().min(0).max(1),
});

export const SecurityFindingSchema = z.object({
  id: z.string(),
  category: z.string(),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'info']),
  title: z.string(),
  filePath: z.string(),
  line: z.number().int().positive().optional(),
  evidence: z.string(),
  remediation: z.string(),
  confidence: z.number().min(0).max(1),
  source: z.enum(['deterministic', 'ai_inferred']),
  verificationStatus: z.enum(['verified', 'unverified', 'rejected']),
});

export const DependencyStatusSchema = z.enum(['complete', 'partial', 'unavailable']);

export const DependencyVulnerabilitySchema = z.object({
  packageName: z.string(),
  ecosystem: z.string(),
  version: z.string(),
  osvId: z.string(),
  aliases: z.array(z.string()),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'unknown']),
  summary: z.string().optional(),
  fixedVersions: z.array(z.string()),
  filePath: z.string(),
});

// -----------------------------------------------------------------------------
// Gemini Structured Output Schema (Shared Contract)
// -----------------------------------------------------------------------------

export const GeminiImpactHypothesisSchema = z.object({
  title: z.string().min(1),
  affectedFile: z.string().min(1),
  affectedSymbol: z.string().optional(),
  rationale: z.string().min(1),
  confidence: z.enum(['high', 'medium', 'low']),
});

export const GeminiRegressionTestSchema = z.object({
  title: z.string().min(1),
  targetFile: z.string().min(1),
  targetSymbol: z.string().optional(),
  priority: z.enum(['high', 'medium', 'low']),
  rationale: z.string().min(1),
});

export const GeminiReasoningOutputSchema = z.object({
  changeSummary: z.string().min(1),
  impactExplanations: z.array(GeminiImpactHypothesisSchema),
  securityExplanation: z.string().min(1),
  regressionTests: z.array(GeminiRegressionTestSchema),
  improvements: z.array(z.string()),
});

export const EngineeringImpactReportSchema = z.object({
  reportId: z.string(),
  sourceType: z.enum(['upload', 'github_pr', 'demo_fixture', 'snippet']),
  projectName: z.string(),
  generatedAt: z.string(),
  executiveSummary: z.object({
    headline: z.string(),
    overallRiskLevel: z.enum(['critical', 'high', 'medium', 'low']),
    riskScore: z.number().min(0).max(100),
    scoreCaveats: z.array(z.string()),
    summaryText: z.string(),
    aiStatus: z.enum(['completed', 'unavailable', 'failed']),
  }),
  languages: z.object({
    detected: z.array(
      z.object({
        languageId: z.string(),
        fileCount: z.number().int().nonnegative(),
        tier: CapabilityTierSchema,
        confidence: z.number().min(0).max(1),
      }),
    ),
    limitations: z.array(z.string()),
  }),
  diff: z.object({
    files: z.array(DiffFileSummarySchema),
  }),
  impact: z.object({
    nodes: z.array(ImpactNodeSchema),
    edges: z.array(ImpactEdgeSchema),
    affectedModulesCount: z.number().int().nonnegative(),
  }),
  security: z.object({
    secretsRedactedCount: z.number().int().nonnegative(),
    findings: z.array(SecurityFindingSchema),
  }),
  dependencies: z.object({
    status: DependencyStatusSchema,
    versionBasis: z.string(),
    manifestsScanned: z.array(z.string()),
    vulnerabilities: z.array(DependencyVulnerabilitySchema),
    warning: z.string().optional(),
  }),
  aiReasoning: z.object({
    status: z.enum(['completed', 'unavailable', 'failed']),
    changeExplanation: z.string().optional(),
    impactExplanations: z.array(GeminiImpactHypothesisSchema),
    regressionTests: z.array(
      GeminiRegressionTestSchema.extend({
        id: z.string(),
        executionStatus: z.literal('recommended_not_executed'),
        verificationStatus: z.enum(['verified', 'unverified', 'rejected']),
      }),
    ),
    improvements: z.array(z.string()),
    reason: z.string().optional(),
  }),
  confidenceAndLimitations: z.object({
    overallConfidence: z.enum(['high', 'medium', 'low']),
    informationalNotes: z.array(z.string()),
    limitations: z.array(z.string()),
    unverifiedFindingsRejected: z.number().int().nonnegative(),
  }),
  recommendedActions: z.array(z.string()),
  meta: z
    .object({
      totalMs: z.number().nonnegative(),
      stageDurationsMs: StageDurationsSchema,
      githubRateLimit: GitHubRateLimitSchema.optional(),
    })
    .optional(),
});

// -----------------------------------------------------------------------------
// External Integration Response Schemas (GitHub REST + OSV.dev)
// -----------------------------------------------------------------------------

export const GitHubPrMetadataResponseSchema = z.object({
  title: z.string(),
  state: z.string(),
  html_url: z.string().optional(),
  base: z.object({
    sha: z.string().regex(/^[a-fA-F0-9]{7,64}$/, 'Invalid base SHA'),
  }),
  head: z.object({
    sha: z.string().regex(/^[a-fA-F0-9]{7,64}$/, 'Invalid head SHA'),
  }),
});

export const GitHubPrFileEntryResponseSchema = z.object({
  filename: z.string().min(1),
  status: z.string(),
  previous_filename: z.string().optional(),
  patch: z.string().optional(),
});

export const GitHubPrFilesResponseSchema = z.array(GitHubPrFileEntryResponseSchema);

export const GitHubContentFileResponseSchema = z.object({
  type: z.string(),
  size: z.number().nonnegative().optional(),
  encoding: z.string().optional(),
  content: z.string().optional(),
});

export const GitHubRateLimitEndpointResponseSchema = z.object({
  resources: z.object({
    core: z.object({
      limit: z.number().int().nonnegative(),
      used: z.number().int().nonnegative().optional(),
      remaining: z.number().int().nonnegative(),
      reset: z.number().int().nonnegative(),
    }),
  }),
});

export const GitHubErrorResponseSchema = z.object({
  message: z.string().optional(),
  documentation_url: z.string().optional(),
});

export const OsvQueryBatchResponseSchema = z.object({
  results: z.array(
    z.object({
      vulns: z
        .array(
          z.object({
            id: z.string().trim().min(1),
            modified: z.string().optional(),
          }),
        )
        .optional(),
    }),
  ),
});

export const OsvVulnerabilityDetailResponseSchema = z.object({
  id: z.string().trim().min(1),
  modified: z.string().optional(),
  aliases: z.array(z.string()).optional(),
  summary: z.string().optional(),
  details: z.string().optional(),
  database_specific: z
    .object({
      severity: z.string().optional(),
    })
    .passthrough()
    .optional(),
  affected: z
    .array(
      z.object({
        package: z
          .object({
            ecosystem: z.string().optional(),
            name: z.string().optional(),
          })
          .passthrough()
          .optional(),
        ranges: z
          .array(
            z.object({
              type: z.string().optional(),
              events: z
                .array(
                  z.object({
                    fixed: z.string().optional(),
                  }),
                )
                .optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
  references: z
    .array(
      z.object({
        url: z.string().optional(),
      }),
    )
    .optional(),
});

// -----------------------------------------------------------------------------
// Analyze Endpoint Request Schemas
// -----------------------------------------------------------------------------

export const AnalyzeUploadJsonRequestSchema = z.object({
  projectName: z.string().trim().min(1).max(120).optional(),
  inputMode: z.enum(['upload', 'snippet']).optional(),
  beforeFiles: z.array(CodeFileEntrySchema).max(200),
  afterFiles: z.array(CodeFileEntrySchema).max(200),
  includeAiExplanation: z.boolean().optional(),
});

export const AnalyzeGithubRequestSchema = z.object({
  prUrl: z.string().trim().min(1).max(500),
  includeAiExplanation: z.boolean().optional(),
});

export const AnalyzeDemoRequestSchema = z.object({
  scenarioId: z.enum(['polyglot-auth-billing-change']).optional(),
  includeAiExplanation: z.boolean().optional(),
});

// -----------------------------------------------------------------------------
// SelfCheck Manifest Schema
// -----------------------------------------------------------------------------

export const SelfCheckStatusSchema = z.enum([
  'passed',
  'failed',
  'not_checked',
  'not_tested',
  'needs_attention',
  'not_configured',
]);

export const SelfCheckItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  status: SelfCheckStatusSchema,
  details: z.string(),
  lastCheckedAt: z.string().optional(),
});

export const SelfCheckCriterionGroupSchema = z.object({
  criterion: z.string(),
  checks: z.array(SelfCheckItemSchema),
});

export const SelfCheckResponseDataSchema = z.object({
  generatedAt: z.string(),
  overallReadiness: z.enum(['ready', 'attention_required', 'incomplete']),
  criteria: z.array(SelfCheckCriterionGroupSchema),
});

// -----------------------------------------------------------------------------
// Safe Error Handling Helpers
// -----------------------------------------------------------------------------

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;

  constructor(code: ApiErrorCode, message: string, httpStatus = 400, retryable = false) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}

export function createRequestId(): string {
  return `req_${crypto.randomUUID()}`;
}

export function okEnvelope<T>(
  data: T,
  requestId: string,
  durationMs?: number,
  stageDurationsMs?: z.infer<typeof StageDurationsSchema>,
  githubRateLimit?: z.infer<typeof GitHubRateLimitSchema>,
) {
  return {
    ok: true as const,
    data,
    meta: {
      requestId,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(stageDurationsMs !== undefined ? { stageDurationsMs } : {}),
      ...(githubRateLimit !== undefined ? { githubRateLimit } : {}),
    },
  };
}

export function toSafeErrorPayload(
  error: unknown,
  requestId: string,
  githubRateLimit?: z.infer<typeof GitHubRateLimitSchema>,
): { status: number; body: z.infer<typeof ApiErrorEnvelopeSchema> } {
  const meta = {
    requestId,
    ...(githubRateLimit !== undefined ? { githubRateLimit } : {}),
  };

  if (error instanceof AppError) {
    return {
      status: error.httpStatus,
      body: {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        },
        meta,
      },
    };
  }

  if (error instanceof z.ZodError) {
    return {
      status: 400,
      body: {
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: error.issues[0]?.message ?? 'Request validation failed.',
          retryable: false,
        },
        meta,
      },
    };
  }

  return {
    status: 500,
    body: {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected internal error occurred.',
        retryable: false,
      },
      meta,
    },
  };
}

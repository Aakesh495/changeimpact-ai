import type { z } from 'zod';
import type {
  ApiErrorCodeSchema,
  ApiErrorEnvelopeSchema,
  CapabilityTierSchema,
  CodeFileEntrySchema,
  CodeSnapshotPairSchema,
  DependencyStatusSchema,
  DependencyVulnerabilitySchema,
  DiffFileSummarySchema,
  DiffHunkSchema,
  EngineeringImpactReportSchema,
  GeminiImpactHypothesisSchema,
  GeminiReasoningOutputSchema,
  GeminiRegressionTestSchema,
  GitHubRateLimitSchema,
  HealthCapabilitiesSchema,
  HealthResponseDataSchema,
  ImpactEdgeSchema,
  ImpactNodeSchema,
  LanguageCapabilitiesSchema,
  LanguagesResponseDataSchema,
  SecurityFindingSchema,
  SelfCheckCriterionGroupSchema,
  SelfCheckItemSchema,
  SelfCheckResponseDataSchema,
  SelfCheckStatusSchema,
  StageDurationsSchema,
} from '@/lib/validation';

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;
export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelopeSchema>;
export type CapabilityTier = z.infer<typeof CapabilityTierSchema>;
export type LanguageCapabilities = z.infer<typeof LanguageCapabilitiesSchema>;
export type LanguagesResponseData = z.infer<typeof LanguagesResponseDataSchema>;
export type HealthCapabilities = z.infer<typeof HealthCapabilitiesSchema>;
export type HealthResponseData = z.infer<typeof HealthResponseDataSchema>;
export type CodeFileEntry = z.infer<typeof CodeFileEntrySchema>;
export type CodeSnapshotPair = z.infer<typeof CodeSnapshotPairSchema>;
export type DiffHunk = z.infer<typeof DiffHunkSchema>;
export type DiffFileSummary = z.infer<typeof DiffFileSummarySchema>;
export type ImpactNode = z.infer<typeof ImpactNodeSchema>;
export type ImpactEdge = z.infer<typeof ImpactEdgeSchema>;
export type SecurityFinding = z.infer<typeof SecurityFindingSchema>;
export type DependencyStatus = z.infer<typeof DependencyStatusSchema>;
export type DependencyVulnerability = z.infer<typeof DependencyVulnerabilitySchema>;
export type GeminiImpactHypothesis = z.infer<typeof GeminiImpactHypothesisSchema>;
export type GeminiRegressionTest = z.infer<typeof GeminiRegressionTestSchema>;
export type GitHubRateLimit = z.infer<typeof GitHubRateLimitSchema>;
export type GeminiReasoningOutput = z.infer<typeof GeminiReasoningOutputSchema>;
export type EngineeringImpactReport = z.infer<typeof EngineeringImpactReportSchema>;
export type SelfCheckStatus = z.infer<typeof SelfCheckStatusSchema>;
export type SelfCheckItem = z.infer<typeof SelfCheckItemSchema>;
export type SelfCheckCriterionGroup = z.infer<typeof SelfCheckCriterionGroupSchema>;
export type SelfCheckResponseData = z.infer<typeof SelfCheckResponseDataSchema>;
export type StageDurations = z.infer<typeof StageDurationsSchema>;

/**
 * Language-agnostic Common Code Representation (CCR) types for Phase 3/4 parsers.
 */
export type SymbolKind = 'function' | 'class' | 'method' | 'variable' | 'interface' | 'type';

export interface CodeSymbol {
  id: string;
  name: string;
  kind: SymbolKind;
  startLine: number;
  endLine: number;
  signature?: string;
  exported: boolean;
  parentSymbolId?: string;
}

export interface ImportRef {
  source: string;
  resolvedPath?: string;
  specifiers: string[];
  line: number;
}

export interface CallRef {
  callerSymbolId?: string;
  calleeName: string;
  line: number;
  resolvedTargetId?: string;
}

export interface ParsedFile {
  path: string;
  languageId: string;
  confidence: number;
  capabilityTier: CapabilityTier;
  symbols: CodeSymbol[];
  imports: ImportRef[];
  calls: CallRef[];
  parseStatus: 'parsed' | 'partial' | 'unsupported';
  limitations: string[];
}

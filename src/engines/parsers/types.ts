import type ts from 'typescript';
import type { LanguageDetectionResult } from '@/engines/language-detection/detector';
import type { CodeFileEntry, ParsedFile } from '@/types/analysis';

export interface ParserContext {
  tsProgram?: ts.Program;
  tsChecker?: ts.TypeChecker;
}

export interface LanguageAdapter {
  readonly id: string;
  readonly supportedLanguages: readonly string[];
  parse(
    file: CodeFileEntry,
    detection: LanguageDetectionResult,
    context?: ParserContext,
  ): ParsedFile;
}

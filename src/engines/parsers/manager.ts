import type { LanguageDetectionResult } from '@/engines/language-detection/detector';
import { ProgressiveLanguageAdapter } from '@/engines/parsers/adapters/progressive-adapter';
import { PythonLanguageAdapter } from '@/engines/parsers/adapters/python-adapter';
import {
  createInMemoryTsProgram,
  TypeScriptLanguageAdapter,
} from '@/engines/parsers/adapters/typescript-adapter';
import type { LanguageAdapter, ParserContext } from '@/engines/parsers/types';
import { RESOURCE_LIMITS } from '@/lib/limits';
import type { CodeFileEntry, ParsedFile } from '@/types/analysis';

export class ParserManager {
  private readonly adapters: Map<string, LanguageAdapter>;
  private readonly fallbackAdapter: LanguageAdapter;

  constructor() {
    this.adapters = new Map();
    const tsAdapter = new TypeScriptLanguageAdapter();
    const pyAdapter = new PythonLanguageAdapter();
    const progAdapter = new ProgressiveLanguageAdapter();
    this.fallbackAdapter = progAdapter;

    for (const adapter of [tsAdapter, pyAdapter, progAdapter]) {
      for (const lang of adapter.supportedLanguages) {
        this.adapters.set(lang, adapter);
      }
    }
  }

  parseProjectFiles(
    files: CodeFileEntry[],
    detections: Map<string, LanguageDetectionResult>,
  ): ParsedFile[] {
    const tsJsFiles = files.filter((f) => {
      const lang = detections.get(f.path)?.languageId;
      return lang === 'typescript' || lang === 'javascript';
    });

    let context: ParserContext = {};
    if (tsJsFiles.length > 0) {
      const { program, checker } = createInMemoryTsProgram(tsJsFiles);
      context = { tsProgram: program, tsChecker: checker };
    }

    return files.map((file) => {
      const detection = detections.get(file.path) ?? {
        languageId: 'unknown',
        displayName: 'Unknown / Unsupported',
        tier: 'unsupported' as const,
        confidence: 0.2,
        signals: ['missing_detection'],
        uncertain: true,
      };

      const lineCount = file.content.split(/\r?\n/).length;
      if (lineCount > RESOURCE_LIMITS.MAX_AST_LINES_PER_FILE) {
        return {
          path: file.path,
          languageId: detection.languageId,
          confidence: detection.confidence,
          capabilityTier: 'lexical',
          symbols: [],
          imports: [],
          calls: [],
          parseStatus: 'partial',
          limitations: [
            `File has ${lineCount} lines, exceeding MAX_AST_LINES_PER_FILE (${RESOURCE_LIMITS.MAX_AST_LINES_PER_FILE}); AST parsing skipped.`,
          ],
        };
      }

      const adapter = this.adapters.get(detection.languageId) ?? this.fallbackAdapter;
      return adapter.parse(file, detection, context);
    });
  }
}

import ts from 'typescript';
import { downgradeCapabilityTier } from '@/engines/language-detection/registry';
import type { LanguageDetectionResult } from '@/engines/language-detection/detector';
import type { LanguageAdapter, ParserContext } from '@/engines/parsers/types';
import type { CallRef, CodeFileEntry, CodeSymbol, ImportRef, ParsedFile } from '@/types/analysis';

function isNodeExported(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return Boolean(modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function getLineSpan(sourceFile: ts.SourceFile, node: ts.Node): { startLine: number; endLine: number } {
  const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd());
  return {
    startLine: start.line + 1,
    endLine: Math.max(start.line + 1, end.line + 1),
  };
}

function makeSymbolId(filePath: string, kind: CodeSymbol['kind'], name: string, startLine: number): string {
  return `${kind}:${filePath}:${name}:${startLine}`;
}

export function createInMemoryTsProgram(files: CodeFileEntry[]): {
  program: ts.Program;
  checker: ts.TypeChecker;
} {
  const fileMap = new Map<string, string>();
  const rootNames: string[] = [];

  for (const file of files) {
    const normalized = file.path.startsWith('/') ? file.path : `/${file.path}`;
    fileMap.set(normalized, file.content);
    rootNames.push(normalized);
  }

  const options: ts.CompilerOptions = {
    allowJs: true,
    checkJs: false,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    noLib: true,
    noResolve: false,
    skipLibCheck: true,
  };

  const host: ts.CompilerHost = {
    getSourceFile(fileName, languageVersion) {
      const content = fileMap.get(fileName);
      if (content === undefined) return undefined;
      return ts.createSourceFile(fileName, content, languageVersion, true);
    },
    getDefaultLibFileName: () => '/__lib.d.ts',
    writeFile: () => {},
    getCurrentDirectory: () => '/',
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (fileName) => fileMap.has(fileName),
    readFile: (fileName) => fileMap.get(fileName),
    directoryExists: () => true,
    getDirectories: () => [],
  };

  const program = ts.createProgram(rootNames, options, host);
  const checker = program.getTypeChecker();
  return { program, checker };
}

export class TypeScriptLanguageAdapter implements LanguageAdapter {
  readonly id = 'typescript-compiler-api';
  readonly supportedLanguages = ['typescript', 'javascript'] as const;

  parse(
    file: CodeFileEntry,
    detection: LanguageDetectionResult,
    context?: ParserContext,
  ): ParsedFile {
    const virtualPath = file.path.startsWith('/') ? file.path : `/${file.path}`;
    const programSourceFile = context?.tsProgram?.getSourceFile(virtualPath);
    const checker = programSourceFile ? context?.tsChecker : undefined;

    const scriptKind = file.path.endsWith('.tsx')
      ? ts.ScriptKind.TSX
      : file.path.endsWith('.jsx')
        ? ts.ScriptKind.JSX
        : file.path.endsWith('.js') || file.path.endsWith('.mjs') || file.path.endsWith('.cjs')
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;

    const sourceFile =
      programSourceFile ??
      ts.createSourceFile(file.path, file.content, ts.ScriptTarget.ES2022, true, scriptKind);

    const parseDiagnostics = (sourceFile as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] })
      .parseDiagnostics;
    const hasSyntaxErrors = Boolean(parseDiagnostics && parseDiagnostics.length > 0);

    const symbols: CodeSymbol[] = [];
    const imports: ImportRef[] = [];
    const calls: CallRef[] = [];
    const limitations: string[] = [];

    let capabilityTier = detection.tier;
    if (!checker) {
      capabilityTier = downgradeCapabilityTier(capabilityTier, 'partial_structural');
      limitations.push(
        'Parsed without ts.Program + TypeChecker; cross-file call resolution downgraded to heuristic.',
      );
    }
    if (hasSyntaxErrors) {
      capabilityTier = downgradeCapabilityTier(capabilityTier, 'partial_structural');
      limitations.push('Source contained TypeScript/JavaScript syntax errors; AST extraction is partial.');
    }

    const visit = (node: ts.Node, currentOwnerSymbolId?: string, currentClassId?: string) => {
      // Import declarations: import { a, b } from './mod'
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const specifiers: string[] = [];
        const clause = node.importClause;
        if (clause?.name) {
          specifiers.push(clause.name.text);
        }
        if (clause?.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            specifiers.push(`* as ${clause.namedBindings.name.text}`);
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              specifiers.push(el.name.text);
            }
          }
        }
        const { startLine } = getLineSpan(sourceFile, node);
        imports.push({
          source: node.moduleSpecifier.text,
          specifiers,
          line: startLine,
        });
      }

      // Barrel re-exports: export { a, b } from './mod' or export * from './mod'
      if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const specifiers: string[] = [];
        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          for (const el of node.exportClause.elements) {
            specifiers.push(el.name.text);
          }
        } else {
          specifiers.push('*');
        }
        const { startLine } = getLineSpan(sourceFile, node);
        imports.push({
          source: node.moduleSpecifier.text,
          specifiers,
          line: startLine,
        });
      }

      // Function declarations (named or anonymous default export)
      if (ts.isFunctionDeclaration(node) && (node.name || isNodeExported(node))) {
        const { startLine, endLine } = getLineSpan(sourceFile, node);
        const fnName = node.name?.text ?? 'default';
        const symId = makeSymbolId(file.path, 'function', fnName, startLine);
        symbols.push({
          id: symId,
          name: fnName,
          kind: 'function',
          startLine,
          endLine,
          exported: isNodeExported(node),
        });
        node.forEachChild((child) => visit(child, symId, currentClassId));
        return;
      }

      // Class declarations
      if (ts.isClassDeclaration(node) && node.name) {
        const { startLine, endLine } = getLineSpan(sourceFile, node);
        const classId = makeSymbolId(file.path, 'class', node.name.text, startLine);
        symbols.push({
          id: classId,
          name: node.name.text,
          kind: 'class',
          startLine,
          endLine,
          exported: isNodeExported(node),
        });
        node.forEachChild((child) => visit(child, classId, classId));
        return;
      }

      // Method declarations inside a class
      if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
        const { startLine, endLine } = getLineSpan(sourceFile, node);
        const methodId = makeSymbolId(file.path, 'method', node.name.text, startLine);
        symbols.push({
          id: methodId,
          name: node.name.text,
          kind: 'method',
          startLine,
          endLine,
          exported: false,
          parentSymbolId: currentClassId,
        });
        node.forEachChild((child) => visit(child, methodId, currentClassId));
        return;
      }

      // Interfaces & Type aliases
      if (ts.isInterfaceDeclaration(node)) {
        const { startLine, endLine } = getLineSpan(sourceFile, node);
        symbols.push({
          id: makeSymbolId(file.path, 'interface', node.name.text, startLine),
          name: node.name.text,
          kind: 'interface',
          startLine,
          endLine,
          exported: isNodeExported(node),
        });
      } else if (ts.isTypeAliasDeclaration(node)) {
        const { startLine, endLine } = getLineSpan(sourceFile, node);
        symbols.push({
          id: makeSymbolId(file.path, 'type', node.name.text, startLine),
          name: node.name.text,
          kind: 'type',
          startLine,
          endLine,
          exported: isNodeExported(node),
        });
      }

      // Exported or top-level arrow/function variables: export const fn = (...) => ...
      if (ts.isVariableStatement(node)) {
        const exported = isNodeExported(node);
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && decl.initializer) {
            if (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) {
              const { startLine, endLine } = getLineSpan(sourceFile, decl);
              const fnId = makeSymbolId(file.path, 'function', decl.name.text, startLine);
              symbols.push({
                id: fnId,
                name: decl.name.text,
                kind: 'function',
                startLine,
                endLine,
                exported,
              });
              decl.initializer.forEachChild((child) => visit(child, fnId, currentClassId));
              continue;
            }
            if (exported) {
              const { startLine, endLine } = getLineSpan(sourceFile, decl);
              symbols.push({
                id: makeSymbolId(file.path, 'variable', decl.name.text, startLine),
                name: decl.name.text,
                kind: 'variable',
                startLine,
                endLine,
                exported: true,
              });
            }
          }
          decl.forEachChild((child) => visit(child, currentOwnerSymbolId, currentClassId));
        }
        return;
      }

      const resolveCheckerTarget = (expr: ts.Node, calleeName: string): string | undefined => {
        if (!checker) return undefined;
        let sym = checker.getSymbolAtLocation(expr);
        if (sym && (sym.flags & ts.SymbolFlags.Alias) !== 0) {
          try {
            sym = checker.getAliasedSymbol(sym);
          } catch {
            // Keep original symbol when alias cannot be resolved
          }
        }
        const decl = sym?.valueDeclaration ?? sym?.declarations?.[0];
        if (!decl) return undefined;
        const declFile = decl.getSourceFile().fileName.replace(/^\//, '');
        const declStart = decl.getSourceFile().getLineAndCharacterOfPosition(decl.getStart()).line + 1;
        return `${declFile}:${calleeName}:${declStart}`;
      };

      // JSX component references: <Component /> or <Component>
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName;
        const tagText = ts.isIdentifier(tag)
          ? tag.text
          : ts.isPropertyAccessExpression(tag)
            ? tag.name.text
            : '';
        // Skip intrinsic lowercase HTML elements like <div>
        if (tagText && /^[A-Z]/.test(tagText)) {
          const { startLine } = getLineSpan(sourceFile, node);
          const loc = ts.isPropertyAccessExpression(tag) ? tag.name : tag;
          calls.push({
            callerSymbolId: currentOwnerSymbolId,
            calleeName: tagText,
            line: startLine,
            resolvedTargetId: resolveCheckerTarget(loc, tagText),
          });
        }
      }

      // CommonJS require('...') + Call expressions
      if (ts.isCallExpression(node)) {
        const { startLine } = getLineSpan(sourceFile, node);

        if (
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'require' &&
          node.arguments.length === 1 &&
          ts.isStringLiteral(node.arguments[0]!)
        ) {
          imports.push({
            source: node.arguments[0]!.text,
            specifiers: ['require'],
            line: startLine,
          });
        }

        let calleeName = '';
        if (ts.isIdentifier(node.expression)) {
          calleeName = node.expression.text;
        } else if (ts.isPropertyAccessExpression(node.expression)) {
          calleeName = node.expression.name.text;
        }

        if (calleeName) {
          const loc = ts.isPropertyAccessExpression(node.expression)
            ? node.expression.name
            : node.expression;
          calls.push({
            callerSymbolId: currentOwnerSymbolId,
            calleeName,
            line: startLine,
            resolvedTargetId: resolveCheckerTarget(loc, calleeName),
          });
        }
      }

      node.forEachChild((child) => visit(child, currentOwnerSymbolId, currentClassId));
    };

    visit(sourceFile);

    return {
      path: file.path,
      languageId: detection.languageId,
      confidence: detection.confidence,
      capabilityTier,
      symbols,
      imports,
      calls,
      parseStatus: hasSyntaxErrors ? 'partial' : 'parsed',
      limitations,
    };
  }
}

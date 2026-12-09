import type { CodeFileEntry, DiffFileSummary, DiffHunk, ParsedFile } from '@/types/analysis';

interface LineOp {
  type: 'equal' | 'add' | 'remove';
  line: string;
  oldLineNo?: number;
  newLineNo?: number;
}

const MAX_LCS_LINES = 1200;

function computeLineOps(beforeLines: string[], afterLines: string[]): LineOp[] {
  // Bound quadratic LCS memory/time on large files by trimming common prefix/suffix first
  let prefix = 0;
  while (
    prefix < beforeLines.length &&
    prefix < afterLines.length &&
    beforeLines[prefix] === afterLines[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops: LineOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({ type: 'equal', line: beforeLines[i]!, oldLineNo: i + 1, newLineNo: i + 1 });
  }

  const midBefore = beforeLines.slice(prefix, beforeLines.length - suffix);
  const midAfter = afterLines.slice(prefix, afterLines.length - suffix);

  if (midBefore.length === 0 && midAfter.length === 0) {
    return ops;
  }

  if (midBefore.length * midAfter.length > MAX_LCS_LINES * MAX_LCS_LINES) {
    for (let i = 0; i < midBefore.length; i += 1) {
      ops.push({ type: 'remove', line: midBefore[i]!, oldLineNo: prefix + i + 1 });
    }
    for (let j = 0; j < midAfter.length; j += 1) {
      ops.push({ type: 'add', line: midAfter[j]!, newLineNo: prefix + j + 1 });
    }
  } else {
    const m = midBefore.length;
    const n = midAfter.length;
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        if (midBefore[i] === midAfter[j]) {
          dp[i]![j] = 1 + dp[i + 1]![j + 1]!;
        } else {
          dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midBefore[i] === midAfter[j]) {
        ops.push({
          type: 'equal',
          line: midBefore[i]!,
          oldLineNo: prefix + i + 1,
          newLineNo: prefix + j + 1,
        });
        i += 1;
        j += 1;
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        ops.push({ type: 'remove', line: midBefore[i]!, oldLineNo: prefix + i + 1 });
        i += 1;
      } else {
        ops.push({ type: 'add', line: midAfter[j]!, newLineNo: prefix + j + 1 });
        j += 1;
      }
    }
    while (i < m) {
      ops.push({ type: 'remove', line: midBefore[i]!, oldLineNo: prefix + i + 1 });
      i += 1;
    }
    while (j < n) {
      ops.push({ type: 'add', line: midAfter[j]!, newLineNo: prefix + j + 1 });
      j += 1;
    }
  }

  for (let s = 0; s < suffix; s += 1) {
    const bIdx = beforeLines.length - suffix + s;
    const aIdx = afterLines.length - suffix + s;
    ops.push({
      type: 'equal',
      line: beforeLines[bIdx]!,
      oldLineNo: bIdx + 1,
      newLineNo: aIdx + 1,
    });
  }

  return ops;
}

function buildHunks(ops: LineOp[], contextLines = 2): {
  hunks: DiffHunk[];
  addedLines: number;
  removedLines: number;
  changedOldLines: Set<number>;
  changedNewLines: Set<number>;
} {
  let addedLines = 0;
  let removedLines = 0;
  const changedOldLines = new Set<number>();
  const changedNewLines = new Set<number>();

  const changeIndices: number[] = [];
  ops.forEach((op, idx) => {
    if (op.type === 'add') {
      addedLines += 1;
      if (op.newLineNo !== undefined) changedNewLines.add(op.newLineNo);
      changeIndices.push(idx);
    } else if (op.type === 'remove') {
      removedLines += 1;
      if (op.oldLineNo !== undefined) changedOldLines.add(op.oldLineNo);
      changeIndices.push(idx);
    }
  });

  if (changeIndices.length === 0) {
    return { hunks: [], addedLines: 0, removedLines: 0, changedOldLines, changedNewLines };
  }

  const hunks: DiffHunk[] = [];
  let rangeStart = Math.max(0, changeIndices[0]! - contextLines);
  let rangeEnd = Math.min(ops.length - 1, changeIndices[0]! + contextLines);

  const flushRange = (startIdx: number, endIdx: number) => {
    const slice = ops.slice(startIdx, endIdx + 1);
    const lines = slice.map((op) =>
      op.type === 'add' ? `+${op.line}` : op.type === 'remove' ? `-${op.line}` : ` ${op.line}`,
    );
    const firstOld = slice.find((op) => op.oldLineNo !== undefined)?.oldLineNo ?? 0;
    const firstNew = slice.find((op) => op.newLineNo !== undefined)?.newLineNo ?? 0;
    const oldCount = slice.filter((op) => op.type !== 'add').length;
    const newCount = slice.filter((op) => op.type !== 'remove').length;
    hunks.push({
      oldStart: firstOld,
      oldLines: oldCount,
      newStart: firstNew,
      newLines: newCount,
      lines: lines.slice(0, 120),
    });
  };

  for (let k = 1; k < changeIndices.length; k += 1) {
    const idx = changeIndices[k]!;
    if (idx - contextLines <= rangeEnd + 1) {
      rangeEnd = Math.min(ops.length - 1, idx + contextLines);
    } else {
      flushRange(rangeStart, rangeEnd);
      rangeStart = Math.max(0, idx - contextLines);
      rangeEnd = Math.min(ops.length - 1, idx + contextLines);
    }
  }
  flushRange(rangeStart, rangeEnd);

  return { hunks: hunks.slice(0, 20), addedLines, removedLines, changedOldLines, changedNewLines };
}

function collectTouchedSymbols(
  parsed: ParsedFile | undefined,
  changedLines: Set<number>,
): { functions: string[]; classes: string[]; imports: string[] } {
  if (!parsed) return { functions: [], classes: [], imports: [] };

  const functions = new Set<string>();
  const classes = new Set<string>();
  const imports = new Set<string>();

  for (const sym of parsed.symbols) {
    let touched = false;
    for (const line of changedLines) {
      if (line >= sym.startLine && line <= sym.endLine) {
        touched = true;
        break;
      }
    }
    if (touched) {
      if (sym.kind === 'class') classes.add(sym.name);
      if (sym.kind === 'function' || sym.kind === 'method') functions.add(sym.name);
    }
  }

  for (const imp of parsed.imports) {
    if (changedLines.has(imp.line)) {
      imports.add(imp.source);
    }
  }

  return {
    functions: Array.from(functions),
    classes: Array.from(classes),
    imports: Array.from(imports),
  };
}

export interface DiffAnalysisResult {
  files: DiffFileSummary[];
  changedSymbolIds: string[];
}

export function analyzeSnapshotDiff(
  beforeFiles: CodeFileEntry[],
  afterFiles: CodeFileEntry[],
  beforeParsed: ParsedFile[],
  afterParsed: ParsedFile[],
): DiffAnalysisResult {
  const beforeMap = new Map(beforeFiles.map((f) => [f.path, f.content]));
  const afterMap = new Map(afterFiles.map((f) => [f.path, f.content]));
  const beforeParsedMap = new Map(beforeParsed.map((p) => [p.path, p]));
  const afterParsedMap = new Map(afterParsed.map((p) => [p.path, p]));

  const allPaths = Array.from(new Set([...beforeMap.keys(), ...afterMap.keys()])).sort();
  const files: DiffFileSummary[] = [];
  const changedSymbolIds = new Set<string>();

  for (const filePath of allPaths) {
    const beforeText = beforeMap.get(filePath);
    const afterText = afterMap.get(filePath);
    if (beforeText === afterText) continue;

    const status: DiffFileSummary['status'] =
      beforeText === undefined ? 'added' : afterText === undefined ? 'removed' : 'modified';

    const beforeLines = beforeText === undefined ? [] : beforeText.split(/\r?\n/);
    const afterLines = afterText === undefined ? [] : afterText.split(/\r?\n/);
    const ops = computeLineOps(beforeLines, afterLines);
    const { hunks, addedLines, removedLines, changedOldLines, changedNewLines } = buildHunks(ops);

    const parsedBefore = beforeParsedMap.get(filePath);
    const parsedAfter = afterParsedMap.get(filePath);
    const refParsed = parsedAfter ?? parsedBefore;

    const afterTouched = collectTouchedSymbols(parsedAfter, changedNewLines);
    const beforeTouched = collectTouchedSymbols(parsedBefore, changedOldLines);

    const changedFunctions = Array.from(new Set([...afterTouched.functions, ...beforeTouched.functions]));
    const changedClasses = Array.from(new Set([...afterTouched.classes, ...beforeTouched.classes]));
    const modifiedImports = Array.from(new Set([...afterTouched.imports, ...beforeTouched.imports]));

    if (parsedAfter) {
      for (const sym of parsedAfter.symbols) {
        if (changedFunctions.includes(sym.name) || changedClasses.includes(sym.name)) {
          changedSymbolIds.add(sym.id);
        }
      }
    }

    files.push({
      path: filePath,
      status,
      languageId: refParsed?.languageId ?? 'unknown',
      capabilityTier: refParsed?.capabilityTier ?? 'unsupported',
      addedLines,
      removedLines,
      hunks,
      changedFunctions,
      changedClasses,
      modifiedImports,
    });
  }

  return {
    files,
    changedSymbolIds: Array.from(changedSymbolIds),
  };
}

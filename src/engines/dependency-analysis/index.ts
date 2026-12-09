import {
  getSharedOsvClient,
  type OsvClient,
  type OsvEcosystem,
  type OsvPackageQuery,
} from '@/integrations/osv/client';
import type { CodeFileEntry, DependencyStatus, DependencyVulnerability } from '@/types/analysis';

interface ExtractedManifestDep extends OsvPackageQuery {
  filePath: string;
}

export const MANIFEST_VERSION_BASIS =
  'Resolved lockfile pins (package-lock.json) when present and declared lower-bound constraints (package.json, requirements.txt, pyproject.toml, go.mod, Cargo.toml).';

const MAX_DEPS_PER_LOCKFILE = 120;

function normalizeSemverPin(rawVersion: string): string | null {
  const cleaned = rawVersion.trim().replace(/^[\^~>=<=\s]+/, '');
  const match = cleaned.match(/^(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)/);
  return match?.[1] ?? null;
}

function normalizePyPiConstraint(spec: string): { name: string; version: string } | null {
  const clean = spec.split('#')[0]?.split(';')[0]?.trim() ?? '';
  if (!clean) return null;
  const match = clean.match(
    /^([A-Za-z0-9_.-]+)(?:\[[^\]]+\])?\s*(?:===|==|>=|~=)\s*([0-9][A-Za-z0-9._-]*)/,
  );
  if (!match?.[1] || !match[2]) return null;
  if (match[1].toLowerCase() === 'python') return null;
  return { name: match[1], version: match[2] };
}

function extractPackageLockDependencies(
  filePath: string,
  content: string,
): ExtractedManifestDep[] {
  try {
    const parsed = JSON.parse(content) as {
      packages?: Record<string, { version?: unknown; link?: unknown }>;
      dependencies?: Record<string, { version?: unknown; dependencies?: unknown }>;
    };

    const collected: Array<{ dep: ExtractedManifestDep; depth: number }> = [];
    const dedupe = new Set<string>();

    const pushCandidate = (name: string, rawVersion: unknown, depth: number) => {
      if (typeof rawVersion !== 'string' || !name) return;
      const pin = normalizeSemverPin(rawVersion);
      if (!pin) return;
      const key = `${name}@${pin}`;
      if (dedupe.has(key)) return;
      dedupe.add(key);
      collected.push({
        dep: { filePath, ecosystem: 'npm', name, version: pin },
        depth,
      });
    };

    if (parsed.packages && typeof parsed.packages === 'object') {
      for (const [pkgKey, meta] of Object.entries(parsed.packages)) {
        if (!pkgKey || !meta || typeof meta !== 'object' || meta.link === true) continue;
        const segments = pkgKey.split('node_modules/');
        const pkgName = segments[segments.length - 1];
        if (!pkgName || pkgName === pkgKey) continue;
        pushCandidate(pkgName, meta.version, segments.length - 1);
      }
    } else if (parsed.dependencies && typeof parsed.dependencies === 'object') {
      const queue: Array<{
        deps: Record<string, { version?: unknown; dependencies?: unknown }>;
        depth: number;
      }> = [{ deps: parsed.dependencies, depth: 1 }];
      while (queue.length > 0 && collected.length < MAX_DEPS_PER_LOCKFILE * 2) {
        const current = queue.shift()!;
        for (const [pkgName, meta] of Object.entries(current.deps)) {
          if (!meta || typeof meta !== 'object') continue;
          pushCandidate(pkgName, meta.version, current.depth);
          if (meta.dependencies && typeof meta.dependencies === 'object') {
            queue.push({
              deps: meta.dependencies as Record<string, { version?: unknown; dependencies?: unknown }>,
              depth: current.depth + 1,
            });
          }
        }
      }
    }

    collected.sort((a, b) => a.depth - b.depth);
    return collected.slice(0, MAX_DEPS_PER_LOCKFILE).map((item) => item.dep);
  } catch {
    return [];
  }
}

function extractPyprojectDependencies(
  filePath: string,
  content: string,
): ExtractedManifestDep[] {
  const deps: ExtractedManifestDep[] = [];
  const lines = content.split(/\r?\n/);
  let currentSection = '';
  let inDepArray = false;

  for (const rawLine of lines) {
    const clean = (rawLine.split('#')[0] ?? '').trim();
    if (!clean) continue;

    if (clean.startsWith('[')) {
      currentSection = clean.toLowerCase();
      inDepArray = false;
      continue;
    }

    const isPepListSection =
      currentSection === '[project]' ||
      currentSection === '[project.optional-dependencies]' ||
      currentSection === '[dependency-groups]';

    if (isPepListSection) {
      if (!inDepArray) {
        const arrStart = clean.match(
          currentSection === '[project]'
            ? /^dependencies\s*=\s*\[(.*)$/
            : /^[A-Za-z0-9_.-]+\s*=\s*\[(.*)$/,
        );
        if (!arrStart) continue;
        const remainder = arrStart[1] ?? '';
        for (const quoted of remainder.matchAll(/["']([^"']+)["']/g)) {
          if (!quoted[1]) continue;
          const item = normalizePyPiConstraint(quoted[1]);
          if (item) {
            deps.push({ filePath, ecosystem: 'PyPI', ...item });
          }
        }
        inDepArray = !remainder.includes(']');
        continue;
      }

      for (const quoted of clean.matchAll(/["']([^"']+)["']/g)) {
        if (!quoted[1]) continue;
        const item = normalizePyPiConstraint(quoted[1]);
        if (item) {
          deps.push({ filePath, ecosystem: 'PyPI', ...item });
        }
      }
      if (clean.includes(']')) {
        inDepArray = false;
      }
      continue;
    }

    if (/^\[tool\.poetry(?:\.group\.[^.\]]+)?\.dependencies\]$/.test(currentSection)) {
      const simpleMatch = clean.match(/^([A-Za-z0-9_.-]+)\s*=\s*["']([^"']+)["']/);
      const tableMatch = simpleMatch
        ? null
        : clean.match(/^([A-Za-z0-9_.-]+)\s*=\s*\{[^}]*version\s*=\s*["']([^"']+)["']/);
      const m = simpleMatch ?? tableMatch;
      if (m?.[1] && m[2] && m[1].toLowerCase() !== 'python') {
        const pin = normalizeSemverPin(m[2]) ?? m[2].replace(/^[\^~>=<\s]+/, '').trim();
        if (/^[0-9]/.test(pin)) {
          deps.push({ filePath, ecosystem: 'PyPI', name: m[1], version: pin });
        }
      }
    }
  }

  return deps;
}

export function extractManifestDependencies(files: CodeFileEntry[]): {
  manifestsScanned: string[];
  dependencies: ExtractedManifestDep[];
} {
  const manifestsScanned: string[] = [];
  const dependencies: ExtractedManifestDep[] = [];
  const seen = new Set<string>();

  const addDep = (dep: ExtractedManifestDep) => {
    const key = `${dep.filePath}:${dep.ecosystem}:${dep.name}@${dep.version}`;
    if (seen.has(key)) return;
    seen.add(key);
    dependencies.push(dep);
  };

  for (const file of files) {
    const baseName = (file.path.split('/').pop() ?? file.path).toLowerCase();

    if (baseName === 'package.json') {
      manifestsScanned.push(file.path);
      try {
        const pkg = JSON.parse(file.content) as {
          dependencies?: Record<string, unknown>;
          devDependencies?: Record<string, unknown>;
        };
        for (const section of [pkg.dependencies, pkg.devDependencies]) {
          if (!section || typeof section !== 'object') continue;
          for (const [name, ver] of Object.entries(section)) {
            if (typeof ver !== 'string') continue;
            const pin = normalizeSemverPin(ver);
            if (pin) {
              addDep({ filePath: file.path, ecosystem: 'npm', name, version: pin });
            }
          }
        }
      } catch {
        // Ignore malformed package.json
      }
      continue;
    }

    if (baseName === 'package-lock.json') {
      manifestsScanned.push(file.path);
      for (const dep of extractPackageLockDependencies(file.path, file.content)) {
        addDep(dep);
      }
      continue;
    }

    if (baseName === 'requirements.txt' || /^requirements[-_.].+\.txt$/.test(baseName)) {
      manifestsScanned.push(file.path);
      for (const line of file.content.split(/\r?\n/)) {
        const item = normalizePyPiConstraint(line);
        if (item) {
          addDep({ filePath: file.path, ecosystem: 'PyPI', ...item });
        }
      }
      continue;
    }

    if (baseName === 'pyproject.toml') {
      manifestsScanned.push(file.path);
      for (const dep of extractPyprojectDependencies(file.path, file.content)) {
        addDep(dep);
      }
      continue;
    }

    if (baseName === 'go.mod') {
      manifestsScanned.push(file.path);
      for (const line of file.content.split(/\r?\n/)) {
        const match = line
          .trim()
          .match(/^(?:require\s+)?([A-Za-z0-9./_-]+)\s+v([0-9]+\.[0-9]+\.[0-9]+[^\s]*)/);
        if (match?.[1] && match[2]) {
          addDep({
            filePath: file.path,
            ecosystem: 'Go' as OsvEcosystem,
            name: match[1],
            version: match[2],
          });
        }
      }
      continue;
    }

    if (baseName === 'cargo.toml') {
      manifestsScanned.push(file.path);
      let inDeps = false;
      for (const line of file.content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.startsWith('[')) {
          inDeps = trimmed === '[dependencies]' || trimmed === '[dev-dependencies]';
          continue;
        }
        if (!inDeps) continue;
        const match = trimmed.match(/^([A-Za-z0-9_-]+)\s*=\s*"([^"]+)"/);
        if (match?.[1] && match[2]) {
          const pin = normalizeSemverPin(match[2]);
          if (pin) {
            addDep({
              filePath: file.path,
              ecosystem: 'crates.io',
              name: match[1],
              version: pin,
            });
          }
        }
      }
    }
  }

  return { manifestsScanned, dependencies };
}

export interface DependencyAnalysisResult {
  status: DependencyStatus;
  versionBasis: string;
  manifestsScanned: string[];
  vulnerabilities: DependencyVulnerability[];
  warning?: string;
}

export async function analyzeDependencies(
  files: CodeFileEntry[],
  osvClient: Pick<OsvClient, 'queryBatch'> = getSharedOsvClient(),
): Promise<DependencyAnalysisResult> {
  const { manifestsScanned, dependencies } = extractManifestDependencies(files);
  if (dependencies.length === 0) {
    return {
      status: 'complete',
      versionBasis: MANIFEST_VERSION_BASIS,
      manifestsScanned,
      vulnerabilities: [],
    };
  }

  try {
    const batch = await osvClient.queryBatch(
      dependencies.map(({ ecosystem, name, version }) => ({ ecosystem, name, version })),
    );

    const vulnerabilities: DependencyVulnerability[] = [];
    batch.results.forEach((res, idx) => {
      const sourceDep = dependencies[idx];
      if (!sourceDep) return;
      for (const vuln of res.vulnerabilities) {
        vulnerabilities.push({
          packageName: sourceDep.name,
          ecosystem: sourceDep.ecosystem,
          version: sourceDep.version,
          osvId: vuln.id,
          aliases: vuln.aliases,
          severity: vuln.severity ?? 'unknown',
          summary: vuln.summary,
          fixedVersions: vuln.fixedVersions,
          filePath: sourceDep.filePath,
        });
      }
    });

    const status: DependencyStatus = batch.degraded ? 'partial' : batch.status;
    return {
      status,
      versionBasis: MANIFEST_VERSION_BASIS,
      manifestsScanned,
      vulnerabilities,
      warning: batch.warning,
    };
  } catch (error) {
    return {
      status: 'unavailable',
      versionBasis: MANIFEST_VERSION_BASIS,
      manifestsScanned,
      vulnerabilities: [],
      warning:
        error instanceof Error
          ? `OSV.dev lookup unavailable (${error.message}); dependency CVE checks could not be completed.`
          : 'OSV.dev lookup unavailable; dependency CVE checks could not be completed.',
    };
  }
}

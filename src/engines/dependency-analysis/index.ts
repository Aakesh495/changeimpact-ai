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
  'Declared manifest version ranges (lower-bound extraction from package.json, requirements.txt, go.mod, Cargo.toml), not resolved lockfile pins.';

function normalizeSemverPin(rawVersion: string): string | null {
  const cleaned = rawVersion.trim().replace(/^[\^~>=<=\s]+/, '');
  const match = cleaned.match(/^(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)/);
  return match?.[1] ?? null;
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

    if (baseName === 'requirements.txt') {
      manifestsScanned.push(file.path);
      for (const line of file.content.split(/\r?\n/)) {
        const clean = line.split('#')[0]?.trim() ?? '';
        const match = clean.match(/^([A-Za-z0-9_.-]+)\s*(?:==|>=|~=)\s*([0-9][A-Za-z0-9._-]*)/);
        if (match?.[1] && match[2]) {
          addDep({
            filePath: file.path,
            ecosystem: 'PyPI',
            name: match[1],
            version: match[2],
          });
        }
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

/**
 * Manual Live Smoke Script (Excluded from `npm test`)
 * Run manually when network access and optional API keys are available:
 *   NODE_OPTIONS="--conditions=react-server" npx tsx scripts/live-smoke.ts
 */

import { OsvClient } from '../src/integrations/osv/client';

async function main() {
  console.log('Running live OSV.dev smoke check against https://api.osv.dev ...');
  const osv = new OsvClient();
  const res = await osv.queryBatch([
    { ecosystem: 'npm', name: 'lodash', version: '4.17.20' },
    { ecosystem: 'PyPI', name: 'requests', version: '2.25.0' },
  ]);

  console.log('OSV status:', res.status, 'degraded:', res.degraded);
  for (const r of res.results) {
    console.log(
      `${r.query.ecosystem}:${r.query.name}@${r.query.version} -> ${r.vulnerabilities.length} unique issue(s)`,
    );
    for (const v of r.vulnerabilities.slice(0, 3)) {
      console.log(`  - ${v.id} (aliases: ${v.aliases.join(', ')}) fixed=${v.fixedVersions.join(',')}`);
    }
  }
}

main().catch((err) => {
  console.error('Live smoke failed:', err);
  process.exitCode = 1;
});

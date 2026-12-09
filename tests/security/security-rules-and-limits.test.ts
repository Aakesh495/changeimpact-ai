import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { summarizeProjectLanguages } from '@/engines/language-detection/detector';
import { runStaticSecurityRules } from '@/engines/security-analysis/rules';
import { scanAndRedactSecrets } from '@/engines/security-analysis/secrets';
import { InMemoryRateLimiter } from '@/lib/limits/rate-limit';
import { extractSafeZipFiles } from '@/lib/security/archive';
import { sanitizeUploadPath } from '@/lib/security/path';

describe('Security Rules, Secret Placeholders, Zip Bounds & Rate Limiter', () => {
  it('flags JS/TS and Python vulnerability rules accurately while skipping safe comments and SafeLoader', () => {
    const files = [
      {
        path: 'src/risky.ts',
        content: [
          '// safe comment eval("ignored")',
          'export function run(input: string) {',
          '  child_process.execSync(`ls ${input}`);',
          '  const sql = `SELECT * FROM users WHERE id = ${input}`;',
          '  const agent = { rejectUnauthorized: false };',
          '  return { sql, agent };',
          '}',
          'export const View = { dangerouslySetInnerHTML: { __html: "x" } };',
        ].join('\n'),
      },
      {
        path: 'worker/risky.py',
        content: [
          '# safe comment yaml.load(data)',
          'import subprocess, pickle, yaml, hashlib',
          'def bad(raw: bytes, text: str):',
          '    subprocess.run(text, shell=True)',
          '    pickle.loads(raw)',
          '    yaml.load(text)',
          '    yaml.load(text, Loader=SafeLoader)',
          '    hashlib.md5(raw)',
          '    return eval(text)',
        ].join('\n'),
      },
    ];

    const { perFile } = summarizeProjectLanguages(files);
    const findings = runStaticSecurityRules(files, perFile);
    const categories = new Set(findings.map((f) => f.category));

    expect(categories.has('command_injection')).toBe(true);
    expect(categories.has('sql_injection')).toBe(true);
    expect(categories.has('insecure_transport')).toBe(true);
    expect(categories.has('xss')).toBe(true);
    expect(categories.has('insecure_deserialization')).toBe(true);
    expect(categories.has('weak_cryptography')).toBe(true);
    expect(categories.has('code_injection')).toBe(true);

    // Line 7 has Loader=SafeLoader and should NOT be flagged by yaml.load rule
    expect(findings.some((f) => f.filePath === 'worker/risky.py' && f.line === 7)).toBe(false);
    // Line 1 is a comment and must NOT be flagged
    expect(findings.some((f) => f.line === 1)).toBe(false);
  });

  it('skips placeholder literals and masks Stripe/PEM/JWT secrets deterministically', () => {
    const fakeStripe = ['sk', 'live', '1234567890abcdef12345678'].join('_');
    const fakeJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMSJ9.signaturepart1234';
    const scan = scanAndRedactSecrets([
      {
        path: 'src/creds.ts',
        content: [
          'const api_key = "your_placeholder_key_here";',
          `const stripe = "${fakeStripe}";`,
          `const token = "${fakeJwt}";`,
        ].join('\n'),
      },
    ]);

    expect(scan.secretsRedactedCount).toBe(2);
    expect(scan.redactedFiles[0]?.content).toContain('your_placeholder_key_here');
    expect(scan.redactedFiles[0]?.content).not.toContain(fakeStripe);
    expect(scan.redactedFiles[0]?.content).not.toContain(fakeJwt);
  });

  it('rejects malformed zip archives, zip bombs, null-byte paths, and enforces rate limiter bounds', () => {
    expect(() => sanitizeUploadPath('')).toThrow();
    expect(() => sanitizeUploadPath('src/file\0.ts')).toThrow(/null byte/i);

    expect(() => extractSafeZipFiles(new Uint8Array([1, 2, 3, 4]))).toThrow(/corrupted/i);

    // Highly compressible payload (>100x compression ratio) triggers zip-bomb guard
    const repetitive = new Uint8Array(300_000).fill(65);
    const bombZip = zipSync({ 'big.txt': repetitive }, { level: 9 });
    expect(repetitive.byteLength / bombZip.byteLength).toBeGreaterThan(100);
    expect(() => extractSafeZipFiles(bombZip)).toThrow(/zip bomb/i);

    const limiter = new InMemoryRateLimiter(2, 1_000, 12);
    expect(limiter.check('10.0.0.1', 100).remaining).toBe(1);
    expect(limiter.check('10.0.0.1', 200).remaining).toBe(0);
    expect(() => limiter.check('10.0.0.1', 300)).toThrow();
    // Window reset recovers quota
    expect(limiter.check('10.0.0.1', 1_200).remaining).toBe(1);

    // High-cardinality IP churn stays bounded by maxBuckets
    for (let i = 0; i < 30; i += 1) {
      limiter.check(`10.0.1.${i}`, 1_300);
    }
    expect(limiter.check('10.0.1.29', 1_301).remaining).toBe(0);
  });
});

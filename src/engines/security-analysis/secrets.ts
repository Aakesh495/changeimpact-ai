import { createHash } from 'node:crypto';
import type { CodeFileEntry, SecurityFinding } from '@/types/analysis';

interface SecretPattern {
  type: string;
  title: string;
  severity: SecurityFinding['severity'];
  regex: RegExp;
  remediation: string;
}

const SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    type: 'aws_access_key',
    title: 'Potential AWS Access Key ID exposed',
    severity: 'critical',
    regex: /\b(AKIA[0-9A-Z]{16})\b/g,
    remediation: 'Revoke the AWS access key in IAM immediately and load credentials from environment or IAM roles.',
  },
  {
    type: 'github_pat',
    title: 'Potential GitHub Personal Access Token exposed',
    severity: 'critical',
    regex: /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    remediation: 'Revoke the GitHub token immediately and inject tokens exclusively via server environment variables.',
  },
  {
    type: 'google_api_key',
    title: 'Potential Google / Gemini API key exposed',
    severity: 'critical',
    regex: /\b(AIza[0-9A-Za-z_-]{25,})\b/g,
    remediation: 'Rotate the Google API key in Google Cloud / AI Studio and keep it strictly server-side.',
  },
  {
    type: 'stripe_secret_key',
    title: 'Potential Stripe secret key exposed',
    severity: 'critical',
    regex: /\b((?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,})\b/g,
    remediation: 'Roll the Stripe API key immediately and store it in secret management.',
  },
  {
    type: 'private_key_pem',
    title: 'Private key material detected in source',
    severity: 'critical',
    regex: /(-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----)/g,
    remediation: 'Remove private keys from source control, rotate key pairs, and mount keys via secure secret stores.',
  },
  {
    type: 'jwt_token',
    title: 'Hardcoded JWT token detected',
    severity: 'high',
    regex: /\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
    remediation: 'Remove hardcoded JWTs from source and generate short-lived tokens dynamically in tests or auth flows.',
  },
  {
    type: 'hardcoded_credential',
    title: 'Potential hardcoded secret or password literal',
    severity: 'high',
    regex: /\b(?:api_?key|secret_?key|auth_?token|db_?password|password|client_?secret)\b\s*[:=]\s*["']([^"'\r\n]{8,})["']/gi,
    remediation: 'Replace hardcoded credential literals with environment variable lookups.',
  },
];

function redactionTag(type: string, rawSecret: string): string {
  const hashPrefix = createHash('sha256').update(rawSecret).digest('hex').slice(0, 6);
  return `[REDACTED:${type}:${hashPrefix}]`;
}

function isPlaceholderLiteral(val: string): boolean {
  const lower = val.toLowerCase();
  return (
    lower.includes('redacted') ||
    lower.includes('example') ||
    lower.includes('placeholder') ||
    lower.includes('your_') ||
    lower === 'changeme' ||
    /^\*+$/.test(val)
  );
}

export interface SecretScanResult {
  findings: SecurityFinding[];
  redactedFiles: CodeFileEntry[];
  secretsRedactedCount: number;
}

export function scanAndRedactSecrets(files: CodeFileEntry[]): SecretScanResult {
  const findings: SecurityFinding[] = [];
  const redactedFiles: CodeFileEntry[] = [];
  let secretsRedactedCount = 0;

  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    const redactedLines: string[] = [];

    for (let i = 0; i < lines.length; i += 1) {
      let lineText = lines[i]!;
      const lineNum = i + 1;

      for (const pattern of SECRET_PATTERNS) {
        const regex = new RegExp(pattern.regex.source, pattern.regex.flags);
        lineText = lineText.replace(regex, (fullMatch, capturedGroup?: string) => {
          const secretValue = capturedGroup ?? fullMatch;
          if (pattern.type === 'hardcoded_credential' && isPlaceholderLiteral(secretValue)) {
            return fullMatch;
          }
          if (secretValue.includes('[REDACTED:')) {
            return fullMatch;
          }

          secretsRedactedCount += 1;
          const tag = redactionTag(pattern.type, secretValue);
          const maskedMatch = capturedGroup
            ? fullMatch.replace(capturedGroup, tag)
            : tag;

          findings.push({
            id: `sec_secret_${findings.length + 1}`,
            category: 'secret_exposure',
            severity: pattern.severity,
            title: pattern.title,
            filePath: file.path,
            line: lineNum,
            evidence: maskedMatch.trim().slice(0, 180),
            remediation: pattern.remediation,
            confidence: pattern.type === 'hardcoded_credential' ? 0.85 : 0.97,
            source: 'deterministic',
            verificationStatus: 'verified',
          });

          return maskedMatch;
        });
      }

      redactedLines.push(lineText);
    }

    redactedFiles.push({
      path: file.path,
      content: redactedLines.join('\n'),
    });
  }

  return {
    findings,
    redactedFiles,
    secretsRedactedCount,
  };
}

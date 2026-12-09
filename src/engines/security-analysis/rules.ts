import type { LanguageDetectionResult } from '@/engines/language-detection/detector';
import type { CodeFileEntry, SecurityFinding } from '@/types/analysis';

interface StaticRule {
  id: string;
  languages: readonly string[];
  category: string;
  severity: SecurityFinding['severity'];
  title: string;
  regex: RegExp;
  remediation: string;
  confidence: number;
}

const STATIC_RULES: readonly StaticRule[] = [
  {
    id: 'js-eval',
    languages: ['typescript', 'javascript'],
    category: 'code_injection',
    severity: 'high',
    title: 'Dynamic code evaluation via eval() or new Function() (CWE-95)',
    regex: /\b(?:eval\s*\(|new\s+Function\s*\()/,
    remediation: 'Remove eval()/Function constructor and use safe JSON parsing or declarative dispatch tables.',
    confidence: 0.94,
  },
  {
    id: 'js-child-process-exec',
    languages: ['typescript', 'javascript'],
    category: 'command_injection',
    severity: 'high',
    title: 'Shell command execution via child_process exec/execSync (CWE-78)',
    regex: /\b(?:execSync|exec)\s*\(\s*(?:`[^`]*\$\{|[^)]*\+)/,
    remediation: 'Use execFile/spawn with shell: false and pass arguments as an explicit array.',
    confidence: 0.9,
  },
  {
    id: 'js-dom-xss',
    languages: ['typescript', 'javascript'],
    category: 'xss',
    severity: 'high',
    title: 'Potential DOM XSS sink (dangerouslySetInnerHTML / innerHTML) (CWE-79)',
    regex: /\b(?:dangerouslySetInnerHTML|\.innerHTML\s*=)/,
    remediation: 'Render untrusted strings via React JSX escaping or sanitize strictly with DOMPurify.',
    confidence: 0.9,
  },
  {
    id: 'js-sql-interpolation',
    languages: ['typescript', 'javascript'],
    category: 'sql_injection',
    severity: 'critical',
    title: 'Potential SQL injection via string interpolation or concatenation (CWE-89)',
    regex: /(?:SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,80}(?:\$\{[^}]+\}|\+\s*[A-Za-z_])/i,
    remediation: 'Use parameterized prepared statements instead of interpolating variables into SQL strings.',
    confidence: 0.86,
  },
  {
    id: 'js-tls-disabled',
    languages: ['typescript', 'javascript'],
    category: 'insecure_transport',
    severity: 'high',
    title: 'TLS certificate validation disabled (rejectUnauthorized: false) (CWE-295)',
    regex: /rejectUnauthorized\s*:\s*false/,
    remediation: 'Remove rejectUnauthorized: false and configure proper CA certificates.',
    confidence: 0.98,
  },
  {
    id: 'py-subprocess-shell',
    languages: ['python'],
    category: 'command_injection',
    severity: 'critical',
    title: 'Python subprocess invoked with shell=True (CWE-78)',
    regex: /\bsubprocess\.(?:run|Popen|call|check_output)\s*\([^)]*shell\s*=\s*True/,
    remediation: 'Pass an argument list with shell=False to avoid shell metacharacter injection.',
    confidence: 0.96,
  },
  {
    id: 'py-unsafe-deserialization',
    languages: ['python'],
    category: 'insecure_deserialization',
    severity: 'critical',
    title: 'Unsafe Python deserialization via pickle.loads / yaml.load (CWE-502)',
    regex: /\b(?:pickle\.loads?\s*\(|yaml\.load\s*\((?![^)]*SafeLoader))/,
    remediation: 'Use json.loads() or yaml.safe_load() instead of pickle/unsafe yaml.load on untrusted data.',
    confidence: 0.95,
  },
  {
    id: 'py-eval-exec',
    languages: ['python'],
    category: 'code_injection',
    severity: 'high',
    title: 'Dynamic Python code execution via eval() or exec() (CWE-95)',
    regex: /\b(?:eval|exec)\s*\(/,
    remediation: 'Use ast.literal_eval() for literals or explicit parsers instead of eval/exec.',
    confidence: 0.9,
  },
  {
    id: 'py-requests-verify-false',
    languages: ['python'],
    category: 'insecure_transport',
    severity: 'high',
    title: 'TLS verification disabled (verify=False) in HTTP request (CWE-295)',
    regex: /\bverify\s*=\s*False\b/,
    remediation: 'Enable TLS certificate verification (verify=True or custom CA bundle).',
    confidence: 0.94,
  },
  {
    id: 'weak-hash',
    languages: ['typescript', 'javascript', 'python', 'go', 'rust', 'java'],
    category: 'weak_cryptography',
    severity: 'medium',
    title: 'Weak cryptographic hash (MD5 or SHA-1) usage (CWE-328)',
    regex: /\b(?:createHash\s*\(\s*['"](?:md5|sha1)['"]\)|hashlib\.(?:md5|sha1)\s*\()/i,
    remediation: 'Use SHA-256/SHA-3 for integrity checks or Argon2/bcrypt/scrypt for password hashing.',
    confidence: 0.92,
  },
];

export function runStaticSecurityRules(
  redactedFiles: CodeFileEntry[],
  detections: Map<string, LanguageDetectionResult>,
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];

  for (const file of redactedFiles) {
    const lang = detections.get(file.path)?.languageId ?? 'unknown';
    const lines = file.content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
      const lineText = lines[i]!;
      const trimmed = lineText.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;

      for (const rule of STATIC_RULES) {
        if (!rule.languages.includes(lang)) continue;
        if (rule.regex.test(lineText)) {
          findings.push({
            id: `sec_rule_${findings.length + 1}`,
            category: rule.category,
            severity: rule.severity,
            title: rule.title,
            filePath: file.path,
            line: i + 1,
            evidence: trimmed.slice(0, 180),
            remediation: rule.remediation,
            confidence: rule.confidence,
            source: 'deterministic',
            verificationStatus: 'verified',
          });
        }
      }
    }
  }

  return findings;
}

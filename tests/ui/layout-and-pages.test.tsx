// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import HomePage from '@/app/page';
import DashboardPage from '@/app/dashboard/page';
import AnalyzePage from '@/app/analyze/page';
import { GitHubPrLauncher } from '@/components/github/github-pr-launcher';
import { SelfCheckDashboard } from '@/components/selfcheck/selfcheck-dashboard';
import { Footer } from '@/components/layout/footer';
import { Navbar } from '@/components/layout/navbar';
import { AnalysisProvider } from '@/components/providers/analysis-provider';
import { EngineeringReportPanel } from '@/components/reports/engineering-report';
import { ImpactGraphPanel } from '@/components/impact/impact-graph';
import { SecurityAndDependenciesPanel } from '@/components/security/security-panel';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));

describe('Phase 9 UI & Accessibility Suite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders Navbar with primary navigation landmark and route links', () => {
    render(<Navbar />);
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(nav).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
    expect(screen.getByRole('link', { name: 'Workspace' })).toHaveAttribute('href', '/analyze');
    expect(screen.getByRole('link', { name: 'SelfCheck' })).toHaveAttribute('href', '/selfcheck');
  });

  it('renders Footer landmark with privacy notice', () => {
    render(<Footer />);
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(screen.getByText(/Zero uploaded code execution/i)).toBeInTheDocument();
  });

  it('renders HomePage with hero, pipeline visualization, and language registry', () => {
    render(<HomePage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      /Any Language\. Any Codebase\./i,
    );
    expect(screen.getByRole('link', { name: /Analyze Your Code/i })).toHaveAttribute(
      'href',
      '/dashboard',
    );
    expect(screen.getByText(/Transparent Language Capability Registry/i)).toBeInTheDocument();
    expect(screen.getByText('TypeScript')).toBeInTheDocument();
    expect(screen.getByText('Python')).toBeInTheDocument();
  });

  it('renders DashboardPage tabs with keyboard-navigable mode switching', () => {
    render(
      <AnalysisProvider>
        <DashboardPage />
      </AnalysisProvider>,
    );

    expect(screen.getByRole('heading', { level: 1, name: /Analysis Dashboard/i })).toBeInTheDocument();
    const uploadTab = screen.getByRole('tab', { name: /Upload Files \/ Zip/i });
    const githubTab = screen.getByRole('tab', { name: /GitHub Pull Request/i });
    const snippetTab = screen.getByRole('tab', { name: /Dual-Snippet Mode/i });

    fireEvent.click(uploadTab);
    expect(screen.getByLabelText(/Project Name/i)).toBeInTheDocument();

    fireEvent.click(githubTab);
    expect(screen.getByLabelText(/Public GitHub PR URL/i)).toBeInTheDocument();

    fireEvent.click(snippetTab);
    expect(screen.getByLabelText(/Old Code/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/New Code/i)).toBeInTheDocument();
  });

  it('renders AnalyzePage empty state and SelfCheckDashboard 6-criteria view', () => {
    const a = render(
      <AnalysisProvider>
        <AnalyzePage />
      </AnalysisProvider>,
    );
    expect(screen.getByRole('heading', { level: 1, name: /Analysis Workspace/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Run Controlled Demo/i })).toBeInTheDocument();
    a.unmount();

    render(
      <SelfCheckDashboard
        initialData={{
          generatedAt: new Date().toISOString(),
          overallReadiness: 'attention_required',
          criteria: [
            {
              criterion: 'A. Code Quality',
              checks: [{ id: 'ts', label: 'TS strict', status: 'passed', details: 'ok' }],
            },
            {
              criterion: 'B. Security',
              checks: [
                { id: 'sec', label: 'Credential isolation', status: 'passed', details: 'ok' },
                { id: 'gem', label: 'Gemini connectivity', status: 'not_configured', details: 'unset' },
                { id: 'gh', label: 'GitHub connectivity', status: 'needs_attention', details: 'verify live' },
              ],
            },
            {
              criterion: 'D. Testing',
              checks: [
                { id: 'e2e', label: 'E2E pipeline', status: 'not_tested', details: 'not yet run' },
              ],
            },
            {
              criterion: 'F. Problem Alignment',
              checks: [{ id: 'lang', label: 'Registry', status: 'passed', details: 'ok' }],
            },
          ],
        }}
      />,
    );
    expect(screen.getByText('A. Code Quality')).toBeInTheDocument();
    expect(screen.getByText('B. Security')).toBeInTheDocument();
    expect(screen.getByText('D. Testing')).toBeInTheDocument();
    expect(screen.getByText('F. Problem Alignment')).toBeInTheDocument();
    expect(screen.getByText('Needs Attention')).toBeInTheDocument();
    expect(screen.getByText('Not Configured')).toBeInTheDocument();
    expect(screen.getByText('Not Tested')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Verify Live Connectivity/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Run E2E Check/i })).toBeInTheDocument();
  });

  it('renders ImpactGraph accessible table fallback, Security panel, and Report test status', () => {
    render(
      <>
        <ImpactGraphPanel
          nodes={[
            {
              id: 'fn:a.ts:fn',
              label: 'verifyToken',
              filePath: 'src/auth.ts',
              kind: 'function',
              impactState: 'changed',
              source: 'deterministic',
              confidence: 0.98,
            },
          ]}
          edges={[]}
          affectedModulesCount={1}
        />
        <SecurityAndDependenciesPanel
          secretsRedactedCount={1}
          findings={[
            {
              id: 's1',
              category: 'secret_exposure',
              severity: 'critical',
              title: 'Exposed Key',
              filePath: 'src/auth.ts',
              line: 3,
              evidence: '[REDACTED:stripe_secret_key:123456]',
              remediation: 'Use env vars.',
              confidence: 0.97,
              source: 'deterministic',
              verificationStatus: 'verified',
            },
          ]}
          manifestsScanned={['package.json']}
          vulnerabilities={[]}
        />
        <EngineeringReportPanel
          report={{
            reportId: 'rep_1',
            sourceType: 'demo_fixture',
            projectName: 'demo',
            generatedAt: new Date().toISOString(),
            executiveSummary: {
              headline: '1 changed file',
              overallRiskLevel: 'high',
              riskScore: 65,
              scoreCaveats: [],
              summaryText: 'Summary text',
              aiStatus: 'completed',
            },
            languages: { detected: [], limitations: [] },
            diff: { files: [] },
            impact: { nodes: [], edges: [], affectedModulesCount: 1 },
            security: { secretsRedactedCount: 1, findings: [] },
            dependencies: {
              status: 'complete',
              versionBasis: 'Declared manifest ranges',
              manifestsScanned: ['package.json'],
              vulnerabilities: [],
            },
            aiReasoning: {
              status: 'completed',
              changeExplanation: 'Summary text',
              impactExplanations: [],
              regressionTests: [
                {
                  id: 't1',
                  title: 'Test invalid token',
                  targetFile: 'src/auth.ts',
                  priority: 'high',
                  rationale: 'Verify rejection',
                  executionStatus: 'recommended_not_executed',
                  verificationStatus: 'verified',
                },
              ],
              improvements: [],
            },
            confidenceAndLimitations: {
              overallConfidence: 'high',
              informationalNotes: ['Checked 1 manifest(s)'],
              limitations: [],
              unverifiedFindingsRejected: 0,
            },
            recommendedActions: ['Rotate key'],
          }}
        />
      </>,
    );

    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'verifyToken' })).toBeInTheDocument();
    expect(screen.getByText(/Recommended · Not Executed/i)).toBeInTheDocument();
    expect(screen.getByText('[REDACTED:stripe_secret_key:123456]')).toBeInTheDocument();
  });

  it('displays GitHub API quota, reset time, and clear auth/permission/rate-limit errors in GitHubPrLauncher', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === '/api/health') {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              capabilities: { githubTokenConfigured: true },
              githubRateLimit: {
                limit: 5000,
                remaining: 4992,
                resetAt: '2026-12-09T14:30:00.000Z',
                authenticated: true,
              },
            },
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'GITHUB_RATE_LIMITED',
            message: 'GitHub API primary rate limit exceeded (Remaining quota: 0/5000).',
            retryable: true,
          },
          meta: {
            requestId: 'req_1',
            githubRateLimit: {
              limit: 5000,
              remaining: 0,
              resetAt: '2026-12-09T14:45:00.000Z',
              authenticated: true,
            },
          },
        }),
        { status: 429 },
      );
    });

    render(<GitHubPrLauncher onReportReady={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(/Server GITHUB_TOKEN \(5,000 req\/hr\)/i)).toBeInTheDocument();
      expect(screen.getByText(/4992 \/ 5000/)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Public GitHub PR URL/i), {
      target: { value: 'https://github.com/acme/repo/pull/10' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyze GitHub PR/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/GitHub Primary Rate Limit Exhausted/i);
      expect(screen.getByText(/0 \/ 5000/)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('renders deterministic regression tests even when Gemini reasoning is unavailable', () => {
    render(
      <EngineeringReportPanel
        report={{
          reportId: 'rep_det',
          sourceType: 'github_pr',
          projectName: 'owner/repo#42',
          generatedAt: new Date().toISOString(),
          executiveSummary: {
            headline: '1 changed file',
            overallRiskLevel: 'medium',
            riskScore: 30,
            scoreCaveats: [],
            summaryText: 'Deterministic summary.',
            aiStatus: 'unavailable',
          },
          languages: { detected: [], limitations: [] },
          diff: { files: [] },
          impact: { nodes: [], edges: [], affectedModulesCount: 1 },
          security: { secretsRedactedCount: 0, findings: [] },
          dependencies: {
            status: 'complete',
            versionBasis: 'Declared manifest ranges',
            manifestsScanned: [],
            vulnerabilities: [],
          },
          aiReasoning: {
            status: 'unavailable',
            reason: 'Gemini unavailable.',
            impactExplanations: [],
            regressionTests: [
              {
                id: 'test_rec_1',
                title: 'Test changed function verifySession in src/auth.ts',
                targetFile: 'src/auth.ts',
                targetSymbol: 'verifySession',
                priority: 'high',
                rationale: 'Verify auth session validation.',
                executionStatus: 'recommended_not_executed',
                verificationStatus: 'verified',
              },
            ],
            improvements: [],
          },
          confidenceAndLimitations: {
            overallConfidence: 'medium',
            informationalNotes: [],
            limitations: ['Gemini unavailable.'],
            unverifiedFindingsRejected: 0,
          },
          recommendedActions: ['Run tests'],
        }}
      />,
    );

    expect(screen.getByText(/AI: unavailable/i)).toBeInTheDocument();
    expect(
      screen.getByText('Test changed function verifySession in src/auth.ts'),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Recommended · Not Executed/i).length).toBeGreaterThanOrEqual(1);
  });
});

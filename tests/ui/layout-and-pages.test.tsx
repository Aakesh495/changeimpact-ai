// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import HomePage from '@/app/page';
import DashboardPage from '@/app/dashboard/page';
import AnalyzePage from '@/app/analyze/page';
import { SelfCheckDashboard } from '@/components/selfcheck/selfcheck-dashboard';
import { Footer } from '@/components/layout/footer';
import { Navbar } from '@/components/layout/navbar';
import { AnalysisProvider } from '@/components/providers/analysis-provider';
import { EngineeringReportPanel } from '@/components/reports/engineering-report';
import { ImpactGraphPanel } from '@/components/impact/impact-graph';
import { SecurityAndDependenciesPanel } from '@/components/security/security-panel';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

describe('Phase 9 UI & Accessibility Suite', () => {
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
              checks: [{ id: 'sec', label: 'Env isolation', status: 'needs_attention', details: 'keys unset' }],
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
    expect(screen.getByText('F. Problem Alignment')).toBeInTheDocument();
    expect(screen.getByText('Needs Attention')).toBeInTheDocument();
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
    expect(screen.getByText('verifyToken')).toBeInTheDocument();
    expect(screen.getByText(/Recommended · Not Executed/i)).toBeInTheDocument();
    expect(screen.getByText('[REDACTED:stripe_secret_key:123456]')).toBeInTheDocument();
  });
});

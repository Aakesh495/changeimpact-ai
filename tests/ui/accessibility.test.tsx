// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import DashboardPage from '@/app/dashboard/page';
import { DiffViewerPanel } from '@/components/code-editor/diff-viewer';
import { Navbar } from '@/components/layout/navbar';
import { AnalysisProvider } from '@/components/providers/analysis-provider';
import { SecurityAndDependenciesPanel } from '@/components/security/security-panel';
import { UploadLauncher } from '@/components/upload/upload-launcher';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/dashboard',
}));

describe('Accessibility, Keyboard Navigation & Semantic ARIA Verification', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('marks active route with aria-current="page" in Navbar', () => {
    render(<Navbar />);
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current');
  });

  it('supports full WAI-ARIA keyboard tab navigation (ArrowRight, ArrowLeft, Home, End, aria-controls, roving tabIndex)', () => {
    render(
      <AnalysisProvider>
        <DashboardPage />
      </AnalysisProvider>,
    );

    const demoTab = screen.getByRole('tab', { name: /Controlled Demo/i });
    const uploadTab = screen.getByRole('tab', { name: /Upload Files \/ Zip/i });
    const snippetTab = screen.getByRole('tab', { name: /Dual-Snippet Mode/i });

    expect(demoTab).toHaveAttribute('aria-selected', 'true');
    expect(demoTab).toHaveAttribute('tabindex', '0');
    expect(uploadTab).toHaveAttribute('tabindex', '-1');
    expect(demoTab).toHaveAttribute('aria-controls', 'dashboard-mode-panel-demo');

    demoTab.focus();
    fireEvent.keyDown(demoTab, { key: 'ArrowRight' });
    expect(snippetTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(snippetTab);

    fireEvent.keyDown(snippetTab, { key: 'Home' });
    expect(uploadTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(uploadTab);

    fireEvent.keyDown(uploadTab, { key: 'End' });
    expect(snippetTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(snippetTab);

    fireEvent.keyDown(snippetTab, { key: 'ArrowLeft' });
    expect(demoTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(demoTab);
  });

  it('renders semantic table headers with scope="col" and caption in SecurityAndDependenciesPanel', () => {
    render(
      <SecurityAndDependenciesPanel
        secretsRedactedCount={0}
        findings={[]}
        dependencyStatus="partial"
        dependencyWarning="OSV lookup timed out after 5000ms"
        manifestsScanned={['package.json']}
        vulnerabilities={[
          {
            packageName: 'lodash',
            ecosystem: 'npm',
            version: '4.17.20',
            osvId: 'GHSA-35jh-r3h4-6jhm',
            aliases: [],
            severity: 'high',
            fixedVersions: ['4.17.21'],
            filePath: 'package.json',
          },
        ]}
      />,
    );

    expect(screen.getByText(/OSV lookup timed out after 5000ms/i)).toBeInTheDocument();
    const colHeaders = screen.getAllByRole('columnheader');
    expect(colHeaders.length).toBe(6);
    for (const th of colHeaders) {
      expect(th).toHaveAttribute('scope', 'col');
    }
  });

  it('renders accessible empty state and interactive file switcher in DiffViewerPanel plus Upload validation alert', () => {
    const emptyView = render(<DiffViewerPanel files={[]} />);
    expect(screen.getByText(/No file modifications were detected/i)).toBeInTheDocument();
    emptyView.unmount();

    render(
      <>
        <DiffViewerPanel
          files={[
            {
              path: 'src/a.ts',
              status: 'modified',
              languageId: 'typescript',
              capabilityTier: 'deep_ast',
              addedLines: 1,
              removedLines: 0,
              hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['+export const b = 2;'] }],
              changedFunctions: ['foo'],
              changedClasses: [],
              modifiedImports: [],
            },
            {
              path: 'src/b.py',
              status: 'added',
              languageId: 'python',
              capabilityTier: 'partial_structural',
              addedLines: 2,
              removedLines: 0,
              hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ['+def bar(): pass'] }],
              changedFunctions: ['bar'],
              changedClasses: [],
              modifiedImports: [],
            },
          ]}
        />
        <UploadLauncher onReportReady={vi.fn()} />
      </>,
    );

    const bBtn = screen.getByRole('button', { name: /src\/b\.py/i });
    fireEvent.click(bBtn);
    expect(bBtn).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText(/\+def bar\(\): pass/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Analyze Uploaded Code/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Select baseline or modified files/i);
  });
});

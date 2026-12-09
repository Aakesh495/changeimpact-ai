// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import HomePage from '@/app/page';
import DashboardPage from '@/app/dashboard/page';
import AnalyzePage from '@/app/analyze/page';
import SelfCheckPage from '@/app/selfcheck/page';
import { Navbar } from '@/components/layout/navbar';
import { Footer } from '@/components/layout/footer';

describe('Phase 1 UI & Accessibility Baseline', () => {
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

  it('renders HomePage, DashboardPage, AnalyzePage, and SelfCheckPage with accessible headings', () => {
    const { unmount } = render(<HomePage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Any Language\. Any Codebase\./i);
    expect(screen.getByRole('link', { name: /Analyze Your Code/i })).toHaveAttribute('href', '/dashboard');
    unmount();

    const d = render(<DashboardPage />);
    expect(screen.getByRole('heading', { level: 1, name: /Analysis Dashboard/i })).toBeInTheDocument();
    d.unmount();

    const a = render(<AnalyzePage />);
    expect(screen.getByRole('heading', { level: 1, name: /Analysis Workspace/i })).toBeInTheDocument();
    a.unmount();

    const s = render(<SelfCheckPage />);
    expect(screen.getByRole('heading', { level: 1, name: /SelfCheck Verification/i })).toBeInTheDocument();
    s.unmount();
  });
});

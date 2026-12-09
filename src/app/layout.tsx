import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Footer } from '@/components/layout/footer';
import { Navbar } from '@/components/layout/navbar';
import { AnalysisProvider } from '@/components/providers/analysis-provider';
import './globals.css';

export const metadata: Metadata = {
  title: 'ChangeImpact AI — Predict. Protect. Prevent.',
  description:
    'Universal developer intelligence platform to analyze code changes, impact radius, exposed secrets, dependency CVEs, and regression test recommendations.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="flex min-h-screen flex-col">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-cyan-400 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-slate-950"
        >
          Skip to main content
        </a>
        <AnalysisProvider>
          <Navbar />
          <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
            {children}
          </main>
          <Footer />
        </AnalysisProvider>
      </body>
    </html>
  );
}

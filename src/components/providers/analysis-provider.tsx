'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { EngineeringImpactReport } from '@/types/analysis';

interface AnalysisContextValue {
  currentReport: EngineeringImpactReport | null;
  recentReports: EngineeringImpactReport[];
  setActiveReport: (report: EngineeringImpactReport) => void;
  selectRecentReport: (reportId: string) => void;
  clearSessionReports: () => void;
}

const AnalysisContext = createContext<AnalysisContextValue | null>(null);

/**
 * Ephemeral in-memory React state for active analysis reports.
 * Never automatically persists source code or sensitive reports to localStorage.
 */
export function AnalysisProvider({ children }: { children: ReactNode }) {
  const [currentReport, setCurrentReport] = useState<EngineeringImpactReport | null>(null);
  const [recentReports, setRecentReports] = useState<EngineeringImpactReport[]>([]);

  const setActiveReport = useCallback((report: EngineeringImpactReport) => {
    setCurrentReport(report);
    setRecentReports((prev) => [report, ...prev.filter((r) => r.reportId !== report.reportId)].slice(0, 8));
  }, []);

  const selectRecentReport = useCallback(
    (reportId: string) => {
      const found = recentReports.find((r) => r.reportId === reportId);
      if (found) setCurrentReport(found);
    },
    [recentReports],
  );

  const clearSessionReports = useCallback(() => {
    setCurrentReport(null);
    setRecentReports([]);
  }, []);

  const value = useMemo(
    () => ({
      currentReport,
      recentReports,
      setActiveReport,
      selectRecentReport,
      clearSessionReports,
    }),
    [currentReport, recentReports, setActiveReport, selectRecentReport, clearSessionReports],
  );

  return <AnalysisContext.Provider value={value}>{children}</AnalysisContext.Provider>;
}

export function useAnalysisSession(): AnalysisContextValue {
  const ctx = useContext(AnalysisContext);
  if (!ctx) {
    throw new Error('useAnalysisSession must be used inside AnalysisProvider');
  }
  return ctx;
}

import { Navigate, useLocation } from 'react-router-dom';

export type AnalysisTab = 'masters' | 'agents' | 'tactical' | 'matrix';

export function parseAnalysisTab(value: string | null): AnalysisTab {
  if (value === 'agents' || value === 'tactical' || value === 'matrix') return value;
  return 'masters';
}

/** Old analysis URLs keep working (including any ?symbol=... query) by mapping
 * to the corresponding tab in the unified Analysis hub. */
export function LegacyAnalysisRedirect({ tab }: { tab: AnalysisTab }) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set('tab', tab);
  return <Navigate to={`/analysis?${params.toString()}`} replace />;
}

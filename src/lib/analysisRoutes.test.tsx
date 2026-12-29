import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { LegacyAnalysisRedirect, parseAnalysisTab } from './analysisRoutes';

function LocationEcho() {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{pathname}{search}</div>;
}

describe('analysis routes', () => {
  it('parses known tabs and defaults unknown/missing to masters', () => {
    expect(parseAnalysisTab('agents')).toBe('agents');
    expect(parseAnalysisTab('tactical')).toBe('tactical');
    expect(parseAnalysisTab('matrix')).toBe('matrix');
    expect(parseAnalysisTab('unknown')).toBe('masters');
    expect(parseAnalysisTab(null)).toBe('masters');
  });

  it.each([
    ['/tactical', 'tactical'],
    ['/masters', 'masters'],
    ['/trading-agents', 'agents'],
    ['/masters-matrix', 'matrix'],
  ])('redirects %s to /analysis with tab=%s', (oldPath, tab) => {
    render(
      <MemoryRouter initialEntries={[oldPath]}>
        <Routes>
          <Route path={oldPath} element={<LegacyAnalysisRedirect tab={tab as 'masters' | 'agents' | 'tactical' | 'matrix'} />} />
          <Route path="/analysis" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByTestId('location').textContent).toBe(`/analysis?tab=${tab}`);
  });

  it('preserves existing query params when redirecting a legacy URL', () => {
    render(
      <MemoryRouter initialEntries={['/masters?symbol=NVDA']}>
        <Routes>
          <Route path="/masters" element={<LegacyAnalysisRedirect tab="masters" />} />
          <Route path="/analysis" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByTestId('location').textContent).toBe('/analysis?symbol=NVDA&tab=masters');
  });
});

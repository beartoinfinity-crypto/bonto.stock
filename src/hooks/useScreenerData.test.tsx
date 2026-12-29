import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const quoteMock = vi.fn();
const histMock = vi.fn();
const edgeAvailableMock = vi.fn();

function makeBars(count = 120) {
  return Array.from({ length: count }, (_, i) => ({
    date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
    open: 100 + i * 0.1,
    high: 101 + i * 0.1,
    low: 99 + i * 0.1,
    close: 100 + i * 0.1,
    volume: 1_000_000,
  }));
}

vi.mock('@/lib/stockApi', () => ({
  fetchStockQuote: (symbol: string) => quoteMock(symbol),
  fetchHistoricalData: (symbol: string) => histMock(symbol),
}));

vi.mock('@/lib/edgeFn', () => ({
  isEdgeFnAvailable: () => edgeAvailableMock(),
  edgeFn: () => Promise.resolve({ data: null, error: null }),
}));

vi.mock('@/lib/storage', () => ({
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
  removeItem: (key: string) => localStorage.removeItem(key),
}));

vi.mock('@/lib/stockScreener', () => ({
  screenerStocks: [
    { symbol: 'AAA', name: 'Alpha', sector: 'Tech' },
    { symbol: 'BBB', name: 'Beta', sector: 'Tech' },
  ],
}));

beforeEach(() => {
  localStorage.clear();
  quoteMock.mockReset();
  histMock.mockReset();
  edgeAvailableMock.mockReset();
  edgeAvailableMock.mockResolvedValue(false);
  quoteMock.mockImplementation(async (symbol: string) => ({
    data: { symbol, price: 110, change: 1, changePercent: 0.9 },
    isRealData: true,
    fromCache: true,
    error: null,
  }));
  histMock.mockImplementation(async () => ({
    data: makeBars(),
    isRealData: true,
    fromCache: true,
    error: null,
  }));
});

async function loadHook() {
  vi.resetModules();
  const { useScreenerData } = await import('./useScreenerData');
  function Probe() {
    const { results, isLoading, refreshAll, fromCache } = useScreenerData();
    return (
      <div>
        <span data-testid="loading">{String(isLoading)}</span>
        <span data-testid="count">{results.filter(r => !r.isLoading).length}</span>
        <span data-testid="from-cache">{String(fromCache)}</span>
        <button onClick={() => refreshAll(true)}>refresh</button>
      </div>
    );
  }
  return Probe;
}

describe('useScreenerData shared cache', () => {
  it('does not re-analyze when switching tabs after a same-day screen', async () => {
    const Probe = await loadHook();
    const first = render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    expect(screen.getByTestId('count').textContent).toBe('2');
    expect(histMock).toHaveBeenCalledTimes(2);
    first.unmount();

    // Switching to another /screener/* tab mounts a fresh component instance.
    const second = render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    expect(screen.getByTestId('from-cache').textContent).toBe('true');
    expect(histMock).toHaveBeenCalledTimes(2);
    second.unmount();
  });

  it('re-analyzes only when Refresh is explicitly requested', async () => {
    const Probe = await loadHook();
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    expect(histMock).toHaveBeenCalledTimes(2);

    const edgeCallsBeforeRefresh = edgeAvailableMock.mock.calls.length;
    fireEvent.click(screen.getByText('refresh'));
    await waitFor(() => expect(histMock).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    // Same-day news/social sentiment is reused, avoiding edge-function spam.
    expect(edgeAvailableMock).toHaveBeenCalledTimes(edgeCallsBeforeRefresh);
  });

  it('falls back to the cloud-mirrored cache on another browser', async () => {
    const Probe = await loadHook();
    const first = render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    first.unmount();
    expect(localStorage.getItem('stockpulse_screener_results')).toBeTruthy();

    localStorage.removeItem('stockpulse_screener_results_v2');
    const OtherBrowser = await loadHook();
    render(<OtherBrowser />);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    expect(screen.getByTestId('from-cache').textContent).toBe('true');
    expect(histMock).toHaveBeenCalledTimes(2);
  });

  it('does not reuse a cache from a previous day', async () => {
    const Probe = await loadHook();
    const first = render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    first.unmount();

    const key = 'stockpulse_screener_results_v2';
    const cached = JSON.parse(localStorage.getItem(key) || '{}');
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    localStorage.setItem(key, JSON.stringify({ ...cached, computedAt: yesterday.toISOString() }));

    const NextDay = await loadHook();
    render(<NextDay />);
    await waitFor(() => expect(histMock).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
  });

  it('shares one in-flight analysis when switching tabs mid-run', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    histMock.mockImplementation(async () => {
      await gate;
      return { data: makeBars(), isRealData: true, fromCache: true, error: null };
    });

    const Probe = await loadHook();
    const first = render(<Probe />);
    await waitFor(() => expect(histMock).toHaveBeenCalledTimes(2));
    first.unmount();

    const second = render(<Probe />);
    expect(histMock).toHaveBeenCalledTimes(2);
    await act(async () => { release(); });
    await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
    expect(screen.getByTestId('count').textContent).toBe('2');
    second.unmount();
  });
});

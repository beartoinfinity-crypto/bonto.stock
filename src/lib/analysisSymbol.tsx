import { createContext, useCallback, useContext, useState } from 'react';
import { popularStocks, Stock } from './stockData';

export interface AnalysisSymbolContextValue {
  symbol: string;
  setSymbol: (symbol: string) => void;
}

export const AnalysisSymbolContext = createContext<AnalysisSymbolContextValue | null>(null);

/** Shared symbol across Analysis hub tabs; falls back to local state on old routes. */
export function useAnalysisSymbol(): AnalysisSymbolContextValue {
  const ctx = useContext(AnalysisSymbolContext);
  const [local, setLocal] = useState('AAPL');
  const setLocalUpper = useCallback((s: string) => {
    const upper = s.trim().toUpperCase();
    if (upper) setLocal(upper);
  }, []);
  return ctx ?? { symbol: local, setSymbol: setLocalUpper };
}

/** Curated entry when known, otherwise a self-consistent placeholder Stock. */
export function stockForSymbol(symbol: string): Stock {
  const sym = symbol.trim().toUpperCase();
  return popularStocks.find(s => s.symbol === sym) ?? {
    symbol: sym,
    name: sym,
    sector: 'Custom',
    price: 0,
    change: 0,
    changePercent: 0,
    volume: 0,
    marketCap: 'N/A',
    pe: 0,
    week52High: 0,
    week52Low: 0,
  };
}

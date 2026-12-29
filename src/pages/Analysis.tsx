import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { parseAnalysisTab, AnalysisTab } from '@/lib/analysisRoutes';
import {
  AlertTriangle, BarChart3, Brain, Crosshair, Grid3X3, Loader2, Wifi, WifiOff,
} from 'lucide-react';
import { Header } from '@/components/Header';
import { StockSearch } from '@/components/StockSearch';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { useStockData } from '@/hooks/useStockData';
import { AnalysisSymbolContext, stockForSymbol } from '@/lib/analysisSymbol';
import { analyzeStock, buildStockInput } from '@/lib/masterAnalysis';
import { DEFAULT_PARAMS, runEngine } from '@/lib/tacticalEngine';
import { getStrategyRecommendations } from '@/lib/strategyRecommendation';
import { cn } from '@/lib/utils';
import TradingMasters from './TradingMasters';
import TradingAgentsPage from './TradingAgentsPage';
import Tactical from './Tactical';
import MasterMatrix from './MasterMatrix';

const TABS: Array<{ id: AnalysisTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'masters', label: 'Masters', icon: BarChart3 },
  { id: 'agents', label: 'Agent report', icon: Brain },
  { id: 'tactical', label: 'Tactical replay', icon: Crosshair },
  { id: 'matrix', label: 'Universe matrix', icon: Grid3X3 },
];

export default function Analysis() {
  const [params, setParams] = useSearchParams();
  const symbol = (params.get('symbol') || 'AAPL').trim().toUpperCase();
  const tab = parseAnalysisTab(params.get('tab'));

  const setSymbol = (next: string) => {
    const upper = next.trim().toUpperCase();
    if (!upper || upper === symbol) return;
    const updated = new URLSearchParams(params);
    updated.set('symbol', upper);
    setParams(updated, { replace: true });
  };
  const setTab = (next: AnalysisTab) => {
    const updated = new URLSearchParams(params);
    updated.set('tab', next);
    setParams(updated, { replace: true });
  };

  // One shared symbol + data source for the verdict-first summary and tabs.
  const ctx = useMemo(() => ({ symbol, setSymbol }), [params, symbol]);
  return (
    <AnalysisSymbolContext.Provider value={ctx}>
      <AnalysisShell tab={tab} setTab={setTab} symbol={symbol} setSymbol={setSymbol} />
    </AnalysisSymbolContext.Provider>
  );
}

function AnalysisShell({
  tab, setTab, symbol, setSymbol,
}: {
  tab: AnalysisTab;
  setTab: (t: AnalysisTab) => void;
  symbol: string;
  setSymbol: (s: string) => void;
}) {
  const { selectedStock, historicalData, isLoading, isRealData, error, setSelectedStock } = useStockData(stockForSymbol(symbol));

  useEffect(() => {
    if (selectedStock.symbol !== symbol) setSelectedStock(stockForSymbol(symbol));
  }, [symbol, selectedStock.symbol, setSelectedStock]);

  const summary = useMemo(() => {
    if (isLoading || historicalData.length < 30 || selectedStock.symbol !== symbol) return null;
    const input = buildStockInput(selectedStock, historicalData);
    const masters = analyzeStock(symbol, input);
    const buy = masters.filter(m => m.verdict === 'BUY').length;
    const hold = masters.filter(m => m.verdict === 'HOLD').length;
    const watch = masters.filter(m => m.verdict === 'WATCH').length;
    const sell = masters.filter(m => m.verdict === 'SELL' || m.verdict === 'AVOID').length;
    const tactical = runEngine(historicalData, DEFAULT_PARAMS);
    const combined = getStrategyRecommendations(historicalData).recommendations
      .find(r => r.strategy === 'Combined Signal') ?? null;

    // Verdict-first: masters majority, tempered by tactical halt/state + combined pattern.
    let verdict = 'MIXED';
    let tone: 'bull' | 'bear' | 'neutral' = 'neutral';
    if (tactical?.blocked || sell >= 7) {
      verdict = 'CAUTION';
      tone = 'bear';
    } else if (buy >= 6 && (combined?.action ?? 'HOLD') !== 'SELL') {
      verdict = 'BULLISH';
      tone = 'bull';
    } else if (sell >= 5 && combined?.action === 'SELL') {
      verdict = 'BEARISH';
      tone = 'bear';
    } else if (combined?.action === 'BUY' || buy >= 4) {
      verdict = 'LEAN BULLISH';
      tone = 'bull';
    } else if (combined?.action === 'SELL' || sell >= 4) {
      verdict = 'LEAN BEARISH';
      tone = 'bear';
    }

    return {
      verdict, tone, buy, hold, watch, sell,
      tacticalState: tactical?.regime.state ?? 'N/A',
      tacticalAction: tactical?.entry.action ?? 'N/A',
      blocked: tactical?.blocked ?? null,
      patternAction: combined?.action ?? 'HOLD',
      patternConfidence: combined?.confidence ?? 0,
      price: selectedStock.price || historicalData[historicalData.length - 1]?.close || 0,
    };
  }, [isLoading, historicalData, selectedStock, symbol]);

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-6 max-w-7xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight flex items-center gap-3">
              <BarChart3 className="h-8 w-8 text-primary" />
              Analysis Hub
            </h1>
            <p className="text-muted-foreground mt-2">
              One rule-based view of Masters, Agent report, Tactical replay, and the Universe matrix.
              These are simplified deterministic models over the same price/volume/valuation proxies —
              not independent confirmation or financial advice.
            </p>
          </div>
          <Badge variant={isRealData ? 'default' : 'secondary'} className="gap-1.5 shrink-0">
            {isRealData ? <><Wifi className="h-3 w-3" /> Live Data</> : <><WifiOff className="h-3 w-3" /> Simulated / fallback</>}
          </Badge>
        </div>

        {/* Shared symbol bar */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="max-w-md flex-1">
            <StockSearch
              selectedStock={stockForSymbol(symbol)}
              onSelectStock={s => setSymbol(s.symbol)}
            />
          </div>
          {error && (
            <Badge variant="destructive" className="gap-1.5">
              <AlertTriangle className="h-3 w-3" /> {error}
            </Badge>
          )}
        </div>

        {/* Verdict-first summary */}
        <Card className={cn(
          summary?.tone === 'bull' && 'border-emerald-500/30 bg-emerald-500/5',
          summary?.tone === 'bear' && 'border-red-500/30 bg-red-500/5'
        )}>
          <CardContent className="p-5 space-y-4">
            {!summary ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Computing rule-based summary for {symbol}...
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="text-xs uppercase tracking-wide text-muted-foreground">Verdict · {symbol}</div>
                    <div className={cn(
                      'text-3xl font-extrabold mt-1',
                      summary.tone === 'bull' ? 'text-emerald-400' : summary.tone === 'bear' ? 'text-red-400' : 'text-amber-400'
                    )}>
                      {summary.verdict}
                    </div>
                    <div className="text-sm text-muted-foreground mt-1">
                      ${summary.price.toFixed(2)} · {summary.buy} BUY / {summary.hold} HOLD / {summary.watch} WATCH / {summary.sell} SELL+AVOID across 12 masters
                      {!isRealData && ' · based on simulated/fallback inputs'}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                    <div className="rounded-lg bg-muted/50 px-3 py-2">
                      <div className="text-xs text-muted-foreground">Tactical state</div>
                      <div className="font-mono font-semibold">{summary.tacticalState.replace(/_/g, ' ')}</div>
                    </div>
                    <div className="rounded-lg bg-muted/50 px-3 py-2">
                      <div className="text-xs text-muted-foreground">Tactical entry</div>
                      <div className="font-mono font-semibold">{summary.tacticalAction}</div>
                    </div>
                    <div className="rounded-lg bg-muted/50 px-3 py-2">
                      <div className="text-xs text-muted-foreground">Pattern signal</div>
                      <div className="font-mono font-semibold">{summary.patternAction} · {summary.patternConfidence}%</div>
                    </div>
                  </div>
                </div>
                {summary.blocked && (
                  <div className="text-xs text-red-400 flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5" /> Tactical halt: {summary.blocked}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  Verdict combines the 12-master majority with the rule-based pattern signal and tactical halt check.
                  Several masters share the same inputs; confidence scores are rule weights, not probabilities.
                </p>
              </>
            )}
          </CardContent>
        </Card>

        {/* Tabs */}
        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Analysis views">
          {TABS.map(t => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <Button
                key={t.id}
                variant={active ? 'default' : 'outline'}
                size="sm"
                className="gap-2 whitespace-nowrap"
                onClick={() => setTab(t.id)}
              >
                <Icon className="h-4 w-4" />
                {t.label}
              </Button>
            );
          })}
        </nav>

        {/* Active panel (embedded: no duplicate nav/header/title) */}
        <div>
          {tab === 'masters' && <TradingMasters embedded />}
          {tab === 'agents' && <TradingAgentsPage embedded />}
          {tab === 'tactical' && <Tactical embedded />}
          {tab === 'matrix' && <MasterMatrix embedded />}
        </div>
      </main>
    </div>
  );
}

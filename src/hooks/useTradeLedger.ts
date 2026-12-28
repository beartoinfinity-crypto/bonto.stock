/**
 * useTradeLedger.ts — loads/persists the simulated trader ledger and runs the
 * daily simulation pass against real engine signals.
 *
 * The shared daily universe is derived from the Master Matrix's persisted top-50
 * cache (`stockpulse_masters_top50`), which already carries each symbol's 12-master
 * verdicts, buy/sell counts and score. Masters-based personas (Value / Wealth /
 * Contrarian) and Momentum consume those rows directly (no recompute). Tactical
 * and Agent run their own (heavier) engines on a bounded subset — the day's
 * top-Matrix symbols plus anything they already hold — to keep the pass cheap.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as storage from '@/lib/storage';
import { generateHistoricalData, popularStocks, Stock, StockData } from '@/lib/stockData';
import { fetchStockQuote, fetchHistoricalData } from '@/lib/stockApi';
import { runEngine, DEFAULT_PARAMS } from '@/lib/tacticalEngine';
import { runTradingAgents } from '@/lib/tradingAgents';
import { analyzeStock, buildStockInput, StockMasterResult, summarizeMasterResult, isIndexTrackedSymbol } from '@/lib/masterAnalysis';
import { fetchStoredHistoryForSymbol, fetchLatestSessionCloses } from '@/lib/supabaseHistory';
import {
  LEDGER_KEY,
  LedgerStore,
  PersonaDaySignals,
  PersonaId,
  SymbolSignal,
  STARTING_CASH,
  PERSONA_IDS,
  appendHistory,
  createLedger,
  holdSignal,
  runDayForPerson,
  buildDecisionLog,
  valueDecision,
  wealthDecision,
  invertedWealthDecision,
  contrarianDecision,
  momentumDecision,
  tacticalDecision,
  agentDecision,
  basketDecision,
  basketSymbols,
  breakoutDecision,
  computeBarIndicators,
  lowVolDecision,
  meanReversionDecision,
  trendDecision,
  BarIndicators,
} from '@/lib/tradeSimulator';
import { pullLedger, pullFreshCloudPrices } from '@/lib/supabaseDb';
import { replayAccounts } from '@/lib/ledgerMerge';

/** Symbols the heavy engines (Tactical/Agent) are allowed to evaluate per day. */
const HEAVY_TOPN = 8;
/** Minimum bar count the tactical engine can meaningfully run on. */
const MIN_BARS = 30;

export function todayStr(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

type MatrixRow = StockMasterResult;

function loadLedger(): LedgerStore {
  try {
    const raw = storage.getJson<LedgerStore>(LEDGER_KEY);
    if (raw && raw.accounts && raw.trades) {
      if (!raw.decisions) raw.decisions = [];
      if (!raw.prices) raw.prices = {};
      if (!raw.history) raw.history = [];
      return raw;
    }
  } catch {
    /* ignore */
  }
  return createLedger();
}

function loadMatrixRows(): MatrixRow[] {
  try {
    const raw = storage.getItem('stockpulse_masters_top50');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.entries)) return parsed.entries;
  } catch {
    /* ignore */
  }
  return [];
}

/** Real OHLCV bars stored in Supabase (`stock_historical`, publicly readable).
 *  Used as the authoritative history when the live quote/history APIs are down —
 *  synthetic `generateHistoricalData` bars never carry tactical entry signals. */
async function storedHistoryFor(symbol: string): Promise<StockData[] | null> {
  try {
    const bars = await fetchStoredHistoryForSymbol(symbol);
    if (Array.isArray(bars) && bars.length >= MIN_BARS) return bars;
  } catch {
    /* ignore */
  }
  return null;
}

async function priceFor(symbol: string): Promise<number> {
  try {
    const q = await fetchStockQuote(symbol);
    if (q?.data?.price && q.data.price > 0) return q.data.price;
  } catch {
    /* ignore */
  }
  const stored = await storedHistoryFor(symbol);
  if (stored && stored.length) {
    const last = stored[stored.length - 1].close;
    if (last > 0) return last;
  }
  return 0;
}

async function stockFor(symbol: string, price: number): Promise<Stock> {
  const curated = popularStocks.find(s => s.symbol.toUpperCase() === symbol.toUpperCase());
  if (curated) return { ...curated, price: price || curated.price };
  return { symbol, name: symbol, sector: 'Custom', price: price || 0, change: 0, changePercent: 0, volume: 0, marketCap: '', pe: 0, week52High: 0, week52Low: 0 };
}

/** Resolve a symbol's daily bar series: live/cached API → stored Supabase
 *  history → synthetic. The tactical engine needs ≥ MIN_BARS real bars. */
async function historyFor(stock: Stock): Promise<StockData[]> {
  try {
    const h = await fetchHistoricalData(stock.symbol);
    if (Array.isArray(h?.data) && h.data.length > 0) return h.data;
  } catch {
    /* ignore */
  }
  const stored = await storedHistoryFor(stock.symbol);
  if (stored) return stored;
  return generateHistoricalData(stock.price || 100);
}

/**
 * Build the shared daily universe of analyzed rows.
 *
 * The shared universe is restricted to the two tracked index universes —
 * S&P 500 ∪ NASDAQ-100 (`isIndexTrackedSymbol`). Prefers the Master Matrix's
 * persisted top-50 cache (`stockpulse_masters_top50`, which carries each
 * symbol's 12-master verdicts/scores — no recompute); cached rows outside the
 * index universe are dropped. If that cache is empty (the Master Matrix page
 * hasn't been run in this browser yet), fall back to computing rows directly
 * from `popularStocks` (also filtered to the index universe) so the ledger
 * always has symbols to trade, independent of whether the Matrix page was ever
 * visited.
 */
async function buildUniverse(): Promise<MatrixRow[]> {
  const cached = loadMatrixRows();
  if (cached.length > 0) return cached.filter(r => isIndexTrackedSymbol(r.symbol));

  const rows: MatrixRow[] = [];
  const batchSize = 6;
  const universe = popularStocks.filter(s => isIndexTrackedSymbol(s.symbol));
  for (let i = 0; i < universe.length; i += batchSize) {
    const batch = universe.slice(i, i + batchSize);
    const done = await Promise.all(batch.map(async stock => {
      try {
        const price = stock.price || 100;
        const hist = await historyFor(stock);
        const input = buildStockInput({ ...stock, price }, hist);
        const masters = analyzeStock(stock.symbol, input);
        return summarizeMasterResult(stock.symbol, stock, price, stock.changePercent ?? 0, masters, {
          isSimulated: true,
        });
      } catch {
        return null;
      }
    }));
    for (const r of done) if (r) rows.push(r);
  }
  return rows;
}

/**
 * Run a full simulation day across all personas. Returns the updated ledger.
 *
 * WRITE-PROTECTED: a day simulates at most once. If `date` is already the
 * ledger's `lastRunDate` the call is a no-op that returns the ledger unchanged
 * — re-running the same day with different (live) prices is what corrupted the
 * records. To re-run a day, clear it first with the hook's `reset` (Reset today).
 */
export async function simulateDay(ledger: LedgerStore, date = todayStr()): Promise<LedgerStore> {
  if (ledger.lastRunDate === date) return ledger;
  const rows = await buildUniverse();
  const next = JSON.parse(JSON.stringify(ledger)) as LedgerStore;

  // Session semantics: simulate the last COMPLETED trading session (the
  // newest synced server bar). Fills carry that session's date and its
  // official close — inside the day's high-low range by construction. Offline
  // fallback: the wall-clock date + fresh quote-board prices.
  let simDate = date;
  let sessionCloses: Map<string, number> | null = null;
  try {
    const session = await fetchLatestSessionCloses();
    if (session && session.closes.size > 0) {
      simDate = session.date;
      sessionCloses = session.closes;
    }
  } catch { /* offline — wall-clock semantics below */ }
  if (sessionCloses && simDate <= ledger.lastRunDate) {
    // Server bars aren't newer than what the ledger already simulated —
    // already ran this session. (Write-protect stays keyed on lastRunDate.)
    if (simDate === ledger.lastRunDate) return ledger;
    if (simDate < ledger.lastRunDate) {
      // Server data lagging behind the ledger (e.g. local ran ahead with
      // live quotes) — keep using the requested date so we never go back.
      sessionCloses = null;
      simDate = date;
    }
  }

  // Fresh cloud quotes override cached Matrix prices before any decision or
  // fill runs — the Matrix cache can carry days-old prices (it's whatever the
  // browser had when the Matrix page last ran), while the nightly server sync
  // keeps stock_quotes current. Preference: the session's official close >
  // fresh quote-board price > stale matrix price. Verdicts/scores stay
  // Matrix-owned; only the market price is re-resolved so fills print at the
  // real market price.
  const freshPrices = await pullFreshCloudPrices();
  const online = sessionCloses != null || freshPrices.size > 0;
  if (online) {
    let pricedRows = 0;
    for (const row of rows) {
      const sym = row.symbol.toUpperCase();
      const close = sessionCloses?.get(sym);
      const q = freshPrices.get(sym);
      if (close && close > 0) { row.price = close; pricedRows++; }
      else if (q && q > 0) { row.price = q; pricedRows++; }
      else {
        // Online but no fresh market data for this symbol (outside the
        // nightly sync universe, or its rows are >4 days stale). Filling at
        // the cached Matrix price would date a stale price to this session —
        // the exact corruption the price-alignment fixes removed. Make it
        // untradeable. (Fully offline runs keep the cache — it's all they
        // have.)
        row.price = 0;
      }
    }
    if (pricedRows === 0) return ledger; // nothing verifiable — no-op day
  }

  const symbols = new Map<string, MatrixRow>();
  for (const r of rows) symbols.set(r.symbol.toUpperCase(), r);

  // Build the shared ranked universe (by score) plus anything currently held.
  const allSymbols = new Set<string>(symbols.keys());
  for (const p of Object.keys(next.accounts) as PersonaId[]) {
    for (const pos of next.accounts[p].positions) allSymbols.add(pos.symbol.toUpperCase());
  }
  const rankedList = [...symbols.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const heavySymbols = rankedList.slice(0, HEAVY_TOPN).map(r => r.symbol.toUpperCase());
  const basketSet = new Set(basketSymbols([...allSymbols]));

  // Fetch day prices for the whole universe once (shared across personas).
  const prices: Record<string, number> = {};
  for (const sym of allSymbols) {
    const row = symbols.get(sym);
    if (row && row.price > 0) prices[sym] = row.price;
    else prices[sym] = await priceFor(sym);
  }
  const histCache = new Map<string, StockData[]>();
  const indicatorsFor = async (sym: string): Promise<BarIndicators> => {
    const key = sym.toUpperCase();
    if (!histCache.has(key)) {
      const stock = await stockFor(key, prices[key] ?? symbols.get(key)?.price ?? 0);
      histCache.set(key, await historyFor(stock));
    }
    return computeBarIndicators(histCache.get(key)!);
  };

  const watch = (sym: string): SymbolSignal => {
    const row = symbols.get(sym);
    if (row) return holdSignal(row.symbol, prices[sym] ?? row.price, row.changePercent);
    return holdSignal(sym, prices[sym] ?? 0);
  };

  // Resolve the daily signal set for each persona.
  const days: PersonaDaySignals[] = [];
  for (const p of PERSONA_IDS) {
    const acct = next.accounts[p];
    const held = new Set(acct.positions.map(x => x.symbol.toUpperCase()));
    const universe = new Set<string>(allSymbols);
    // NOTE: `universe.add(undefined)` when held is empty would corrupt the set —
    // spreading into `.add()` with zero args adds `undefined`. Always guard.
    for (const s of held) universe.add(s);
    const symbolsHere = [...universe];

    const buySignals: SymbolSignal[] = [];
    const dayWatch: SymbolSignal[] = [];

    for (const sym of symbolsHere) {
      const row = symbols.get(sym);
      if (!row) { dayWatch.push(watch(sym)); continue; }
      const price = prices[sym] ?? row.price;

      // Price-verifiability gate: symbols with no fresh market data were
      // zeroed above (online runs). Never emit a BUY/SELL at a made-up price
      // — a zero-price fill would be nonsense (and Infinity shares at 0).
      // HOLD: exits re-evaluate once fresh data returns.
      if (!(price > 0)) { dayWatch.push(holdSignal(sym, 0, row.changePercent)); continue; }

      if (p === 'tactical' || p === 'agent') {
        const isHeavy = heavySymbols.includes(sym) || held.has(sym);
        if (!isHeavy) { dayWatch.push(holdSignal(sym, price, row.changePercent)); continue; }
      }

      const sig = await decisionFor(p, sym, row, price, basketSet.has(sym.toUpperCase()), () => indicatorsFor(sym));
      dayWatch.push(sig);
      if (sig.action === 'BUY') buySignals.push(sig);
    }

    days.push({ date: simDate, personaId: p, buySignals, watch: dayWatch });
  }

  // Apply each persona's day, persisting trades + account state, and record the
  // full decision log for that persona+date (accumulating across days, `decisions`
  // is keyed/runs by (personaId, date); we replace any prior entry for the same
  // day so a re-run doesn't duplicate, while older days are kept).
  for (const day of days) {
    const { account, trades } = runDayForPerson(next.accounts[day.personaId], day);
    next.accounts[day.personaId] = account;
    next.trades.push(...trades);

    const logEntry = buildDecisionLog(day);
    next.decisions = (next.decisions ?? []).filter(
      d => !(d.personaId === day.personaId && d.date === day.date)
    );
    next.decisions.push(logEntry);
  }
  next.lastRunDate = simDate;
  next.prices = prices;
  // Daily performance track: one equity snapshot per simulated day.
  next.history = appendHistory(next, simDate, next.accounts, prices);
  storage.setJson(LEDGER_KEY, next);
  return next;
}

async function decisionFor(
  persona: PersonaId,
  sym: string,
  row: MatrixRow,
  price: number,
  isBasket: boolean,
  indicatorsFor: () => Promise<BarIndicators>,
): Promise<SymbolSignal> {
  const changePercent = row.changePercent ?? 0;
  switch (persona) {
    case 'value':
      return valueDecision({ symbol: row.symbol, price, changePercent, score: row.score, buyCount: row.buyCount, sellCount: row.analyses.filter(a => a.verdict === 'SELL' || a.verdict === 'AVOID').length });
    case 'wealth':
      return wealthDecision({ symbol: row.symbol, price, changePercent, score: row.score, buyCount: row.buyCount, sellCount: row.analyses.filter(a => a.verdict === 'SELL' || a.verdict === 'AVOID').length });
    case 'inverted':
      return invertedWealthDecision({ symbol: row.symbol, price, changePercent, score: row.score, buyCount: row.buyCount, sellCount: row.analyses.filter(a => a.verdict === 'SELL' || a.verdict === 'AVOID').length });
    case 'contrarian':
      return contrarianDecision({ symbol: row.symbol, price, changePercent, score: row.score, buyCount: row.buyCount, sellCount: row.analyses.filter(a => a.verdict === 'SELL' || a.verdict === 'AVOID').length });
    case 'momentum': {
      const ind = await indicatorsFor();
      const trendUp = ind.sma20 != null && price > ind.sma20;
      return momentumDecision({ symbol: row.symbol, price, changePercent, score: row.score, buyCount: row.buyCount, sellCount: row.analyses.filter(a => a.verdict === 'SELL' || a.verdict === 'AVOID').length }, trendUp);
    }
    case 'trend':
      return trendDecision(row.symbol, price, await indicatorsFor());
    case 'meanrev':
      return meanReversionDecision(row.symbol, price, await indicatorsFor());
    case 'breakout':
      return breakoutDecision(row.symbol, price, await indicatorsFor());
    case 'lowvol':
      return lowVolDecision(row.symbol, price, await indicatorsFor());
    case 'basket':
      return isBasket ? basketDecision(row.symbol, price) : holdSignal(row.symbol, price, changePercent);
    case 'tactical': {
      const stock = await stockFor(sym, price);
      const hist = await historyFor(stock);
      const eng = runEngine(hist, { ...DEFAULT_PARAMS, accountEquity: 100_000 });
      if (!eng) return holdSignal(sym, price, changePercent);
      const action = eng.blocked ? 'HOLD' as const : eng.entry.action === 'BUY' ? 'BUY' as const : (eng.exit ? 'SELL' as const : 'HOLD' as const);
      const sizeFraction = eng.sizing?.finalSize && price > 0 ? Math.min(1, (eng.sizing.finalSize * price) / 100_000) : undefined;
      return tacticalDecision({ symbol: sym, price, action, stopLoss: eng.entry.stopLoss, takeProfit: eng.entry.takeProfit, sizeFraction });
    }
    case 'agent': {
      const stock = await stockFor(sym, price);
      const hist = await historyFor(stock);
      // Only hold / exit decisions run the full agent pipeline on current
      // holdings; non-holdings may be passed a simplified + bounded rating from
      // the matrix. For correctness we run the pipeline, bounded by HEAVY_TOPN.
      try {
        const res = await runTradingAgents(sym, { price, previousClose: price, volume: 0, marketCap: 0, pe: stock.pe && stock.pe > 0 ? stock.pe : undefined, historical: hist }, stock);
        return agentDecision({ symbol: sym, price: res.price || price, rating: res.final.rating, conviction: res.final.conviction });
      } catch {
        return holdSignal(sym, price, changePercent);
      }
    }
  }
}

export function useTradeLedger() {
  const [ledger, setLedger] = useState<LedgerStore>(() => loadLedger());
  const [running, setRunning] = useState(false);
  const inFlightRef = useRef(false);

  const lastRunDate = ledger?.lastRunDate ?? null;
  // "Caught up" = the latest completed session is simulated. Under session
  // semantics the ledger may legitimately record a date 1-3 wall-clock days
  // back (weekends/holidays) — the same 4-day window the bar-currency gate
  // uses. Older than that and the Run button re-arms.
  const ranToday = lastRunDate != null
    && (Date.now() - Date.parse(lastRunDate + 'T00:00:00Z') < 4 * 24 * 60 * 60 * 1000);

  const load = useCallback(() => setLedger(loadLedger()), []);

  // Refresh after a cloud boot hydration (`pullAll`). Re-pull the CLOUD copy
  // rather than trusting localStorage: the ledger mirror can be stale or
  // missing when it is too large for the origin's storage quota.
  useEffect(() => {
    const onSync = () => {
      pullLedger()
        .then(cloud => { if (cloud) setLedger(cloud); })
        .catch(() => load());
    };
    window.addEventListener('stockpulse-sync', onSync);
    return () => window.removeEventListener('stockpulse-sync', onSync);
  }, [load]);

  // Run path shared by the manual button and the /ledger auto-run. Pulls the
  // CLOUD ledger first (lossless merge) so the day-once decision is made
  // against every machine's state, then simulates only if today has not run
  // anywhere yet (simulateDay itself is that write-protect). Returns true when
  // a fresh day was simulated, false when it was already run / skipped.
  const runOnceToday = useCallback(async (): Promise<boolean> => {
    if (inFlightRef.current) return false;
    inFlightRef.current = true;
    setRunning(true);
    try {
      const fresh = (await pullLedger()) ?? loadLedger();
      setLedger(fresh);
      if (fresh.lastRunDate === todayStr()) return false;
      const next = await simulateDay(fresh, todayStr());
      setLedger(next);
      // simulateDay may resolve the newest completed session as already
      // simulated (server bars not newer than lastRunDate) — that's a no-op,
      // not a fresh day.
      return next.lastRunDate !== fresh.lastRunDate;
    } catch {
      return false;
    } finally {
      inFlightRef.current = false;
      setRunning(false);
    }
  }, []);

  // Server-authoritative re-run: the simulate-ledger edge fn clears the
  // latest simulated session (cloud) and re-simulates it in one atomic call.
  // The browser is a viewer — it never recomputes fills locally anymore
  // (local recompute is what let browser and cloud states diverge).
  const rerunOnServer = useCallback(async (): Promise<{ ok: boolean; date?: string; error?: string }> => {
    if (inFlightRef.current) return { ok: false, error: 'already running' };
    inFlightRef.current = true;
    setRunning(true);
    try {
      const res = await fetch('/api/ledger/rerun', { method: 'POST' });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) return { ok: false, error: body?.error ?? `server returned ${res.status}` };
      // Adopt the fresh server state locally (mirror, not merge).
      storage.setJson(LEDGER_KEY, { ...body.ledger });
      setLedger(body.ledger);
      return { ok: true, date: body.date };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      inFlightRef.current = false;
      setRunning(false);
    }
  }, []);

  // Replace local ledger entirely with the Supabase copy — the viewer's
  // refresh path. On mount the page calls this automatically so a fresh
  // browser or a stale localStorage shows the server's ledger immediately.
  const syncFromCloud = useCallback(async (): Promise<boolean> => {
    setRunning(true);
    try {
      const cloud = await pullLedger();
      if (!cloud) return false;
      storage.setJson(LEDGER_KEY, cloud);
      setLedger(cloud);
      return true;
    } catch {
      return false;
    } finally {
      setRunning(false);
    }
  }, []);

  // Viewer pull on mount: adopt the cloud ledger so a fresh browser or stale
  // localStorage immediately shows the server-authoritative state. Falls back
  // silently to the local copy when the server is unreachable.
  //
  // Also re-pull when the tab regains focus (throttled): a tab left open for
  // days otherwise keeps whatever snapshot it mounted with.
  useEffect(() => {
    let cancelled = false;
    let lastPull = 0;
    const pull = (force = false) => {
      const now = Date.now();
      if (!force && now - lastPull < 60_000) return;
      lastPull = now;
      pullLedger().then(cloud => {
        if (!cancelled && cloud) {
          setLedger(cloud);
        }
      }).catch(() => { /* viewer fallback: keep local copy */ });
    };
    pull(true);
    const onFocus = () => pull();
    const onVisible = () => { if (document.visibilityState === 'visible') pull(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return useMemo(
    () => ({ ledger, running, ranToday, lastRunDate, load, run: runOnceToday, runOnceToday, rerunOnServer, syncFromCloud }),
    [ledger, running, ranToday, lastRunDate, load, runOnceToday, rerunOnServer, syncFromCloud]
  );
}

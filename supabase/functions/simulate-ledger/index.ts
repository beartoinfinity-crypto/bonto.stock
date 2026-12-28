// deno-lint-ignore-file no-explicit-any
// Supabase Edge Function: simulate-ledger
//
// Runs the simulated-traders day ONCE, server-side, from cloud data only:
//   universe  <- stock_historical bars + stock_quotes, scored fresh with the
//                ported 12-master engine (no stale browser matrix snapshot)
//   prices    <- stock_historical official session closes / stock_quotes
//   ledger    <- stockpulse_kv key `stockpulse_trade_ledger` (upsert back)
//
// Mirrors the browser semantics of useTradeLedger.simulateDay + tradeSimulator:
//   - write-protected: a day runs at most once (lastRunDate === date -> no-op)
//   - 12 personas: 7 master/matrix/tactical/agent + 5 bar-derived strategies
//     (50/200 SMA trend, RSI mean reversion, Donchian breakout, low-vol,
//      equal-weight buy-and-hold benchmark)
//   - fills at the day's price, 10% equity per buy, -8% stop / +30% target
//     (benchmark has no stops)
//   - heals legacy same-day BUY+SELL conflicts on write
// Scheduled via pg_cron (see supabase/schedules.sql).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { runEngine, DEFAULT_PARAMS, StockData } from './engine.ts';
import { analyzeStock, buildStockInput, INDEX_UNIVERSE_TICKERS, summarizeMasterResult, Stock } from './masterAnalysis.ts';
import {
  STARTING_CASH, PERSONAS, PERSONA_IDS,
  PersonaId, Trade, PersonAccount, LedgerStore, SymbolSignal, PersonaDaySignals, BarIndicators, MatrixRowLike,
  appendHistory, replayAccounts, runDayForPerson, buildDecisionLog, holdSignal,
  valueDecision, wealthDecision, invertedWealthDecision, contrarianDecision, momentumDecision,
  tacticalDecision, agentDecision,
  trendDecision, meanReversionDecision, breakoutDecision, lowVolDecision, basketDecision, basketSymbols,
  computeBarIndicators,
} from './tradeSimulator.ts';

const LEDGER_KEY = 'stockpulse_trade_ledger';
const HEAVY_TOPN = 8;

// ─── Ledger I/O ─────────────────────────────────────────────────────

function createLedger(): LedgerStore {
  return {
    createdAt: new Date().toISOString(), initialCash: STARTING_CASH,
    accounts: replayAccounts([]), trades: [], lastRunDate: null,
    prices: {}, decisions: [], history: [],
  };
}

async function loadLedger(supabase: any): Promise<LedgerStore | null> {
  const { data } = await supabase.from('stockpulse_kv').select('value').eq('key', LEDGER_KEY).limit(1);
  if (!data?.length) return null;
  try {
    const parsed = JSON.parse(data[0].value) as LedgerStore;
    if (parsed && parsed.accounts && parsed.trades) {
      if (!parsed.decisions) parsed.decisions = [];
      if (!parsed.prices) parsed.prices = {};
      if (!parsed.history) parsed.history = [];
      return parsed;
    }
  } catch { /* corrupted row */ }
  return null;
}

async function saveLedger(supabase: any, ledger: LedgerStore): Promise<void> {
  const { error } = await supabase.from('stockpulse_kv').upsert(
    { key: LEDGER_KEY, value: JSON.stringify(ledger), updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  );
  if (error) throw new Error(`ledger upsert failed: ${error.message}`);
}

/** Heal legacy same-day BUY+SELL conflicts left by pre-write-protection re-runs. */
function healSameDayConflicts(trades: Trade[]): Trade[] {
  const byKey = new Map<string, Trade[]>();
  for (const t of trades) {
    const key = `${t.personaId}|${t.date}|${t.symbol.toUpperCase()}`;
    const list = byKey.get(key);
    if (list) list.push(t);
    else byKey.set(key, [t]);
  }
  const drop = new Set<string>();
  for (const group of byKey.values()) {
    const buys = group.filter(t => t.action === 'BUY');
    const sells = group.filter(t => t.action === 'SELL');
    if (buys.length === 0 || sells.length === 0) continue;
    const buyPrice = buys[0].price;
    if (sells.some(s => Math.abs(s.price - buyPrice) > 0.5)) {
      for (const s of sells) drop.add(s.id);
    }
  }
  if (drop.size === 0) return trades;
  return trades.filter(t => !drop.has(t.id));
}

/** Collapse legacy same-(persona, date, symbol, side) duplicate fills left by
 *  parallel pre-write-protection runs. Keep the larger notional so the single
 *  canonical fill matches what replayAccounts would have accepted. */
function dedupeFills(trades: Trade[]): Trade[] {
  const canonical = new Map<string, Trade>();
  for (const t of trades) {
    const key = `${t.personaId}|${t.date}|${t.symbol.toUpperCase()}|${t.action}`;
    const prev = canonical.get(key);
    if (!prev || t.value > prev.value || (t.value === prev.value && t.qty > prev.qty)) canonical.set(key, t);
  }
  return [...canonical.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

// ─── Cloud market data ──────────────────────────────────────────────

interface QuoteRow {
  price?: number; name?: string; sector?: string; pe?: number;
  marketCap?: string; week52High?: number; week52Low?: number;
}

/** Quotes are considered fresh for the same window as the browser's
 *  bar-currency gate (4 days) so weekends/holidays never misfire. */
const QUOTE_STALENESS_MS = 4 * 24 * 60 * 60 * 1000;

async function loadFreshQuotes(supabase: any): Promise<Map<string, QuoteRow>> {
  const { data } = await supabase.from('stock_quotes').select('symbol, updated_at, data');
  const out = new Map<string, QuoteRow>();
  if (!Array.isArray(data)) return out;
  const cutoff = Date.now() - QUOTE_STALENESS_MS;
  for (const row of data) {
    if (new Date(row.updated_at).getTime() < cutoff) continue;
    try {
      const q = JSON.parse(row.data);
      if (q?.price && q.price > 0) out.set(row.symbol.toUpperCase(), q);
    } catch { /* skip bad row */ }
  }
  return out;
}

/** Fetch the NEWEST bars: order descending + limit, then reverse to
 *  chronological. (Ordering ascending with a limit would return the OLDEST
 *  N rows of the multi-year history.) */
async function loadBars(supabase: any, symbol: string): Promise<StockData[]> {
  const { data } = await supabase.from('stock_historical')
    .select('date,open,high,low,close,volume')
    .eq('symbol', symbol.toUpperCase())
    .order('date', { ascending: false })
    .limit(300);
  if (!Array.isArray(data)) return [];
  return data
    .map((b: any) => ({
      date: String(b.date).slice(0, 10),
      open: b.open ?? b.close, high: b.high ?? b.close,
      low: b.low ?? b.close, close: b.close, volume: b.volume ?? 0,
    }))
    .filter((b: any) => typeof b.close === 'number')
    .reverse();
}

async function loadCloudPrice(supabase: any, symbol: string): Promise<number> {
  const { data: bars } = await supabase.from('stock_historical')
    .select('close').eq('symbol', symbol.toUpperCase()).order('date', { ascending: false }).limit(1);
  const last = bars?.[0]?.close;
  return typeof last === 'number' && last > 0 ? last : 0;
}

/** Official close of the simulated session for every symbol that has a bar
 *  on that date — the fill price. Always inside the day's high-low range by
 *  construction. */
async function loadSessionCloses(supabase: any, date: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  let from = 0;
  const PAGE = 1000;
  for (;;) {
    const { data, error } = await supabase.from('stock_historical')
      .select('symbol, close').eq('date', date).range(from, from + PAGE - 1);
    if (error || !Array.isArray(data)) break;
    for (const row of data) {
      if (typeof row.close === 'number' && row.close > 0) {
        out.set(row.symbol.toUpperCase(), row.close);
      }
    }
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return out;
}

// ─── Main ──────────────────────────────────────────────────────────

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function authorized(req: Request): Promise<boolean> {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret) return true;
  return req.headers.get('x-cron-secret') === secret;
}

Deno.serve(async (req) => {
  if (!(await authorized(req))) return jsonRes({ error: 'unauthorized' }, 401);

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // Read-only status probe (GET, or {"status":true}): reports which session is
  // newest, whether it's simulated, and when — WITHOUT running anything.
  const wantsStatus = req.method === 'GET' || (await req.clone().json().catch(() => ({})))?.status === true;
  if (wantsStatus) {
    const { data: latestBar } = await supabase.from('stock_historical')
      .select('date').order('date', { ascending: false }).limit(1);
    const latestSession = String(latestBar?.[0]?.date ?? '').slice(0, 10);
    const ledger = await loadLedger(supabase);
    const simulated = ledger?.lastRunDate != null;
    return jsonRes({
      ok: true,
      latestSession,
      lastRunDate: ledger?.lastRunDate ?? null,
      caughtUp: simulated && ledger!.lastRunDate! >= latestSession,
      latestSessionFillCount: simulated
        ? (ledger!.trades ?? []).filter(t => t.date === ledger!.lastRunDate).length
        : 0,
    });
  }

  // Body flags: { "rerun": true } clears the latest simulated session from
  // the CLOUD ledger and re-simulates it in the same request.
  let rerun = false;
  try {
    const body = await req.json();
    rerun = body?.rerun === true;
  } catch { /* no/empty body — normal scheduled run */ }

  // Session date = the last COMPLETED trading session (the newest synced bar).
  const { data: latestBar } = await supabase.from('stock_historical')
    .select('date').order('date', { ascending: false }).limit(1);
  const date = String(latestBar?.[0]?.date ?? new Date().toISOString().slice(0, 10)).slice(0, 10);

  // 1. Load ledger (or start fresh) — write-protect check.
  const ledger = (await loadLedger(supabase)) ?? createLedger();
  // Always rebuild accounts from canonical fills — ensures positions are
  // consistent even if prior runs left duplicate/corrupt state in the KV row.
  ledger.trades = dedupeFills(healSameDayConflicts(ledger.trades ?? []));
  ledger.accounts = replayAccounts(ledger.trades);
  if (ledger.lastRunDate === date && !rerun) {
    return jsonRes({ ok: true, simulated: false, reason: `already simulated session ${date}`, date });
  }
  if (rerun && ledger.lastRunDate != null) {
    const strip = ledger.lastRunDate;
    ledger.trades = (ledger.trades ?? []).filter(t => t.date !== strip);
    ledger.decisions = (ledger.decisions ?? []).filter(d => d.date !== strip);
    ledger.history = (ledger.history ?? []).filter(h => h.date !== strip);
    const remaining = ledger.trades.map(t => t.date).sort();
    ledger.lastRunDate = remaining.length ? remaining[remaining.length - 1] : null;
    ledger.accounts = replayAccounts(ledger.trades ?? []);
  }

  // 2. Cloud market data + fresh 12-master scoring from stored bars.
  const freshQuotes = await loadFreshQuotes(supabase);
  const sessionCloses = await loadSessionCloses(supabase, date);
  const histCache = new Map<string, StockData[]>();
  const barsFor = async (sym: string): Promise<StockData[]> => {
    if (!histCache.has(sym)) histCache.set(sym, await loadBars(supabase, sym));
    return histCache.get(sym)!;
  };

  const universe: MatrixRowLike[] = [];
  const candidates = [...new Set([...sessionCloses.keys(), ...freshQuotes.keys(), ...INDEX_UNIVERSE_TICKERS])]
    .filter(s => INDEX_UNIVERSE_TICKERS.has(s))
    .sort();
  for (const sym of candidates) {
    const close = sessionCloses.get(sym);
    const q = freshQuotes.get(sym);
    const price = close && close > 0 ? close : (q?.price && q.price > 0 ? q.price : 0);
    // A symbol with NO fresh market data is made untradeable (price 0) —
    // filling at a stale matrix/cache price would date that price to this session.
    if (!(price > 0)) continue;
    const bars = await barsFor(sym);
    if (bars.length < 30) continue;
    const prevClose = bars.length >= 2 ? bars[bars.length - 2].close : price;
    const changePercent = prevClose > 0 ? (price / prevClose - 1) * 100 : 0;
    const stock: Stock = {
      symbol: sym, name: q?.name ?? sym, sector: q?.sector ?? 'Unknown',
      price, change: price - prevClose, changePercent,
      volume: bars[bars.length - 1].volume ?? 0,
      marketCap: q?.marketCap ?? '0', pe: q?.pe ?? 0,
      week52High: q?.week52High ?? 0, week52Low: q?.week52Low ?? 0,
    };
    const analyses = analyzeStock(sym, buildStockInput(stock, bars));
    const res = summarizeMasterResult(sym, stock, price, changePercent, analyses);
    universe.push({
      symbol: sym, price, changePercent, score: res.score, buyCount: res.buyCount,
      sellCount: analyses.filter(a => a.verdict === 'SELL' || a.verdict === 'AVOID').length,
    });
  }
  if (universe.length === 0) {
    return jsonRes({ ok: false, simulated: false, reason: 'no fresh bars/quotes for index universe', date }, 503);
  }

  const rows = new Map(universe.map(r => [r.symbol.toUpperCase(), r]));
  const allSymbols = new Set(rows.keys());
  for (const p of PERSONA_IDS) {
    for (const pos of ledger.accounts[p].positions) allSymbols.add(pos.symbol.toUpperCase());
  }
  const rankedList = [...rows.values()].sort((a, b) => b.score - a.score);
  const heavySymbols = rankedList.slice(0, HEAVY_TOPN).map(r => r.symbol.toUpperCase());
  const basketSet = new Set(basketSymbols([...allSymbols]));

  const prices: Record<string, number> = {};
  for (const sym of allSymbols) {
    const row = rows.get(sym);
    prices[sym] = row && row.price > 0 ? row.price : await loadCloudPrice(supabase, sym);
  }

  const indCache = new Map<string, BarIndicators>();
  const indicatorsFor = async (sym: string): Promise<BarIndicators> => {
    if (!indCache.has(sym)) indCache.set(sym, computeBarIndicators(await barsFor(sym)));
    return indCache.get(sym)!;
  };

  // 3. Resolve each persona's daily signals.
  const days: PersonaDaySignals[] = [];
  for (const p of PERSONA_IDS) {
    const held = new Set(ledger.accounts[p].positions.map(x => x.symbol.toUpperCase()));
    const universeHere = new Set([...allSymbols, ...held]);
    const buySignals: SymbolSignal[] = [];
    const dayWatch: SymbolSignal[] = [];

    for (const sym of universeHere) {
      const row = rows.get(sym);
      if (!row) { dayWatch.push(holdSignal(sym, prices[sym] ?? 0)); continue; }
      const price = prices[sym] ?? row.price;

      // Price-verifiability gate: zero-price symbols can't trade.
      if (!(price > 0)) { dayWatch.push(holdSignal(sym, 0, row.changePercent)); continue; }

      if (p === 'tactical' || p === 'agent') {
        const isHeavy = heavySymbols.includes(sym) || held.has(sym);
        if (!isHeavy) { dayWatch.push(holdSignal(sym, price, row.changePercent)); continue; }
      }

      let sig: SymbolSignal;
      if (p === 'value') sig = valueDecision(row);
      else if (p === 'wealth') sig = wealthDecision(row);
      else if (p === 'inverted') sig = invertedWealthDecision(row);
      else if (p === 'contrarian') sig = contrarianDecision(row);
      else if (p === 'momentum') {
        const ind = await indicatorsFor(sym);
        sig = momentumDecision(row, ind.sma20 != null && price > ind.sma20);
      } else if (p === 'trend') sig = trendDecision(row.symbol, price, await indicatorsFor(sym));
      else if (p === 'meanrev') sig = meanReversionDecision(row.symbol, price, await indicatorsFor(sym));
      else if (p === 'breakout') sig = breakoutDecision(row.symbol, price, await indicatorsFor(sym));
      else if (p === 'lowvol') sig = lowVolDecision(row.symbol, price, await indicatorsFor(sym));
      else if (p === 'basket') sig = basketSet.has(sym.toUpperCase()) ? basketDecision(row.symbol, price) : holdSignal(sym, price, row.changePercent);
      else if (p === 'tactical') {
        const hist = await barsFor(sym);
        const eng = runEngine(hist, { ...DEFAULT_PARAMS, accountEquity: 100_000, initialEquity: 100_000 });
        if (!eng) sig = holdSignal(sym, price, row.changePercent);
        else {
          const action = eng.blocked ? 'HOLD' as const : eng.entry.action === 'BUY' ? 'BUY' as const : (eng.exit ? 'SELL' as const : 'HOLD' as const);
          const sizeFraction = eng.sizing?.finalSize && price > 0 ? Math.min(1, (eng.sizing.finalSize * price) / 100_000) : undefined;
          sig = tacticalDecision({ symbol: sym, price, action, stopLoss: eng.entry.stopLoss, takeProfit: eng.entry.takeProfit, sizeFraction });
        }
      } else {
        // agent — bounded rating from the fresh matrix consensus (full pipeline is too heavy for edge budget).
        const ratio = row.buyCount / 12;
        const rating = ratio >= 0.5 ? 'Buy' : ratio >= 0.35 ? 'Overweight' : row.sellCount >= 5 ? 'Sell' : row.sellCount >= 3 ? 'Underweight' : 'Hold';
        const conviction = Math.round(Math.min(100, Math.max(5, row.score)));
        sig = agentDecision({ symbol: sym, price, rating, conviction });
      }

      dayWatch.push(sig);
      if (sig.action === 'BUY') buySignals.push(sig);
    }
    days.push({ date, personaId: p, buySignals, watch: dayWatch });
  }

  // 4. Apply each persona's day.
  const next: LedgerStore = JSON.parse(JSON.stringify(ledger));
  for (const day of days) {
    const { account, trades } = runDayForPerson(next.accounts[day.personaId], day);
    next.accounts[day.personaId] = account;
    next.trades.push(...trades);
    const logEntry = buildDecisionLog(day);
    next.decisions = (next.decisions ?? []).filter(d => !(d.personaId === day.personaId && d.date === day.date));
    next.decisions.push(logEntry);
  }
  next.lastRunDate = date;
  next.prices = prices;
  next.trades = dedupeFills(healSameDayConflicts(next.trades));
  next.history = appendHistory(next, date, next.accounts, prices);

  // 5. Write back.
  await saveLedger(supabase, next);

  const summary = PERSONAS.map(p => ({
    persona: p.id,
    buys: next.trades.filter(t => t.date === date && t.personaId === p.id && t.action === 'BUY').length,
    sells: next.trades.filter(t => t.date === date && t.personaId === p.id && t.action === 'SELL').length,
  }));

  console.log(`[simulate-ledger] simulated ${date}: ${JSON.stringify(summary)}`);
  return jsonRes({ ok: true, simulated: true, reran: rerun, date, universe: universe.length, summary, ledger: next });
});

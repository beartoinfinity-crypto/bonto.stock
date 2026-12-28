// GENERATED FILE — do not edit by hand.
// Regenerate with scripts/gen-deno-ledger.cjs (mirrors src/lib/tradeSimulator.ts).

/**
 * tradeSimulator.ts — simulated multi-trader transaction ledger.
 *
 * A cast of named "people" (archetypes), each bound to a distinct analytic
 * engine (12 Masters / Matrix / Tactical / multi-agent), buy and sell across a
 * shared stock universe every trading day. Every transaction is recorded in a
 * persistent ledger, and each person's account (cash + positions) is
 * mark-to-market daily.
 *
 * Design (see docs/CODEBASE.md):
 *  - Personas: Value / Wealth / Contrarian (12 Masters), Momentum (Matrix
 *    rank/trend), Tactical (runEngine), Agent (runTradingAgents).
 *  - Decision: translate the bound engine's signal into BUY/SELL/HOLD gated by
 *    a per-person threshold.
 *  - Money: long-only, real-calendar; each person starts with $100k cash;
 *    fills at the day's quote; 10% of current equity per buy; -8% hard stop,
 *    +30% take-profit. No fees, no margin.
 *  - Universe: A shared daily set of symbols (e.g. the Master Matrix's ranked
 *    top-N). Personas apply their own thresholds on top.
 *
 * The signal layer is injected (`SignalSupplier`) so the pure account math is
 * unit-testable and the page can decide how to source each engine's output.
 */

export type Action = 'BUY' | 'SELL' | 'HOLD';

export type PersonaId =
  | 'value' | 'wealth' | 'contrarian' | 'momentum' | 'tactical' | 'agent' | 'inverted'
  | 'trend' | 'meanrev' | 'breakout' | 'lowvol' | 'basket';

export interface Persona {
  id: PersonaId;
  name: string;
  engine: string;
  description: string;
}

export const PERSONAS: Persona[] = [
  { id: 'value', name: 'Warren', engine: '12 Masters', description: 'Bargain hunter — buys strong consensus' },
  { id: 'wealth', name: 'Eleanor', engine: '12 Masters', description: 'High-conviction value — only pristine setups' },
  { id: 'inverted', name: 'Rosalind', engine: '12 Masters (inverted Eleanor)', description: 'Fades Eleanor — sells her picks, buys her rejects' },
  { id: 'contrarian', name: 'Temple', engine: '12 Masters (inverted)', description: 'Buys the hated, sells the loved' },
  { id: 'momentum', name: 'Nancy', engine: 'Matrix rank', description: 'Rides leaders above the trend line' },
  { id: 'tactical', name: 'Jerry', engine: 'Tactical engine', description: 'Entries/exits with stops and sizing' },
  { id: 'agent', name: 'Ada', engine: 'Trading agents', description: 'Full analyst+debate pipeline' },
  { id: 'trend', name: 'Clara', engine: '50/200 SMA trend', description: 'Long-only golden-cross trend follower' },
  { id: 'meanrev', name: 'Oscar', engine: 'RSI mean reversion', description: 'Buys oversold pullbacks, sells the bounce' },
  { id: 'breakout', name: 'Vera', engine: 'Donchian breakout', description: '20-day high breakouts with ATR stop, 10-day low exit' },
  { id: 'lowvol', name: 'Hugo', engine: 'Low-volatility guard', description: 'Only low-vol names above their 100-day SMA' },
  { id: 'basket', name: 'Index Basket', engine: 'Buy & hold benchmark', description: 'Equal-weight 10-name index basket, no stops (control)' },
];

export const PERSONA_IDS: PersonaId[] = PERSONAS.map(p => p.id);

/** Per-person, per-symbol signal computed by the bound engine for a day. */
export interface SymbolSignal {
  symbol: string;
  price: number;
  changePercent: number;
  /** Engine's coarse call for this symbol today. */
  action: Action;
  /** 0-100 strength of the signal (confidence / conviction / score-derived). */
  strength: number;
  /** Masters consensus detail (for Value/Wealth/Contrarian). */
  buyCount?: number;
  sellCount?: number;
  avgConfidence?: number;
  /** Engine-provided exit guidance (Tactical). */
  stopLoss?: number | null;
  takeProfit?: number | null;
  /** Optional engine-provided fractional size (0-1 of equity). */
  sizeFraction?: number;
  /** Buy-and-hold entry: no default stop/target (used by the benchmark). */
  noExit?: boolean;
  /** Human-readable reason for the call (persisted in the decision log). */
  reason?: string;
}

/** Daily per-symbol signal set for a single persona. */
export interface PersonaDaySignals {
  date: string;
  personaId: PersonaId;
  /** signals that led to a BUY decision (the person buys when fired). */
  buySignals: SymbolSignal[];
  /** every symbol the person currently holds or is evaluating. */
  watch: SymbolSignal[];
}

/** A single recorded decision for one symbol on one day (incl. HOLD). */
export interface PersonaDecision {
  symbol: string;
  action: Action;
  price: number;
  changePercent: number;
  strength: number;
  buyCount?: number;
  sellCount?: number;
  avgConfidence?: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  reason: string;
}

/** One persona's decision log for a given day. Accumulated across days. */
export interface DailyDecisionLog {
  date: string;
  personaId: PersonaId;
  decisions: PersonaDecision[];
}

/** A recorded fill. */
export interface Trade {
  id: string;
  date: string;
  personaId: PersonaId;
  symbol: string;
  action: 'BUY' | 'SELL';
  qty: number;
  price: number;
  value: number;
  realizedPnl: number; // 0 on buys; P/L on sells
  note: string;
}

/** An open holding. */
export interface Position {
  symbol: string;
  qty: number;
  avgCost: number;
  stop: number | null;
  target: number | null;
}

export interface PersonAccount {
  personaId: PersonaId;
  cash: number;
  positions: Position[];
  lastRunDate: string | null;
}

/** One day's recorded performance: every persona's equity at that day's close. */
export interface LedgerHistoryEntry {
  date: string;
  /** personaId -> mark-to-market equity (cash + positions at the day's prices). */
  equity: Partial<Record<PersonaId, number>>;
  /** prices snapshot used for marking that day (positions + universe). */
  prices: Record<string, number>;
}

export interface LedgerStore {
  createdAt: string;
  initialCash: number;
  accounts: Record<PersonaId, PersonAccount>;
  trades: Trade[];
  /** date (YYYY-MM-DD) of the most recent completed simulation pass. */
  lastRunDate: string | null;
  /** symbol -> closing price snapshot from the last simulated day (for M2M). */
  prices: Record<string, number>;
  /** accumulated per-person, per-day decision logs (incl. HOLDs). */
  decisions: DailyDecisionLog[];
  /** one entry per simulated day — the daily performance track record. */
  history: LedgerHistoryEntry[];
}

export const LEDGER_KEY = 'stockpulse_trade_ledger';

export const STARTING_CASH = 100_000;
export const POSITION_FRACTION = 0.1; // 10% of current equity per buy
export const STOP_LOSS = -0.08;
export const TAKE_PROFIT = 0.30;

/** Create a fresh empty ledger. */
export function createLedger(): LedgerStore {
  const accounts = {} as Record<PersonaId, PersonAccount>;
  for (const p of PERSONAS) {
    accounts[p.id] = { personaId: p.id, cash: STARTING_CASH, positions: [], lastRunDate: null };
  }
  return { createdAt: new Date().toISOString(), initialCash: STARTING_CASH, accounts, trades: [], lastRunDate: null, prices: {}, decisions: [], history: [] };
}

/** Record one simulated day's equity snapshot into `history` (union by date:
 *  a re-run of the same date replaces that day's entry; other days are kept). */
export function appendHistory(
  ledger: LedgerStore,
  date: string,
  accounts: Record<PersonaId, PersonAccount>,
  prices: Record<string, number>,
): LedgerHistoryEntry[] {
  const equity = {} as LedgerHistoryEntry['equity'];
  for (const p of PERSONAS) {
    const acct = accounts[p.id];
    if (acct) equity[p.id] = round2(accountEquity(acct, prices));
  }
  const entry: LedgerHistoryEntry = { date, equity, prices };
  return [...(ledger.history ?? []).filter(h => h.date !== date), entry]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Daily P/L series per persona from history: equity deltas between consecutive days. */
export function dailyPnlSeries(history: LedgerHistoryEntry[], personaId: PersonaId, initialCash = STARTING_CASH): Array<{ date: string; pnl: number }> {
  const out: Array<{ date: string; pnl: number }> = [];
  let prev = initialCash;
  for (const h of [...history].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const eq = h.equity[personaId];
    if (typeof eq !== 'number') continue;
    out.push({ date: h.date, pnl: round2(eq - prev) });
    prev = eq;
  }
  return out;
}

let tradeSeq = 0;
function nextTradeId(): string {
  tradeSeq += 1;
  return `t${Date.now()}_${tradeSeq}`;
}

/** Current mark-to-market equity of an account. */
export function accountEquity(acct: PersonAccount, prices: Record<string, number>): number {
  return acct.cash + positionValue(acct, prices);
}

/** Current mark-to-market value of all open positions (no cash). */
export function positionValue(acct: PersonAccount, prices: Record<string, number>): number {
  let pxTotal = 0;
  for (const pos of acct.positions) {
    const px = prices[pos.symbol] ?? pos.avgCost;
    pxTotal += pos.qty * px;
  }
  return pxTotal;
}

/** Total P/L (started at STARTING_CASH) for a person. */
export function personaPnl(acct: PersonAccount, prices: Record<string, number>): number {
  return accountEquity(acct, prices) - STARTING_CASH;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Apply one day's signals to a person's account. Pure: returns a new account
 * plus a list of trades; does not mutate the input.
 */
export function runDayForPerson(
  acct: PersonAccount,
  day: PersonaDaySignals,
): { account: PersonAccount; trades: Trade[] } {
  const trades: Trade[] = [];
  const account: PersonAccount = {
    personaId: acct.personaId,
    cash: acct.cash,
    positions: acct.positions.map(p => ({ ...p })),
    lastRunDate: day.date,
  };
  const prices: Record<string, number> = {};
  for (const s of day.watch) prices[s.symbol] = s.price;

  const positionsBySymbol = new Map(account.positions.map(p => [p.symbol.toUpperCase(), p]));

  // 1. Evaluate exits for existing positions (signal flip / stop / target).
  const soldToday = new Set<string>(); // prevent same-day re-entry after exit
  for (const s of day.watch) {
    const pos = positionsBySymbol.get(s.symbol.toUpperCase());
    if (!pos) continue;
    const sell = shouldSell(pos, s);
    if (sell) {
      const qty = pos.qty;
      const value = round2(qty * s.price);
      const cost = round2(qty * pos.avgCost);
      const realizedPnl = round2(value - cost);
      account.cash = round2(account.cash + value);
      account.positions = account.positions.filter(p => p.symbol.toUpperCase() !== s.symbol.toUpperCase());
      soldToday.add(s.symbol.toUpperCase());
      trades.push({
        id: nextTradeId(),
        date: day.date,
        personaId: day.personaId,
        symbol: s.symbol,
        action: 'SELL',
        qty,
        price: s.price,
        value,
        realizedPnl,
        note: `exit (${sell})`,
      });
    }
  }

  // 2. Evaluate buys.
  for (const s of day.buySignals) {
    if (positionsBySymbol.has(s.symbol.toUpperCase())) continue; // already holding — no doubling up
    if (soldToday.has(s.symbol.toUpperCase())) continue; // don't re-enter a symbol sold today
    if (s.action !== 'BUY') continue;
    const equity = accountEquity(account, prices);
    const budget = equity * (s.sizeFraction ?? POSITION_FRACTION);
    if (budget <= 0) continue;
    const available = budget < account.cash ? budget : account.cash;
    if (!(available > 0) || !(s.price > 0)) continue;
    const qty = Math.floor(available / s.price);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const value = round2(qty * s.price);
    const stop = s.noExit ? null : s.stopLoss ?? round2(s.price * (1 + STOP_LOSS));
    const target = s.noExit ? null : s.takeProfit ?? round2(s.price * (1 + TAKE_PROFIT));
    account.cash = round2(account.cash - value);
    account.positions.push({ symbol: s.symbol, qty, avgCost: s.price, stop, target });
    trades.push({
      id: nextTradeId(),
      date: day.date,
      personaId: day.personaId,
      symbol: s.symbol,
      action: 'BUY',
      qty,
      price: s.price,
      value,
      realizedPnl: 0,
      note: s.noExit ? 'open (buy-and-hold)' : 'open',
    });
  }

  return { account, trades };
}

/** Decide whether an existing position should be sold today. */
function shouldSell(pos: Position, s: SymbolSignal): string | null {
  // Zero-price gate: never fire stop/target when the price is unverifiable.
  if (!(s.price > 0)) return null;
  if (pos.stop != null && s.price <= pos.stop) return 'stop-loss hit';
  if (pos.target != null && s.price >= pos.target) return 'take-profit hit';
  if (s.action === 'SELL') return 'signal flipped to sell';
  return null;
}

/** Mark accounts to market using the day's prices (leaderboard). */
export function markToMarketDays(ledger: LedgerStore, prices: Record<string, number>): LedgerStore {
  const accts = {} as Record<PersonaId, PersonAccount>;
  for (const p of PERSONAS) {
    accts[p.id] = { ...ledger.accounts[p.id] };
  }
  return { ...ledger, accounts: accts };
}

// ─── Signal suppliers (per-engine decision functions) ──────────────

export interface MatrixRowLike {
  symbol: string;
  price: number;
  changePercent: number;
  score: number;
  buyCount: number;
  sellCount: number;
  name?: string;
}

/**
 * Value — buys only when the 12 Masters show a BUY-leaning consensus.
 */
export function valueDecision(r: MatrixRowLike): SymbolSignal {
  const VOTE_NEEDED = 2;
  const buy = r.buyCount >= VOTE_NEEDED;
  const strength = (r.buyCount / 12) * 100;
  const action: Action = buy ? 'BUY' : r.sellCount >= 4 ? 'SELL' : 'HOLD';
  const reason = buy
    ? `${r.buyCount}/${12} masters vote BUY — value consensus reached`
    : r.sellCount >= 4
      ? `${r.sellCount}/${12} masters vote SELL/AVOID — value broken`
      : `Only ${r.buyCount}/${12} BUY votes — below the ${VOTE_NEEDED} threshold`;
  return {
    symbol: r.symbol, price: r.price, changePercent: r.changePercent,
    action, strength, buyCount: r.buyCount, sellCount: r.sellCount,
    avgConfidence: strength, reason,
  };
}

/**
 * Wealth — a stricter value screen (needs a clear majority of BUY votes).
 */
export function wealthDecision(r: MatrixRowLike): SymbolSignal {
  const ratio = r.buyCount / 12;
  const action: Action = ratio >= 0.35 ? 'BUY' : r.sellCount >= 5 ? 'SELL' : 'HOLD';
  const strength = ratio * 100;
  const reason = action === 'BUY'
    ? `${r.buyCount}/${12} BUY votes (${(ratio * 100).toFixed(0)}%) — high-conviction value`
    : action === 'SELL'
      ? `${r.sellCount}/${12} SELL/AVOID — wealth-level weakness`
      : `${r.buyCount}/${12} BUY votes — below 35% bar`;
  return {
    symbol: r.symbol, price: r.price, changePercent: r.changePercent,
    action, strength, buyCount: r.buyCount, sellCount: r.sellCount,
    avgConfidence: strength, reason,
  };
}

/**
 * Rosalind (inverted Eleanor) — fades the wealth screen with Eleanor's own
 * bars: what Eleanor would buy (>=35% BUY votes) she SELLS; what Eleanor
 * would sell (>=5 SELL/AVOID) she BUYS; otherwise HOLD. Exit precedence in
 * runDayForPerson stops/targets/signals is unchanged — only the daily
 * matrix call is mirrored, so Rosalind exits positions exactly as a mirror
 * of Eleanor's entries would.
 */
export function invertedWealthDecision(r: MatrixRowLike): SymbolSignal {
  const ratio = r.buyCount / 12;
  const buy = r.sellCount >= 5;          // Eleanor's SELL bar becomes the BUY
  const sell = ratio >= 0.35;            // Eleanor's BUY bar becomes the SELL
  const action: Action = buy ? 'BUY' : sell ? 'SELL' : 'HOLD';
  const strength = buy ? Math.min(100, r.sellCount * 20) : sell ? Math.min(100, ratio * 100) : (1 - Math.max(ratio, r.sellCount / 12)) * 100;
  const reason = action === 'BUY'
    ? `${r.sellCount}/${12} SELL/AVOID — Eleanor would walk away; Rosalind steps in`
    : action === 'SELL'
      ? `${r.buyCount}/${12} BUY votes (${(ratio * 100).toFixed(0)}%) — Eleanor's darling; Rosalind fades it`
      : `${r.buyCount}/${12} BUY / ${r.sellCount}/${12} SELL — nothing worth fading`;
  return {
    symbol: r.symbol, price: r.price, changePercent: r.changePercent,
    action, strength, buyCount: r.buyCount, sellCount: r.sellCount,
    avgConfidence: strength, reason,
  };
}

/**
 * Contrarian — buys names the 12 Masters hate (high SELL/AVOID), sells when
 * they recover to a BUY-leaning consensus.
 */
export function contrarianDecision(r: MatrixRowLike): SymbolSignal {
  const hated = r.sellCount >= 4 && r.buyCount <= 2;
  const action: Action = hated ? 'BUY' : r.buyCount >= 3 ? 'SELL' : 'HOLD';
  const strength = Math.min(100, r.sellCount * 14);
  const reason = hated
    ? `${r.sellCount}/${12} SELL/AVOID — maximum pessimism, contrarian buy`
    : r.buyCount >= 3
      ? `${r.buyCount}/${12} BUY votes — the crowd has returned, contrarian sell`
      : `Sentiment flat (${r.sellCount} sell / ${r.buyCount} buy) — not yet hated enough`;
  return {
    symbol: r.symbol, price: r.price, changePercent: r.changePercent,
    action, strength, buyCount: r.buyCount, sellCount: r.sellCount,
    avgConfidence: strength, reason,
  };
}

/**
 * Momentum — buys strong Matrix rank (+ price above its 20-day SMA). The row
 * carries score and trend info; `trendUp` is derived by the caller (price vs SMA).
 */
export function momentumDecision(r: MatrixRowLike, trendUp: boolean): SymbolSignal {
  const inTop = r.score >= 25; // solid consensus-weighted score
  const action: Action = inTop && trendUp ? 'BUY' : !trendUp ? 'SELL' : 'HOLD';
  const strength = Math.min(100, r.score);
  const reason = action === 'BUY'
    ? `Score ${r.score.toFixed(1)} (≥25) and price above 20-SMA — leading momentum`
    : action === 'SELL'
      ? `Price below its 20-day SMA — momentum broken`
      : `Score ${r.score.toFixed(1)} below the 25 bar — no momentum edge`;
  return {
    symbol: r.symbol, price: r.price, changePercent: r.changePercent,
    action, strength, buyCount: r.buyCount, sellCount: r.sellCount,
    avgConfidence: strength, reason,
  };
}

/**
 * Tactical — the engine already returned BUY with sizing and exits.
 */
export function tacticalDecision(s: { symbol: string; price: number; action: Action; stopLoss: number | null; takeProfit: number | null; sizeFraction?: number }): SymbolSignal {
  const strength = s.action === 'BUY' ? 80 : s.action === 'SELL' ? 20 : 50;
  const reason = s.action === 'BUY'
    ? 'Tactical entry signal fired with a defined stop/target'
    : s.action === 'SELL'
      ? 'Tactical exit / trailing stop triggered'
      : 'No tactical entry or exit signal today';
  return {
    symbol: s.symbol, price: s.price, changePercent: 0,
    action: s.action, strength, stopLoss: s.stopLoss, takeProfit: s.takeProfit, sizeFraction: s.sizeFraction, reason,
  };
}

/**
 * Agent — buys on Buy/Overweight rating with strong conviction.
 */
export function agentDecision(r: {
  symbol: string; price: number; rating: 'Buy' | 'Overweight' | 'Hold' | 'Underweight' | 'Sell'; conviction: number;
}): SymbolSignal {
  const buy = r.rating === 'Buy' || r.rating === 'Overweight';
  const action: Action = buy ? 'BUY' : r.rating === 'Sell' || r.rating === 'Underweight' ? 'SELL' : 'HOLD';
  const reason = action === 'BUY'
    ? `Agent panel rated ${r.rating} (conviction ${r.conviction}) — initiate`
    : action === 'SELL'
      ? `Agent panel rated ${r.rating} (conviction ${r.conviction}) — reduce/exit`
      : `Agent panel rated ${r.rating} (conviction ${r.conviction}) — hold`;
  return {
    symbol: r.symbol, price: r.price, changePercent: 0,
    action, strength: r.conviction, reason,
  };
}

/** Build a default (empty) signal for a symbol so watch lists always have a price. */
export function holdSignal(symbol: string, price: number, changePercent = 0, reason = 'No signal evaluated'): SymbolSignal {
  return { symbol, price, changePercent, action: 'HOLD', strength: 0, reason };
}

// ─── Bar-derived strategy signals (shared by browser + edge fn) ──────
// Pure math over OHLCV bars so the five bar-based strategies have the same
// semantics in the browser fallback and the server-side simulation.

export interface Bar {
  open?: number;
  high?: number;
  low?: number;
  close: number;
  volume?: number;
}

export interface BarIndicators {
  sma20: number | null;
  sma50: number | null;
  sma100: number | null;
  sma200: number | null;
  rsi14: number | null;
  /** Population std dev of the last 20 closes. */
  std20: number | null;
  /** Annualized std dev of the last 20 daily simple returns (0-1). */
  vol20: number | null;
  /** Highest high of the 20 bars BEFORE the latest bar (breakout trigger). */
  donchianHigh20: number | null;
  /** Lowest low of the 10 bars BEFORE the latest bar (trailing exit). */
  donchianLow10: number | null;
  /** Wilder-style 14-bar average true range. */
  atr14: number | null;
  /** Latest volume / average of the prior 20 bars' volumes. */
  volRatio: number | null;
  barCount: number;
}

function smaOf(values: number[], n: number): number | null {
  if (values.length < n) return null;
  let sum = 0;
  for (let i = values.length - n; i < values.length; i++) sum += values[i];
  return sum / n;
}

function stdOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Compute the indicator set once per symbol/day and share it across strategies. */
export function computeBarIndicators(bars: Bar[]): BarIndicators {
  const closes = bars.map(b => b.close).filter(c => typeof c === 'number' && Number.isFinite(c));
  const n = closes.length;
  if (n === 0) {
    return { sma20: null, sma50: null, sma100: null, sma200: null, rsi14: null, std20: null, vol20: null, donchianHigh20: null, donchianLow10: null, atr14: null, volRatio: null, barCount: 0 };
  }

  let rsi14: number | null = null;
  if (n >= 15) {
    let gains = 0, losses = 0;
    for (let i = n - 14; i < n; i++) {
      const d = closes[i] - closes[i - 1];
      if (d >= 0) gains += d;
      else losses -= d;
    }
    const avgGain = gains / 14, avgLoss = losses / 14;
    rsi14 = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  const last20 = closes.slice(-20);
  const std20 = n >= 20 ? stdOf(last20) : null;
  let vol20: number | null = null;
  if (n >= 21) {
    const rets: number[] = [];
    for (let i = n - 20; i < n; i++) {
      if (closes[i - 1] > 0) rets.push(closes[i] / closes[i - 1] - 1);
    }
    const sd = stdOf(rets);
    vol20 = sd != null ? sd * Math.sqrt(252) : null;
  }

  const prior20 = bars.slice(Math.max(0, n - 21), n - 1);
  const donchianHigh20 = prior20.length >= 20
    ? Math.max(...prior20.map(b => typeof b.high === 'number' && b.high > 0 ? b.high : b.close))
    : null;
  const prior10 = bars.slice(Math.max(0, n - 11), n - 1);
  const donchianLow10 = prior10.length >= 10
    ? Math.min(...prior10.map(b => typeof b.low === 'number' && b.low > 0 ? b.low : b.close))
    : null;

  let atr14: number | null = null;
  if (n >= 15) {
    let sum = 0;
    for (let i = n - 14; i < n; i++) {
      const b = bars[i];
      const high = typeof b.high === 'number' && b.high > 0 ? b.high : b.close;
      const low = typeof b.low === 'number' && b.low > 0 ? b.low : b.close;
      const tr = Math.max(high - low, Math.abs(high - closes[i - 1]), Math.abs(low - closes[i - 1]));
      sum += tr;
    }
    atr14 = sum / 14;
  }

  let volRatio: number | null = null;
  if (n >= 21) {
    const priorVols = bars.slice(n - 21, n - 1).map(b => b.volume ?? 0);
    const avgVol = priorVols.reduce((s, v) => s + v, 0) / priorVols.length;
    const lastVol = bars[n - 1].volume ?? 0;
    if (avgVol > 0 && lastVol > 0) volRatio = lastVol / avgVol;
  }

  return {
    sma20: smaOf(closes, 20),
    sma50: smaOf(closes, 50),
    sma100: smaOf(closes, 100),
    sma200: smaOf(closes, 200),
    rsi14, std20, vol20, donchianHigh20, donchianLow10, atr14, volRatio,
    barCount: n,
  };
}

/** Clara — 50/200 SMA golden-cross trend following. */
export function trendDecision(symbol: string, price: number, ind: BarIndicators): SymbolSignal {
  if (ind.sma50 == null || ind.sma200 == null || ind.sma200 <= 0) {
    return holdSignal(symbol, price, 0, 'Needs 200 daily bars for 50/200 SMA trend');
  }
  const gap = (ind.sma50 / ind.sma200 - 1) * 100;
  const bull = ind.sma50 > ind.sma200 && price > ind.sma50;
  const bear = ind.sma50 < ind.sma200 && price < ind.sma50;
  const action: Action = bull ? 'BUY' : bear ? 'SELL' : 'HOLD';
  const strength = clamp(Math.abs(gap) * 10 + 10, 10, 100);
  const reason = bull
    ? `SMA50 above SMA200 (+${gap.toFixed(1)}%) and price above SMA50 — golden-cross trend`
    : bear
      ? `SMA50 below SMA200 (${gap.toFixed(1)}%) and price below SMA50 — trend broken`
      : `SMA50 ${gap >= 0 ? 'above' : 'below'} SMA200 (${gap.toFixed(1)}%) — no clean trend entry`;
  return { symbol, price, changePercent: 0, action, strength, reason };
}

/** Oscar — RSI(14) + 20-day z-score mean reversion (buys weakness, sells strength). */
export function meanReversionDecision(symbol: string, price: number, ind: BarIndicators): SymbolSignal {
  if (ind.rsi14 == null || ind.sma20 == null || !ind.std20 || ind.std20 <= 0) {
    return holdSignal(symbol, price, 0, 'Needs 20+ daily bars for RSI/z-score');
  }
  const z = (price - ind.sma20) / ind.std20;
  const buy = ind.rsi14 <= 32 && z <= -1.2;
  const sell = ind.rsi14 >= 62 || z >= 0.5;
  const action: Action = buy ? 'BUY' : sell ? 'SELL' : 'HOLD';
  const strength = buy
    ? clamp((32 - ind.rsi14) * 2 + (-z) * 10, 10, 100)
    : sell
      ? clamp((ind.rsi14 - 62) * 2 + z * 10, 10, 100)
      : 50;
  const reason = buy
    ? `RSI ${ind.rsi14.toFixed(0)} ≤32 and ${z.toFixed(1)}σ below SMA20 — oversold bounce entry`
    : sell
      ? `RSI ${ind.rsi14.toFixed(0)} ≥62 or back at SMA20 (${z.toFixed(1)}σ) — mean reverted, exit`
      : `RSI ${ind.rsi14.toFixed(0)}, ${z.toFixed(1)}σ vs SMA20 — no extreme to fade`;
  return { symbol, price, changePercent: 0, action, strength, reason };
}

/** Vera — Donchian 20-day high breakout with volume check, 2×ATR stop, 10-day low exit. */
export function breakoutDecision(symbol: string, price: number, ind: BarIndicators): SymbolSignal {
  if (ind.donchianHigh20 == null || ind.donchianLow10 == null) {
    return holdSignal(symbol, price, 0, 'Needs 21+ daily bars for Donchian channel');
  }
  const volOk = ind.volRatio == null || ind.volRatio >= 1.1;
  const buy = price > ind.donchianHigh20 && volOk;
  const sell = price < ind.donchianLow10;
  const action: Action = buy ? 'BUY' : sell ? 'SELL' : 'HOLD';
  const stopLoss = ind.atr14 != null ? round2(Math.max(price * 0.8, price - 2 * ind.atr14)) : null;
  const strength = buy ? 80 : sell ? 20 : 50;
  const reason = buy
    ? `Broke 20-day high $${ind.donchianHigh20.toFixed(2)}${ind.volRatio != null ? ` on ${ind.volRatio.toFixed(1)}× volume` : ''} — breakout entry`
    : sell
      ? `Fell below 10-day low $${ind.donchianLow10.toFixed(2)} — trailing channel exit`
      : `Inside 20-day channel (high $${ind.donchianHigh20.toFixed(2)}, low $${ind.donchianLow10.toFixed(2)})`;
  return { symbol, price, changePercent: 0, action, strength, stopLoss, takeProfit: null, reason };
}

/** Hugo — defensive low-volatility screen (annualized 20d vol ≤22%, above SMA100). */
export function lowVolDecision(symbol: string, price: number, ind: BarIndicators): SymbolSignal {
  if (ind.vol20 == null || ind.sma100 == null) {
    return holdSignal(symbol, price, 0, 'Needs 100+ daily bars for low-vol screen');
  }
  const buy = ind.vol20 <= 0.22 && price >= ind.sma100;
  const sell = ind.vol20 >= 0.32 || price < ind.sma100;
  const action: Action = buy ? 'BUY' : sell ? 'SELL' : 'HOLD';
  const strength = clamp((0.35 - ind.vol20) * 250, 10, 100);
  const reason = buy
    ? `Annualized vol ${(ind.vol20 * 100).toFixed(0)}% ≤22% and above SMA100 — calm uptrend`
    : sell
      ? `Vol ${(ind.vol20 * 100).toFixed(0)}% ≥32% or below SMA100 — defensive exit`
      : `Vol ${(ind.vol20 * 100).toFixed(0)}%, price ${price >= ind.sma100 ? 'above' : 'below'} SMA100 — neutral`;
  return { symbol, price, changePercent: 0, action, strength, reason };
}

/** Index Basket — stateless equal-weight buy-and-hold control.
 *  Emit this for the chosen basket symbols every day; runDayForPerson skips
 *  symbols already held, so day 1 enters and later days are no-ops. */
export function basketDecision(symbol: string, price: number): SymbolSignal {
  return {
    symbol, price, changePercent: 0, action: 'BUY', strength: 100,
    sizeFraction: POSITION_FRACTION, noExit: true,
    reason: 'Equal-weight index basket — buy & hold (no stops)',
  };
}

/** Deterministic, unbiased 10-name basket from a sorted universe (every Nth name). */
export function basketSymbols(symbols: string[], count = 10): string[] {
  const sorted = [...new Set(symbols.map(s => s.toUpperCase()))].sort();
  if (sorted.length <= count) return sorted;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.floor(((i + 0.5) * sorted.length) / count);
    if (!out.includes(sorted[idx])) out.push(sorted[idx]);
  }
  return out;
}

/** Convert a persona's daily signal set into a persistent decision log entry.
 *  Every evaluated symbol (incl. HOLD) is recorded with its action, price,
 *  strength and reason. */
export function buildDecisionLog(day: PersonaDaySignals): DailyDecisionLog {
  const bySymbol = new Map<string, SymbolSignal>();
  for (const s of day.watch) {
    const prev = bySymbol.get(s.symbol.toUpperCase());
    // Prefer the richer signal (a BUY/SELL over a bare HOLD placeholder).
    if (!prev || (s.action !== 'HOLD' && prev.action === 'HOLD')) bySymbol.set(s.symbol.toUpperCase(), s);
  }
  for (const s of day.buySignals) bySymbol.set(s.symbol.toUpperCase(), s);

  const decisions: PersonaDecision[] = [];
  for (const s of bySymbol.values()) {
    decisions.push({
      symbol: s.symbol,
      action: s.action,
      price: s.price,
      changePercent: s.changePercent ?? 0,
      strength: s.strength,
      buyCount: s.buyCount,
      sellCount: s.sellCount,
      avgConfidence: s.avgConfidence,
      stopLoss: s.stopLoss ?? null,
      takeProfit: s.takeProfit ?? null,
      reason: s.reason ?? (s.action === 'HOLD' ? 'Held' : `${s.action}`),
    });
  }
  decisions.sort((a, b) => b.strength - a.strength);
  return { date: day.date, personaId: day.personaId, decisions };
}

/** Replay a chronological fill list into per-persona accounts.
 *  Shared by the browser and the Deno port of simulate-ledger so open stops /
 *  targets and cash always agree with the canonical fill list. */
export function replayAccounts(trades: Trade[], initialCash = STARTING_CASH): Record<PersonaId, PersonAccount> {
  const accounts = {} as Record<PersonaId, PersonAccount>;
  for (const p of PERSONAS) {
    accounts[p.id] = { personaId: p.id, cash: initialCash, positions: [], lastRunDate: null };
  }

  const sorted = [...trades].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const t of sorted) {
    const acct = accounts[t.personaId];
    if (!acct) continue;
    acct.lastRunDate = t.date;
    const pos = acct.positions.find(x => x.symbol.toUpperCase() === t.symbol.toUpperCase());
    if (t.action === 'BUY') {
      if (pos) continue; // no doubling up — mirrors runDayForPerson
      acct.cash = round2(acct.cash - t.value);
      const noExit = String(t.note ?? '').includes('buy-and-hold');
      acct.positions.push({
        symbol: t.symbol, qty: t.qty, avgCost: t.price,
        stop: noExit ? null : round2(t.price * (1 + STOP_LOSS)),
        target: noExit ? null : round2(t.price * (1 + TAKE_PROFIT)),
      });
    } else {
      acct.cash = round2(acct.cash + t.value);
      if (pos) acct.positions = acct.positions.filter(x => x !== pos);
    }
  }
  return accounts;
}

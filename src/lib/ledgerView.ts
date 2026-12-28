// ledgerView.ts — pure, testable projections + filters for the trade ledger
// tables (Decisions + All Transactions). Kept free of UI so the filter/sort
// semantics can be unit-tested for result verification.

import {
  PERSONAS,
  STARTING_CASH,
  LedgerStore,
  PersonaId,
  PersonaDecision,
  DailyDecisionLog,
  Trade,
  positionValue,
} from './tradeSimulator';

/** Filter/sort state shared by both ledger tables. */
export interface ViewFilters {
  persona: 'all' | PersonaId;
  action: 'all' | 'BUY' | 'SELL' | 'HOLD';
  symbol: string;
  search: string;
  date: 'all' | string;
  sort: string;
}

export const DEFAULT_VIEW_FILTERS: ViewFilters = {
  persona: 'all',
  action: 'all',
  symbol: '',
  search: '',
  date: 'all',
  sort: 'date-desc',
};

/** A single decision row with its owning day + persona attached. */
export interface FlatDecision extends PersonaDecision {
  date: string;
  personaId: PersonaId;
}

export function flatDecisions(logs: DailyDecisionLog[]): FlatDecision[] {
  return logs.flatMap(l =>
    l.decisions.map(d => ({ ...d, date: l.date, personaId: l.personaId }))
  );
}

/** Distinct dates present in the rows, newest first. */
export function distinctDates(rows: Array<{ date: string }>): string[] {
  return [...new Set(rows.map(r => r.date))].sort((a, b) => b.localeCompare(a));
}

function matchesSymbol(symbol: string, needle: string): boolean {
  const s = needle.trim().toUpperCase();
  return s === '' || symbol.toUpperCase().includes(s);
}

function matchesText(text: string, needle: string): boolean {
  const s = needle.trim().toLowerCase();
  return s === '' || (text ?? '').toLowerCase().includes(s);
}

/** Apply the shared filters to an accumulated trade history. */
export function filterTrades(trades: Trade[], f: ViewFilters): Trade[] {
  return trades.filter(t => {
    if (f.persona !== 'all' && t.personaId !== f.persona) return false;
    if (f.action !== 'all' && t.action !== f.action) return false;
    if (!matchesSymbol(t.symbol, f.symbol)) return false;
    if (f.date !== 'all' && t.date !== f.date) return false;
    if (!matchesText(t.note, f.search)) return false;
    return true;
  });
}

/** Apply the shared filters to the accumulated decision log. */
export function filterDecisions(rows: FlatDecision[], f: ViewFilters): FlatDecision[] {
  return rows.filter(r => {
    if (f.persona !== 'all' && r.personaId !== f.persona) return false;
    if (f.action !== 'all' && r.action !== f.action) return false;
    if (!matchesSymbol(r.symbol, f.symbol)) return false;
    if (f.date !== 'all' && r.date !== f.date) return false;
    if (!matchesText(r.reason, f.search)) return false;
    return true;
  });
}

export function sortTrades(trades: Trade[], sort: string): Trade[] {
  const copy = [...trades];
  switch (sort) {
    case 'date-asc':
      copy.sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
      break;
    case 'symbol':
      copy.sort((a, b) => a.symbol.localeCompare(b.symbol) || b.date.localeCompare(a.date));
      break;
    case 'value':
      copy.sort((a, b) => b.value - a.value);
      break;
    case 'pnl':
      copy.sort((a, b) => b.realizedPnl - a.realizedPnl);
      break;
    default:
      copy.sort((a, b) => b.date.localeCompare(a.date) || a.symbol.localeCompare(b.symbol));
  }
  return copy;
}

export function sortDecisions(rows: FlatDecision[], sort: string): FlatDecision[] {
  const copy = [...rows];
  switch (sort) {
    case 'date-asc':
      copy.sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
      break;
    case 'symbol':
      copy.sort((a, b) => a.symbol.localeCompare(b.symbol) || b.date.localeCompare(a.date));
      break;
    case 'strength':
      copy.sort((a, b) => b.strength - a.strength || b.date.localeCompare(a.date));
      break;
    case 'action':
      copy.sort((a, b) => a.action.localeCompare(b.action) || b.date.localeCompare(a.date));
      break;
    default:
      copy.sort((a, b) => b.date.localeCompare(a.date) || a.symbol.localeCompare(b.symbol));
  }
  return copy;
}

// ─── Round trips: pair each BUY with its subsequent SELL ─────────────

export interface TradeRoundTrip {
  id: string;
  personaId: PersonaId;
  symbol: string;
  qty: number;
  entryDate: string | null;
  entryPrice: number | null;
  exitDate: string | null;
  exitPrice: number | null;
  realizedPnl: number;
  /** Realized return on cost basis (null when entry price is unknown or still open). */
  returnPct: number | null;
  holdingDays: number | null;
  exitReason: string | null;
  status: 'CLOSED' | 'OPEN';
}

function exitReasonFromNote(note: string): string {
  const m = /^exit \(([^)]*)\)/.exec(note ?? '');
  return m ? m[1] : (note || 'exit');
}

/** FIFO pairing of fills into readable entry→exit round trips.
 *  Still-open entries become `status: 'OPEN'` rows. Unmatched legacy sells
 *  (no recorded buy) are kept with a null entry so no fill disappears. */
export function roundTrips(trades: Trade[]): TradeRoundTrip[] {
  const sorted = [...trades].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const openByKey = new Map<string, Array<{ trade: Trade; remaining: number }>>();
  const out: TradeRoundTrip[] = [];

  for (const t of sorted) {
    const key = `${t.personaId}|${t.symbol.toUpperCase()}`;
    const queue = openByKey.get(key) ?? [];
    if (t.action === 'BUY') {
      queue.push({ trade: t, remaining: t.qty });
      openByKey.set(key, queue);
      continue;
    }
    let qtyLeft = t.qty;
    while (qtyLeft > 0 && queue.length > 0) {
      const entry = queue[0];
      const qty = Math.min(entry.remaining, qtyLeft);
      const cost = qty * entry.trade.price;
      const pnl = (qty / t.qty) * t.realizedPnl;
      out.push({
        id: `${entry.trade.id}->${t.id}`,
        personaId: t.personaId,
        symbol: t.symbol,
        qty,
        entryDate: entry.trade.date,
        entryPrice: entry.trade.price,
        exitDate: t.date,
        exitPrice: t.price,
        realizedPnl: Math.round(pnl * 100) / 100,
        returnPct: cost > 0 ? Math.round((pnl / cost) * 10_000) / 100 : null,
        holdingDays: Math.round((Date.parse(t.date) - Date.parse(entry.trade.date)) / 86_400_000),
        exitReason: exitReasonFromNote(t.note),
        status: 'CLOSED',
      });
      entry.remaining -= qty;
      qtyLeft -= qty;
      if (entry.remaining <= 0) queue.shift();
    }
    if (qtyLeft > 0) {
      // Legacy/imported sell with no matching recorded buy.
      out.push({
        id: `orphan->${t.id}`,
        personaId: t.personaId,
        symbol: t.symbol,
        qty: qtyLeft,
        entryDate: null,
        entryPrice: null,
        exitDate: t.date,
        exitPrice: t.price,
        realizedPnl: Math.round(((qtyLeft / t.qty) * t.realizedPnl) * 100) / 100,
        returnPct: null,
        holdingDays: null,
        exitReason: exitReasonFromNote(t.note),
        status: 'CLOSED',
      });
    }
    openByKey.set(key, queue);
  }

  for (const queue of openByKey.values()) {
    for (const { trade, remaining } of queue) {
      if (remaining <= 0) continue;
      out.push({
        id: `open->${trade.id}`,
        personaId: trade.personaId,
        symbol: trade.symbol,
        qty: remaining,
        entryDate: trade.date,
        entryPrice: trade.price,
        exitDate: null,
        exitPrice: null,
        realizedPnl: 0,
        returnPct: null,
        holdingDays: null,
        exitReason: null,
        status: 'OPEN',
      });
    }
  }
  return out;
}

export function filterRoundTrips(rows: TradeRoundTrip[], f: ViewFilters): TradeRoundTrip[] {
  return rows.filter(r => {
    if (f.persona !== 'all' && r.personaId !== f.persona) return false;
    if (f.action !== 'all' && r.status !== f.action) return false;
    if (!matchesSymbol(r.symbol, f.symbol)) return false;
    if (f.date !== 'all' && r.entryDate !== f.date && r.exitDate !== f.date) return false;
    if (!matchesText(`${r.exitReason ?? ''} ${r.symbol}`, f.search)) return false;
    return true;
  });
}

export function sortRoundTrips(rows: TradeRoundTrip[], sort: string): TradeRoundTrip[] {
  const copy = [...rows];
  switch (sort) {
    case 'entry-asc':
      copy.sort((a, b) => (a.entryDate ?? '').localeCompare(b.entryDate ?? '') || a.symbol.localeCompare(b.symbol));
      break;
    case 'pnl':
      copy.sort((a, b) => b.realizedPnl - a.realizedPnl);
      break;
    case 'return':
      copy.sort((a, b) => (b.returnPct ?? -Infinity) - (a.returnPct ?? -Infinity));
      break;
    case 'holding':
      copy.sort((a, b) => (b.holdingDays ?? -1) - (a.holdingDays ?? -1));
      break;
    case 'symbol':
      copy.sort((a, b) => a.symbol.localeCompare(b.symbol) || (b.exitDate ?? b.entryDate ?? '').localeCompare(a.exitDate ?? a.entryDate ?? ''));
      break;
    default:
      copy.sort((a, b) => (b.exitDate ?? b.entryDate ?? '').localeCompare(a.exitDate ?? a.entryDate ?? '') || a.symbol.localeCompare(b.symbol));
  }
  return copy;
}

// ─── Strategy comparison scorecard ───────────────────────────────────

export interface StrategyStats {
  personaId: PersonaId;
  equity: number;
  totalReturnPct: number;
  realizedPnl: number;
  fills: number;
  closedTrades: number;
  winRate: number | null;
  avgTradeReturnPct: number | null;
  maxDrawdownPct: number;
  /** Share of recorded days with at least one open position (0-100). */
  daysInvestedPct: number;
}

/** Per-strategy comparison metrics derived from history + fills + live marks.
 *  New personas with no history entries start at STARTING_CASH when they first
 *  appear, so old days never show fake equity for them. */
export function strategyScorecard(
  ledger: Pick<LedgerStore, 'accounts' | 'history' | 'trades' | 'initialCash'>,
  markPrices: Record<string, number>,
): StrategyStats[] {
  const history = [...(ledger.history ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const trades = [...(ledger.trades ?? [])].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const trips = roundTrips(trades);
  const startCash = ledger.initialCash ?? STARTING_CASH;

  return PERSONAS.map(p => {
    const acct = ledger.accounts?.[p.id];
    const equity = acct ? acct.cash + positionValue(acct, markPrices) : startCash;
    const series: number[] = [];
    for (const h of history) {
      const eq = h.equity?.[p.id];
      if (typeof eq === 'number') series.push(eq);
    }
    if (series.length === 0 || Math.abs(series[series.length - 1] - equity) > 0.01) series.push(equity);

    let peak = startCash;
    let maxDrawdownPct = 0;
    for (const eq of [startCash, ...series]) {
      if (eq > peak) peak = eq;
      if (peak > 0) maxDrawdownPct = Math.min(maxDrawdownPct, ((eq - peak) / peak) * 100);
    }

    const personaFills = trades.filter(t => t.personaId === p.id);
    let investedDays = 0;
    for (const h of history) {
      const open = new Set<string>();
      for (const t of personaFills) {
        if (t.date > h.date) break;
        const sym = t.symbol.toUpperCase();
        if (t.action === 'BUY') open.add(sym);
        else open.delete(sym);
      }
      if (open.size > 0) investedDays++;
    }
    const fills = personaFills.length;
    const personaTrips = trips.filter(r => r.personaId === p.id && r.status === 'CLOSED' && r.entryPrice != null);
    const wins = personaTrips.filter(r => r.realizedPnl > 0).length;
    const returns = personaTrips.map(r => r.returnPct).filter((v): v is number => v != null);
    const realizedPnl = personaTrips.reduce((s, r) => s + r.realizedPnl, 0);

    return {
      personaId: p.id,
      equity: Math.round(equity * 100) / 100,
      totalReturnPct: Math.round(((equity - startCash) / startCash) * 10_000) / 100,
      realizedPnl: Math.round(realizedPnl * 100) / 100,
      fills,
      closedTrades: personaTrips.length,
      winRate: personaTrips.length > 0 ? Math.round((wins / personaTrips.length) * 1000) / 10 : null,
      avgTradeReturnPct: returns.length > 0
        ? Math.round((returns.reduce((s, v) => s + v, 0) / returns.length) * 100) / 100
        : null,
      maxDrawdownPct: Math.round(maxDrawdownPct * 100) / 100,
      daysInvestedPct: history.length > 0 ? Math.round((investedDays / history.length) * 100) : 0,
    };
  }).sort((a, b) => b.totalReturnPct - a.totalReturnPct);
}
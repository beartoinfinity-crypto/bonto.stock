import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Header } from '@/components/Header';
import { useTradeLedger } from '@/hooks/useTradeLedger';
import {
  PERSONAS, STARTING_CASH, positionValue,
  PersonaId, Trade, Position,
} from '@/lib/tradeSimulator';
import { fetchStockQuote } from '@/lib/stockApi';
import { pullFreshCloudPrices } from '@/lib/supabaseDb';
import {
  DEFAULT_VIEW_FILTERS,
  ViewFilters,
  distinctDates,
  filterDecisions,
  filterRoundTrips,
  filterTrades,
  flatDecisions,
  roundTrips,
  sortDecisions,
  sortRoundTrips,
  sortTrades,
  strategyScorecard,
  TradeRoundTrip,
} from '@/lib/ledgerView';
import {
  RotateCcw, RefreshCw, Users, History, Briefcase, ListChecks, CloudDownload, LineChart, Radio, CheckCircle2, Clock, Trophy,
} from 'lucide-react';
import { toast } from 'sonner';

const LEADER_ICON: Record<PersonaId, string> = {
  value: '🦁', wealth: '💎', inverted: '🪞', contrarian: '🐻', momentum: '⚡', tactical: '🎯', agent: '🤖',
  trend: '📈', meanrev: '🔁', breakout: '🚀', lowvol: '🛡️', basket: '🧺',
};

function nl(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function pct(v: number): string {
  const s = v >= 0 ? '+' : '';
  return `${s}${v.toFixed(2)}%`;
}

function retPct(v: number | null): string {
  return v == null ? '—' : pct(v);
}

function color(n: number): string {
  return n > 0 ? 'text-emerald-500' : n < 0 ? 'text-red-500' : 'text-muted-foreground';
}

function actionColor(a: string): string {
  return a === 'BUY' ? 'text-emerald-500' : a === 'SELL' ? 'text-red-500' : 'text-muted-foreground';
}

function exitBadge(reason: string | null): React.ReactNode {
  if (!reason) return <Badge variant="outline" className="text-blue-400 border-blue-400/40 text-[10px]">Open</Badge>;
  const label = reason === 'stop-loss hit' ? 'Stop loss'
    : reason === 'take-profit hit' ? 'Take profit'
      : reason === 'signal flipped to sell' ? 'Signal flip'
        : reason;
  const cls = reason === 'stop-loss hit' ? 'text-red-500 border-red-500/40'
    : reason === 'take-profit hit' ? 'text-emerald-500 border-emerald-500/40'
      : 'text-muted-foreground';
  return <Badge variant="outline" className={`${cls} text-[10px] font-normal whitespace-nowrap`}>{label}</Badge>;
}

function fillNote(note: string): string {
  if (note === 'open') return 'Open';
  if (note === 'open (buy-and-hold)') return 'Buy & hold entry';
  return note.replace(/^exit \(([^)]*)\)$/, 'Exit: $1');
}

interface ViewFilterOption { value: string; label: string }

const DECISION_ACTIONS: ViewFilterOption[] = [
  { value: 'all', label: 'All actions' },
  { value: 'BUY', label: 'BUY' },
  { value: 'SELL', label: 'SELL' },
  { value: 'HOLD', label: 'HOLD' },
];

const TRADE_ACTIONS: ViewFilterOption[] = [
  { value: 'all', label: 'All actions' },
  { value: 'BUY', label: 'BUY' },
  { value: 'SELL', label: 'SELL' },
];

const ROUNDTRIP_ACTIONS: ViewFilterOption[] = [
  { value: 'all', label: 'All trades' },
  { value: 'CLOSED', label: 'Closed' },
  { value: 'OPEN', label: 'Open' },
];

const DECISION_SORTS: ViewFilterOption[] = [
  { value: 'date-desc', label: 'Newest day' },
  { value: 'date-asc', label: 'Oldest day' },
  { value: 'symbol', label: 'Symbol' },
  { value: 'strength', label: 'Strength' },
  { value: 'action', label: 'Action' },
];

const TRADE_SORTS: ViewFilterOption[] = [
  { value: 'date-desc', label: 'Newest day' },
  { value: 'date-asc', label: 'Oldest day' },
  { value: 'symbol', label: 'Symbol' },
  { value: 'value', label: 'Notional' },
  { value: 'pnl', label: 'Realized P/L' },
];

const ROUNDTRIP_SORTS: ViewFilterOption[] = [
  { value: 'date-desc', label: 'Newest exit' },
  { value: 'entry-asc', label: 'Oldest entry' },
  { value: 'symbol', label: 'Symbol' },
  { value: 'pnl', label: 'Realized P/L' },
  { value: 'return', label: 'Return %' },
  { value: 'holding', label: 'Holding days' },
];

const PERSON_OPTIONS: ViewFilterOption[] = [
  { value: 'all', label: 'All traders' },
  ...PERSONAS.map(p => ({ value: p.id, label: `${LEADER_ICON[p.id]} ${p.name}` })),
];

function FilterBar({ f, onChange, actions, sorts, dates, searchPlaceholder }: {
  f: ViewFilters;
  onChange: (patch: Partial<ViewFilters>) => void;
  actions: ViewFilterOption[];
  sorts: ViewFilterOption[];
  dates: string[];
  searchPlaceholder: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={f.persona} onValueChange={v => onChange({ persona: v as ViewFilters['persona'] })}>
        <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
        <SelectContent>
          {PERSON_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select value={f.action} onValueChange={v => onChange({ action: v as ViewFilters['action'] })}>
        <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
        <SelectContent>
          {actions.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select value={f.date} onValueChange={v => onChange({ date: v })}>
        <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All dates</SelectItem>
          {dates.map(d => <SelectItem key={d} value={d}>{d}</SelectItem>)}
        </SelectContent>
      </Select>
      <Select value={f.sort} onValueChange={v => onChange({ sort: v })}>
        <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
        <SelectContent>
          {sorts.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
      <Input
        className="w-28"
        value={f.symbol}
        onChange={e => onChange({ symbol: e.target.value })}
        placeholder="Symbol"
      />
      <Input
        className="w-56"
        value={f.search}
        onChange={e => onChange({ search: e.target.value })}
        placeholder={searchPlaceholder}
      />
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onChange({ persona: 'all', action: 'all', date: 'all', symbol: '', search: '' })}
      >
        Clear
      </Button>
    </div>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className={`font-mono font-semibold ${className ?? ''}`}>{value}</span>
    </span>
  );
}

function Pager({ page, total, pageSize, onPage }: {
  page: number;
  total: number;
  pageSize: number;
  onPage: (p: number) => void;
}) {
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
      <span>Showing {from}–{to} of {total.toLocaleString()}</span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</Button>
        <span>Page {page}/{pages}</span>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

function RoundTripTable({ rows }: { rows: TradeRoundTrip[] }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground py-4">No trades match the filters.</p>;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Entry</TableHead>
            <TableHead>Exit</TableHead>
            <TableHead>Trader</TableHead>
            <TableHead>Symbol</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="text-right">Entry $</TableHead>
            <TableHead className="text-right">Exit $</TableHead>
            <TableHead className="text-right">Days</TableHead>
            <TableHead className="text-right">Realized P/L</TableHead>
            <TableHead className="text-right">Return</TableHead>
            <TableHead>Exit reason</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(r => (
            <TableRow key={r.id}>
              <TableCell className="font-mono text-xs whitespace-nowrap">{r.entryDate ?? '—'}</TableCell>
              <TableCell className="font-mono text-xs whitespace-nowrap">{r.exitDate ?? 'Open'}</TableCell>
              <TableCell className="text-xs whitespace-nowrap">{LEADER_ICON[r.personaId]} {PERSONAS.find(x => x.id === r.personaId)?.name ?? r.personaId}</TableCell>
              <TableCell className="font-mono font-medium">{r.symbol}</TableCell>
              <TableCell className="text-right font-mono">{r.qty}</TableCell>
              <TableCell className="text-right font-mono text-xs">{r.entryPrice != null ? nl(r.entryPrice) : '—'}</TableCell>
              <TableCell className="text-right font-mono text-xs">{r.exitPrice != null ? nl(r.exitPrice) : '—'}</TableCell>
              <TableCell className="text-right font-mono text-xs">{r.holdingDays ?? '—'}</TableCell>
              <TableCell className={`text-right font-mono text-xs ${r.status === 'OPEN' ? 'text-muted-foreground' : color(r.realizedPnl)}`}>
                {r.status === 'OPEN' ? '—' : nl(r.realizedPnl)}
              </TableCell>
              <TableCell className={`text-right font-mono text-xs ${r.returnPct == null ? 'text-muted-foreground' : color(r.returnPct)}`}>
                {retPct(r.returnPct)}
              </TableCell>
              <TableCell>{exitBadge(r.exitReason)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export default function TradeLedger() {
  const { ledger, syncFromCloud, rerunOnServer, running } = useTradeLedger();
  const [active, setActive] = useState<PersonaId>('value');

  // Run-status probe: distinguishes the three viewer states at a glance —
  //   caught up (no fills this session) / caught up (N fills) / behind.
  const [runStatus, setRunStatus] = useState<{
    latestSession: string | null;
    lastRunDate: string | null;
    caughtUp: boolean;
    latestSessionFillCount: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/ledger/status')
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (!cancelled && j?.ok) setRunStatus(j); })
      .catch(() => { /* offline — badge simply doesn't render */ });
    return () => { cancelled = true; };
  }, [ledger?.lastRunDate, running]);

  // Live re-marking: fetch fresh quotes for every open-position symbol so the
  // scorecard/positions show current prices, not the last simulated day's snapshot.
  const openSymbols = useMemo(() => {
    const s = new Set<string>();
    for (const acct of Object.values(ledger?.accounts ?? {})) {
      for (const pos of acct.positions) s.add(pos.symbol.toUpperCase());
    }
    return [...s];
  }, [ledger]);

  const [livePrices, setLivePrices] = useState<Record<string, number> | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);

  useEffect(() => {
    const key = openSymbols.join(',');
    if (!key) return;
    let cancelled = false;
    const marks = async () => {
      setLiveLoading(true);
      try {
        const out: Record<string, number> = {};
        await Promise.all(openSymbols.map(async sym => {
          try {
            const q = await fetchStockQuote(sym);
            // Only REAL provider data counts as a live mark — the fallback mock
            // (curated popularStocks prices, isRealData:false) is a snapshot
            // from months ago and must never re-mark a position.
            if (q?.data?.price && q.data.price > 0 && q.isRealData) out[sym] = q.data.price;
          } catch { /* keep snapshot */ }
        }));
        const missing = openSymbols.filter(s => !out[s]);
        if (missing.length) {
          try {
            const board = await pullFreshCloudPrices();
            for (const s of missing) {
              const p = board.get(s);
              if (p && p > 0) out[s] = p;
            }
          } catch { /* keep snapshot */ }
        }
        if (!cancelled && Object.keys(out).length) setLivePrices(prev => ({ ...(prev ?? {}), ...out }));
      } finally {
        if (!cancelled) setLiveLoading(false);
      }
    };
    marks();
    const interval = setInterval(() => {
      if (!document.hidden && !cancelled) marks();
    }, 60000);
    const onVisible = () => { if (!document.hidden && !cancelled) marks(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [openSymbols]);

  /** Mark price: live when available, else the snapshot price, else cost. */
  const markPrice = (snapshotPrices: Record<string, number>, symbol: string, avgCost: number): number =>
    livePrices?.[symbol.toUpperCase()] ?? snapshotPrices[symbol.toUpperCase()] ?? avgCost;

  const handleRerun = async () => {
    const r = await rerunOnServer();
    if (r.ok) toast.success(`Session ${r.date} re-simulated on the server`);
    else toast.error(`Re-run failed — ${r.error ?? 'server unreachable'}`);
  };

  const handleSyncFromCloud = async () => {
    const ok = await syncFromCloud();
    toast[ok ? 'success' : 'error'](
      ok ? 'Ledger synced from Supabase' : 'Cloud sync failed — no Supabase copy reachable (server may be waking; try again shortly)'
    );
  };

  const prices = ledger?.prices ?? {};
  const markPrices = useMemo(() => (livePrices ? { ...prices, ...livePrices } : prices), [prices, livePrices]);
  const isLive = livePrices != null && openSymbols.some(s => livePrices[s] != null);

  const scorecard = useMemo(
    () => ledger ? strategyScorecard(ledger, markPrices) : [],
    [ledger, markPrices]
  );
  const activeStats = scorecard.find(s => s.personaId === active);
  const activeTrader = PERSONAS.find(p => p.id === active)!;

  const rawTrades: Trade[] = ledger?.trades ?? [];
  const allTrips = useMemo(() => roundTrips(rawTrades), [rawTrades]);
  const activeTrips = allTrips.filter(r => r.personaId === active).sort(
    (a, b) => (b.exitDate ?? b.entryDate ?? '').localeCompare(a.exitDate ?? a.entryDate ?? '') || a.symbol.localeCompare(b.symbol)
  );
  const activeAcct = ledger?.accounts[active];

  const decisionRows = flatDecisions(ledger?.decisions ?? []);
  const decisionDates = distinctDates(decisionRows);
  const tradeDates = distinctDates(rawTrades);
  const tripDates = distinctDates(allTrips.flatMap(r => [r.entryDate, r.exitDate].filter((d): d is string => !!d)));

  const [decFilters, setDecFilters] = useState<ViewFilters>({ ...DEFAULT_VIEW_FILTERS });
  const [txFilters, setTxFilters] = useState<ViewFilters>({ ...DEFAULT_VIEW_FILTERS });
  const [rtFilters, setRtFilters] = useState<ViewFilters>({ ...DEFAULT_VIEW_FILTERS });
  const [txMode, setTxMode] = useState<'round-trips' | 'fills'>('round-trips');
  const [decPage, setDecPage] = useState(1);
  const [txPage, setTxPage] = useState(1);
  const PAGE_SIZE = 100;

  const patchDec = (patch: Partial<ViewFilters>) => { setDecFilters(prev => ({ ...prev, ...patch })); setDecPage(1); };
  const patchTx = (patch: Partial<ViewFilters>) => { setTxFilters(prev => ({ ...prev, ...patch })); setTxPage(1); };
  const patchRt = (patch: Partial<ViewFilters>) => { setRtFilters(prev => ({ ...prev, ...patch })); setTxPage(1); };

  const filteredDecisions = sortDecisions(filterDecisions(decisionRows, decFilters), decFilters.sort);
  const filteredTrades = sortTrades(filterTrades(rawTrades, txFilters), txFilters.sort);
  const filteredTrips = sortRoundTrips(filterRoundTrips(allTrips, rtFilters), rtFilters.sort);

  const pageDecisions = filteredDecisions.slice((decPage - 1) * PAGE_SIZE, decPage * PAGE_SIZE);
  const pageTrades = filteredTrades.slice((txPage - 1) * PAGE_SIZE, txPage * PAGE_SIZE);
  const pageTrips = filteredTrips.slice((txPage - 1) * PAGE_SIZE, txPage * PAGE_SIZE);

  const decBuys = filteredDecisions.filter(d => d.action === 'BUY').length;
  const decSells = filteredDecisions.filter(d => d.action === 'SELL').length;
  const decHolds = filteredDecisions.filter(d => d.action === 'HOLD').length;

  const txBuys = filteredTrades.filter(t => t.action === 'BUY');
  const txSells = filteredTrades.filter(t => t.action === 'SELL');
  const buyNotional = txBuys.reduce((s, t) => s + t.value, 0);
  const sellNotional = txSells.reduce((s, t) => s + t.value, 0);
  const realizedPnl = filteredTrades.reduce((s, t) => s + t.realizedPnl, 0);

  const closedTrips = filteredTrips.filter(r => r.status === 'CLOSED');
  const tripWins = closedTrips.filter(r => r.realizedPnl > 0).length;
  const tripHoldDays = closedTrips.filter(r => r.holdingDays != null);
  const avgHold = tripHoldDays.length
    ? tripHoldDays.reduce((s, r) => s + (r.holdingDays ?? 0), 0) / tripHoldDays.length
    : 0;

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 py-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-3">
              Simulated Traders
              {runStatus && (
                runStatus.caughtUp ? (
                  <Badge variant="outline" className="text-emerald-500 border-emerald-500/40 text-xs font-normal">
                    <CheckCircle2 className="h-3 w-3 mr-1" />
                    {runStatus.latestSessionFillCount > 0
                      ? `session ${runStatus.latestSession}: ${runStatus.latestSessionFillCount} fills`
                      : `session ${runStatus.latestSession}: no fills (caught up)`}
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-amber-500 border-amber-500/40 text-xs font-normal">
                    <Clock className="h-3 w-3 mr-1" />
                    session {runStatus.latestSession} not simulated yet — waiting for the next run
                  </Badge>
                )
              )}
            </h1>
            <p className="text-muted-foreground text-sm">
              {PERSONAS.length} rule-based traders on the shared index universe, each starting from ${STARTING_CASH.toLocaleString()}.
              Compare their track records, then audit every trade. Runs on a schedule — configure it in Settings.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleRerun} disabled={running}>
              <RotateCcw className="h-4 w-4 mr-2" />
              {running ? 'Re-running…' : 'Re-run session'}
            </Button>
            <Button variant="outline" size="sm" onClick={handleSyncFromCloud} disabled={running}>
              {running
                ? <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                : <CloudDownload className="h-4 w-4 mr-2" />}
              {running ? 'Syncing…' : 'Sync from Supabase'}
            </Button>
          </div>
        </div>

        {/* Strategy scorecard — select a row to inspect its positions & history */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Trophy className="h-4 w-4" /> Strategy Scorecard
              {liveLoading ? (
                <Badge variant="outline" className="text-muted-foreground"><RefreshCw className="h-3 w-3 mr-1 animate-spin" />marking live…</Badge>
              ) : isLive ? (
                <Badge variant="outline" className="text-emerald-500 border-emerald-500/40"><Radio className="h-3 w-3 mr-1" />live marks</Badge>
              ) : null}
            </CardTitle>
            <CardDescription>
              Ranked by total return from ${STARTING_CASH.toLocaleString()} starting cash{isLive ? ' (live-marked)' : ' (last simulated close)'}.
              Win rate &amp; avg trade are realized closed round trips; max drawdown is from the daily equity curve.
              Click a trader to drill into its equity curve and positions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Trader / strategy</TableHead>
                    <TableHead className="text-right">Equity</TableHead>
                    <TableHead className="text-right">Return</TableHead>
                    <TableHead className="text-right">Win rate</TableHead>
                    <TableHead className="text-right">Avg trade</TableHead>
                    <TableHead className="text-right">Max DD</TableHead>
                    <TableHead className="text-right">Fills</TableHead>
                    <TableHead className="text-right">Days in market</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {scorecard.map((s, i) => {
                    const p = PERSONAS.find(x => x.id === s.personaId)!;
                    return (
                      <TableRow
                        key={s.personaId}
                        onClick={() => setActive(s.personaId)}
                        className={`cursor-pointer ${active === s.personaId ? 'bg-accent/40' : 'hover:bg-accent/20'}`}
                      >
                        <TableCell className="font-mono text-xs text-muted-foreground">{i + 1}</TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <span className="text-base">{LEADER_ICON[p.id]}</span>
                            <div>
                              <div className="font-semibold text-sm flex items-center gap-2">
                                {p.name}
                                <Badge variant="outline" className="text-[10px] font-normal">{p.engine}</Badge>
                                {i === 0 && <Badge className="text-[10px] bg-emerald-600 text-white">Best so far</Badge>}
                              </div>
                              <div className="text-xs text-muted-foreground">{p.description}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs whitespace-nowrap">{nl(s.equity)}</TableCell>
                        <TableCell className={`text-right font-mono text-xs font-semibold whitespace-nowrap ${color(s.totalReturnPct)}`}>{pct(s.totalReturnPct)}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{s.winRate == null ? '—' : `${s.winRate.toFixed(0)}%`}</TableCell>
                        <TableCell className={`text-right font-mono text-xs ${s.avgTradeReturnPct == null ? 'text-muted-foreground' : color(s.avgTradeReturnPct)}`}>{retPct(s.avgTradeReturnPct)}</TableCell>
                        <TableCell className="text-right font-mono text-xs text-red-500/80">{s.maxDrawdownPct.toFixed(1)}%</TableCell>
                        <TableCell className="text-right font-mono text-xs">{s.fills}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{s.daysInvestedPct}%</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground mt-3">
              Simulated only: no fees, slippage, taxes or borrow costs. Rule-based signals on daily closes — not forecasts.
              The equal-weight Index Basket is the buy-and-hold control. Traders added later start from ${STARTING_CASH.toLocaleString()} on their first simulated day.
            </p>
          </CardContent>
        </Card>

        {/* Performance history for the selected trader + benchmark column */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <LineChart className="h-4 w-4" /> {LEADER_ICON[active]} {activeTrader.name} — Daily Equity
            </CardTitle>
            <CardDescription>
              Mark-to-market equity at each simulated day&apos;s close. Daily P/L is the day-over-day change;
              the Index Basket column is the buy-and-hold control for comparison. Click any trader in the scorecard to switch.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {(ledger?.history ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground py-4">No days recorded yet — history accrues from each simulated day.</p>
            ) : (
              <div className="max-h-[420px] overflow-auto">
                <Table>
                  <TableHeader className="sticky top-0 bg-background">
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right">{activeTrader.name} equity</TableHead>
                      <TableHead className="text-right">Daily P/L</TableHead>
                      <TableHead className="text-right">Cumulative</TableHead>
                      <TableHead className="text-right">Index Basket</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...(ledger?.history ?? [])].reverse().map((h, idx, arr) => {
                      const eq = h.equity[active];
                      const prev = idx + 1 < arr.length ? arr[idx + 1].equity[active] : undefined;
                      const daily = eq != null && prev != null ? eq - prev : (eq != null ? eq - (ledger?.initialCash ?? STARTING_CASH) : null);
                      const cum = eq != null ? eq - (ledger?.initialCash ?? STARTING_CASH) : null;
                      const bench = h.equity.basket;
                      return (
                        <TableRow key={h.date} className={h.date === ledger?.lastRunDate ? 'bg-accent/30' : undefined}>
                          <TableCell className="font-mono text-xs whitespace-nowrap">{h.date}</TableCell>
                          <TableCell className="text-right font-mono text-xs">{eq != null ? nl(eq) : '— (not trading yet)'}</TableCell>
                          <TableCell className={`text-right font-mono text-xs ${daily == null ? 'text-muted-foreground' : color(daily)}`}>
                            {daily == null ? '—' : nl(daily)}
                          </TableCell>
                          <TableCell className={`text-right font-mono text-xs ${cum == null ? 'text-muted-foreground' : color(cum)}`}>
                            {cum == null ? '—' : pct(cum / (ledger?.initialCash ?? STARTING_CASH) * 100)}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs text-muted-foreground">
                            {bench != null ? nl(bench) : '—'}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Tabs value={active} onValueChange={v => setActive(v as PersonaId)} className="w-full">
          <TabsList className="flex flex-wrap h-auto">
            {PERSONAS.map(p => (
              <TabsTrigger key={p.id} value={p.id}>{LEADER_ICON[p.id]} {p.name}</TabsTrigger>
            ))}
          </TabsList>

          {PERSONAS.map(p => (
            <TabsContent key={p.id} value={p.id}>
              <div className="grid gap-6 lg:grid-cols-2">
                {/* Positions */}
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2"><Briefcase className="h-4 w-4" /> Open Positions — {p.name}</CardTitle>
                    <CardDescription>{p.engine} · {p.description}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    {p.id === active && activeAcct && activeAcct.positions.length === 0 ? (
                      <p className="text-sm text-muted-foreground py-4">No open positions yet.</p>
                    ) : null}
                    {p.id === active && activeAcct && activeAcct.positions.length > 0 ? (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Symbol</TableHead>
                              <TableHead className="text-right">Qty</TableHead>
                              <TableHead className="text-right">Avg Cost</TableHead>
                              <TableHead className="text-right">Market</TableHead>
                              <TableHead className="text-right">Stop</TableHead>
                              <TableHead className="text-right">Target</TableHead>
                              <TableHead className="text-right">Unrealized P/L</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {activeAcct.positions.map((pos: Position, idx) => {
                              const mkt = markPrice(prices, pos.symbol, pos.avgCost);
                              const pl = (mkt - pos.avgCost) * pos.qty;
                              const live = livePrices?.[pos.symbol.toUpperCase()];
                              return (
                                <TableRow key={idx}>
                                  <TableCell className="font-mono font-medium">{pos.symbol}</TableCell>
                                  <TableCell className="text-right font-mono">{pos.qty}</TableCell>
                                  <TableCell className="text-right font-mono">{nl(pos.avgCost)}</TableCell>
                                  <TableCell className="text-right font-mono">
                                    {nl(mkt)}{live != null ? <span className="ml-1 text-[10px] text-emerald-500">live</span> : null}
                                  </TableCell>
                                  <TableCell className="text-right font-mono">{pos.stop ? nl(pos.stop) : '—'}</TableCell>
                                  <TableCell className="text-right font-mono">{pos.target ? nl(pos.target) : '—'}</TableCell>
                                  <TableCell className={`text-right font-mono ${color(pl)}`}>{nl(pl)}</TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>

                {/* Recent round trips for this trader */}
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2"><History className="h-4 w-4" /> Recent Trades — {p.name}</CardTitle>
                    {p.id === active && (
                      <CardDescription>
                        {activeStats ? (
                          <>
                            {nl(activeStats.equity)} equity ({pct(activeStats.totalReturnPct)}) · {activeStats.closedTrades} closed trades ·
                            win rate {activeStats.winRate == null ? '—' : `${activeStats.winRate.toFixed(0)}%`} ·
                            max DD {activeStats.maxDrawdownPct.toFixed(1)}%
                          </>
                        ) : null}
                      </CardDescription>
                    )}
                  </CardHeader>
                  <CardContent>
                    {p.id === active && activeTrips.length === 0 ? (
                      <p className="text-sm text-muted-foreground py-4">No trades recorded yet.</p>
                    ) : null}
                    {p.id === active && activeTrips.length > 0 ? (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Entry</TableHead>
                              <TableHead>Exit</TableHead>
                              <TableHead>Symbol</TableHead>
                              <TableHead className="text-right">Entry $</TableHead>
                              <TableHead className="text-right">Exit $</TableHead>
                              <TableHead className="text-right">Days</TableHead>
                              <TableHead className="text-right">P/L</TableHead>
                              <TableHead>Reason</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {activeTrips.slice(0, 20).map(r => (
                              <TableRow key={r.id}>
                                <TableCell className="font-mono text-xs whitespace-nowrap">{r.entryDate ?? '—'}</TableCell>
                                <TableCell className="font-mono text-xs whitespace-nowrap">{r.exitDate ?? 'Open'}</TableCell>
                                <TableCell className="font-mono">{r.symbol}</TableCell>
                                <TableCell className="text-right font-mono text-xs">{r.entryPrice != null ? nl(r.entryPrice) : '—'}</TableCell>
                                <TableCell className="text-right font-mono text-xs">{r.exitPrice != null ? nl(r.exitPrice) : '—'}</TableCell>
                                <TableCell className="text-right font-mono text-xs">{r.holdingDays ?? '—'}</TableCell>
                                <TableCell className={`text-right font-mono text-xs ${r.status === 'OPEN' ? 'text-muted-foreground' : color(r.realizedPnl)}`}>
                                  {r.status === 'OPEN' ? '—' : nl(r.realizedPnl)}
                                </TableCell>
                                <TableCell>{exitBadge(r.exitReason)}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              </div>
            </TabsContent>
          ))}
        </Tabs>

        {/* Decisions — accumulated daily signal log, filterable */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2"><ListChecks className="h-4 w-4" /> Decisions</CardTitle>
            <CardDescription>
              {decisionRows.length.toLocaleString()} signals logged across {decisionDates.length} day(s) and {PERSONAS.length} traders, all within the tracked index universe — every symbol each day, including HOLDs. Filter by trader, action, symbol, date or reason to verify any day.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <FilterBar
              f={decFilters}
              onChange={patchDec}
              actions={DECISION_ACTIONS}
              sorts={DECISION_SORTS}
              dates={decisionDates}
              searchPlaceholder="Reason contains…"
            />
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <Stat label="Rows" value={filteredDecisions.length.toLocaleString()} />
              <Stat label="BUY" value={String(decBuys)} className="text-emerald-500" />
              <Stat label="SELL" value={String(decSells)} className="text-red-500" />
              <Stat label="HOLD" value={String(decHolds)} className="text-muted-foreground" />
            </div>
            {filteredDecisions.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4">No decisions match the filters — clear filters or wait for the next scheduled run.</p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Trader</TableHead>
                        <TableHead>Symbol</TableHead>
                        <TableHead>Action</TableHead>
                        <TableHead className="text-right">Price</TableHead>
                        <TableHead className="text-right">Buy</TableHead>
                        <TableHead className="text-right">Sell</TableHead>
                        <TableHead className="text-right">Strength</TableHead>
                        <TableHead className="text-right">Stop</TableHead>
                        <TableHead className="text-right">Target</TableHead>
                        <TableHead>Reason</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageDecisions.map((d, idx) => (
                        <TableRow key={`${d.date}_${d.personaId}_${d.symbol}_${idx}`}>
                          <TableCell className="font-mono text-xs whitespace-nowrap">{d.date}</TableCell>
                          <TableCell className="text-sm whitespace-nowrap">{LEADER_ICON[d.personaId]} {PERSONAS.find(x => x.id === d.personaId)?.name ?? d.personaId}</TableCell>
                          <TableCell className="font-mono">{d.symbol}</TableCell>
                          <TableCell className={actionColor(d.action)}>{d.action}</TableCell>
                          <TableCell className="text-right font-mono text-xs">{d.price ? nl(d.price) : '—'}</TableCell>
                          <TableCell className="text-right font-mono text-xs">{d.buyCount ?? '—'}</TableCell>
                          <TableCell className="text-right font-mono text-xs">{d.sellCount ?? '—'}</TableCell>
                          <TableCell className="text-right font-mono text-xs">{d.strength ? d.strength.toFixed(0) : '—'}</TableCell>
                          <TableCell className="text-right font-mono text-xs">{d.stopLoss ? nl(d.stopLoss) : '—'}</TableCell>
                          <TableCell className="text-right font-mono text-xs">{d.takeProfit ? nl(d.takeProfit) : '—'}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{d.reason}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <Pager page={decPage} total={filteredDecisions.length} pageSize={PAGE_SIZE} onPage={setDecPage} />
              </>
            )}
          </CardContent>
        </Card>

        {/* Transaction history: readable round trips by default, raw fills on demand */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base flex items-center gap-2"><Users className="h-4 w-4" /> Transaction History</CardTitle>
                <CardDescription>
                  {txMode === 'round-trips'
                    ? `${allTrips.length.toLocaleString()} entries/exit round trips paired FIFO across ${PERSONAS.length} traders — entry price, exit price, holding days and realized return in one row.`
                    : `${rawTrades.length.toLocaleString()} individual fills across ${PERSONAS.length} traders. Switch to Round trips to see entry→exit context.`}
                </CardDescription>
              </div>
              <div className="inline-flex rounded-md border border-border p-0.5 text-xs">
                <button
                  className={`px-3 py-1.5 rounded ${txMode === 'round-trips' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                  onClick={() => { setTxMode('round-trips'); setTxPage(1); }}
                >Round trips</button>
                <button
                  className={`px-3 py-1.5 rounded ${txMode === 'fills' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                  onClick={() => { setTxMode('fills'); setTxPage(1); }}
                >Raw fills</button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {txMode === 'round-trips' ? (
              <>
                <FilterBar
                  f={rtFilters}
                  onChange={patchRt}
                  actions={ROUNDTRIP_ACTIONS}
                  sorts={ROUNDTRIP_SORTS}
                  dates={tripDates}
                  searchPlaceholder="Reason contains…"
                />
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <Stat label="Trades" value={filteredTrips.length.toLocaleString()} />
                  <Stat label="Closed" value={String(closedTrips.length)} />
                  <Stat label="Open" value={String(filteredTrips.length - closedTrips.length)} />
                  <Stat label="Wins" value={String(tripWins)} className="text-emerald-500" />
                  <Stat label="Win rate" value={closedTrips.length ? `${(tripWins / closedTrips.length * 100).toFixed(0)}%` : '—'} />
                  <Stat label="Avg hold" value={`${avgHold.toFixed(0)}d`} />
                  <Stat
                    label="Realized P/L"
                    value={nl(closedTrips.reduce((s, r) => s + r.realizedPnl, 0))}
                    className={color(closedTrips.reduce((s, r) => s + r.realizedPnl, 0))}
                  />
                </div>
                {filteredTrips.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4">No round trips match the filters — clear filters or wait for the next scheduled run.</p>
                ) : (
                  <>
                    <div className="overflow-x-auto"><RoundTripTable rows={pageTrips} /></div>
                    <Pager page={txPage} total={filteredTrips.length} pageSize={PAGE_SIZE} onPage={setTxPage} />
                  </>
                )}
              </>
            ) : (
              <>
                <FilterBar
                  f={txFilters}
                  onChange={patchTx}
                  actions={TRADE_ACTIONS}
                  sorts={TRADE_SORTS}
                  dates={tradeDates}
                  searchPlaceholder="Note contains…"
                />
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <Stat label="Fills" value={filteredTrades.length.toLocaleString()} />
                  <Stat label="Buys" value={String(txBuys.length)} className="text-emerald-500" />
                  <Stat label="Sells" value={String(txSells.length)} className="text-red-500" />
                  <Stat label="Buy notional" value={nl(buyNotional)} />
                  <Stat label="Sell notional" value={nl(sellNotional)} />
                  <Stat label="Realized P/L" value={nl(realizedPnl)} className={color(realizedPnl)} />
                </div>
                {filteredTrades.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4">No trades match the filters — clear filters or wait for the next scheduled run.</p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Date</TableHead>
                            <TableHead>Trader</TableHead>
                            <TableHead>Symbol</TableHead>
                            <TableHead>Side</TableHead>
                            <TableHead className="text-right">Qty</TableHead>
                            <TableHead className="text-right">Price</TableHead>
                            <TableHead className="text-right">Value</TableHead>
                            <TableHead className="text-right">Realized P/L</TableHead>
                            <TableHead>Note</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pageTrades.map(t => (
                            <TableRow key={t.id}>
                              <TableCell className="font-mono text-xs whitespace-nowrap">{t.date}</TableCell>
                              <TableCell className="text-sm whitespace-nowrap">{LEADER_ICON[t.personaId]} {PERSONAS.find(x => x.id === t.personaId)?.name ?? t.personaId}</TableCell>
                              <TableCell className="font-mono">{t.symbol}</TableCell>
                              <TableCell className={actionColor(t.action)}>{t.action}</TableCell>
                              <TableCell className="text-right font-mono">{t.qty}</TableCell>
                              <TableCell className="text-right font-mono">{nl(t.price)}</TableCell>
                              <TableCell className="text-right font-mono">{nl(t.value)}</TableCell>
                              <TableCell className={`text-right font-mono ${t.realizedPnl >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>
                                {t.action === 'SELL' ? nl(t.realizedPnl) : '—'}
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground">{fillNote(t.note)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    <Pager page={txPage} total={filteredTrades.length} pageSize={PAGE_SIZE} onPage={setTxPage} />
                  </>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

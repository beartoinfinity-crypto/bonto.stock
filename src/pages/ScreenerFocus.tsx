import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, TrendingUp, TrendingDown, Minus, ArrowUpDown, Filter, FlaskConical } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useScreenerData } from '@/hooks/useScreenerData';
import { ScreenerLayout } from '@/components/ScreenerLayout';
import { cn } from '@/lib/utils';

type DirFilter = 'all' | 'bullish' | 'bearish';
type SortField = 'focus' | 'pattern' | 'news' | 'forecast' | 'symbol';

const ScreenerFocus = () => {
  const { results, isLoading, progress, totalStocks, refreshAll, lastUpdated, fromCache } = useScreenerData();
  const [dirFilter, setDirFilter] = useState<DirFilter>('all');
  const [sectorFilter, setSectorFilter] = useState('all');
  const [minFocus, setMinFocus] = useState('0');
  const [showSimulated, setShowSimulated] = useState(false);
  const [sortField, setSortField] = useState<SortField>('focus');
  const [sortAsc, setSortAsc] = useState(false);

  const sectors = useMemo(() => ['all', ...Array.from(new Set(results.map(r => r.stock.sector)))], [results]);

  const rows = useMemo(() => {
    let filtered = results.filter(r => !r.isLoading);
    if (!showSimulated) filtered = filtered.filter(r => !r.isSimulated);
    if (dirFilter !== 'all') filtered = filtered.filter(r => r.focus?.direction === dirFilter);
    if (sectorFilter !== 'all') filtered = filtered.filter(r => r.stock.sector === sectorFilter);
    const min = Number(minFocus) || 0;
    if (min > 0) filtered = filtered.filter(r => (r.focus?.total ?? 0) >= min);

    filtered.sort((a, b) => {
      const av = sortField === 'focus' ? (a.focus?.total ?? -1)
        : sortField === 'pattern' ? (a.focus?.patternScore ?? -1)
        : sortField === 'news' ? (a.focus?.newsScore ?? -1)
        : sortField === 'forecast' ? (a.forecast?.projectedReturnPct ?? -999)
        : a.stock.symbol;
      const bv = sortField === 'focus' ? (b.focus?.total ?? -1)
        : sortField === 'pattern' ? (b.focus?.patternScore ?? -1)
        : sortField === 'news' ? (b.focus?.newsScore ?? -1)
        : sortField === 'forecast' ? (b.forecast?.projectedReturnPct ?? -999)
        : b.stock.symbol;
      const cmp = typeof av === 'string' && typeof bv === 'string' ? av.localeCompare(bv) : (Number(av) - Number(bv));
      return sortAsc ? cmp : -cmp;
    });
    return filtered;
  }, [results, showSimulated, dirFilter, sectorFilter, minFocus, sortField, sortAsc]);

  const stats = useMemo(() => {
    const real = results.filter(r => !r.isLoading && !r.isSimulated);
    const high = real.filter(r => (r.focus?.total ?? 0) >= 55).length;
    const bullish = real.filter(r => r.focus?.direction === 'bullish' && (r.focus?.total ?? 0) >= 30).length;
    const bearish = real.filter(r => r.focus?.direction === 'bearish' && (r.focus?.total ?? 0) >= 30).length;
    const avg = real.length ? real.reduce((s, r) => s + (r.focus?.total ?? 0), 0) / real.length : 0;
    return { high, bullish, bearish, avg, realCount: real.length, simulatedCount: results.filter(r => !r.isLoading && r.isSimulated).length };
  }, [results]);

  const toggleSort = (f: SortField) => {
    if (sortField === f) setSortAsc(v => !v); else { setSortField(f); setSortAsc(false); }
  };

  const fmtPct = (n: number | null | undefined) => {
    if (n == null) return '—';
    const sign = n >= 0 ? '+' : '';
    return `${sign}${n.toFixed(2)}%`;
  };

  return (
    <ScreenerLayout
      title="Stock Screener"
      subtitle="Focus list: stocks needing attention from trading pattern, news, and forecast signals"
      lastUpdated={lastUpdated}
      fromCache={fromCache}
      isLoading={isLoading}
      onRefresh={() => refreshAll(true)}
    >
      {isLoading && (
        <Card>
          <CardContent className="py-4">
            <div className="flex justify-between mb-2 text-sm text-muted-foreground">
              <span>Analyzing stocks...</span>
              <span>{progress} / {totalStocks}</span>
            </div>
            <Progress value={totalStocks > 0 ? (progress / totalStocks) * 100 : 0} className="h-2" />
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card><CardContent className="pt-6"><div className="text-2xl font-bold text-amber-400">{stats.high}</div><p className="text-xs text-muted-foreground">High focus (score ≥ 55)</p></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="text-2xl font-bold text-emerald-400">{stats.bullish}</div><p className="text-xs text-muted-foreground">Bullish focus</p></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="text-2xl font-bold text-red-400">{stats.bearish}</div><p className="text-xs text-muted-foreground">Bearish focus</p></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="text-2xl font-bold">{stats.avg.toFixed(0)}</div><p className="text-xs text-muted-foreground">Avg focus score ({stats.realCount} real)</p></CardContent></Card>
      </div>

      <Card className="border-amber-500/30 bg-amber-500/5">
        <CardContent className="py-4 text-sm text-muted-foreground flex gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
          <div>
            <span className="text-foreground font-medium">How focus is calculated (rule-based):</span> pattern/action confidence (up to 45) + news 10-day headline skew (up to 25) + 30-day forecast direction from trend/volatility (up to 20) + confluence bonus when signals agree (up to 10). Forecast is a deterministic trend/volatility estimate, not a price target. News is keyword-classified. Simulated rows are excluded by default.
            {stats.simulatedCount > 0 && <span className="ml-1 text-amber-400">{stats.simulatedCount} simulated row(s) hidden.</span>}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2"><Filter className="h-4 w-4 text-muted-foreground" /><CardTitle className="text-base">Filters</CardTitle></div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-4 items-end">
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">Direction</label>
              <Select value={dirFilter} onValueChange={(v) => setDirFilter(v as DirFilter)}>
                <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="bullish">Bullish</SelectItem>
                  <SelectItem value="bearish">Bearish</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">Min focus</label>
              <Select value={minFocus} onValueChange={setMinFocus}>
                <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Any</SelectItem>
                  <SelectItem value="30">30+ (watch)</SelectItem>
                  <SelectItem value="55">55+ (high)</SelectItem>
                  <SelectItem value="70">70+</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">Sector</label>
              <Select value={sectorFilter} onValueChange={setSectorFilter}>
                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {sectors.map(s => <SelectItem key={s} value={s}>{s === 'all' ? 'All sectors' : s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 pb-2">
              <Switch id="show-sim" checked={showSimulated} onCheckedChange={setShowSimulated} />
              <Label htmlFor="show-sim" className="text-xs text-muted-foreground">Show simulated</Label>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Needs attention</CardTitle>
          <CardDescription>{rows.length} stocks ranked by focus score (rule-based confluence of pattern, news, forecast).</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="cursor-pointer" onClick={() => toggleSort('symbol')}>Symbol <ArrowUpDown className="inline h-3 w-3" /></TableHead>
                <TableHead>Price</TableHead>
                <TableHead className="cursor-pointer" onClick={() => toggleSort('focus')}>Focus <ArrowUpDown className="inline h-3 w-3" /></TableHead>
                <TableHead className="cursor-pointer" onClick={() => toggleSort('pattern')}>Pattern signal <ArrowUpDown className="inline h-3 w-3" /></TableHead>
                <TableHead className="cursor-pointer" onClick={() => toggleSort('news')}>News (10d) <ArrowUpDown className="inline h-3 w-3" /></TableHead>
                <TableHead className="cursor-pointer" onClick={() => toggleSort('forecast')}>Forecast (30d) <ArrowUpDown className="inline h-3 w-3" /></TableHead>
                <TableHead>Why focus</TableHead>
                <TableHead>Detail</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && rows.length === 0 ? (
                Array.from({ length: 8 }).map((_, i) => (
                  <TableRow key={i}>{Array.from({ length: 8 }).map((__, j) => <TableCell key={j}><Skeleton className="h-5 w-full" /></TableCell>)}</TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">No stocks match the current filters.</TableCell></TableRow>
              ) : rows.map((r) => {
                const f = r.focus;
                const action = r.combinedSignal?.action ?? 'HOLD';
                const actionColor = action === 'BUY' ? 'text-emerald-400' : action === 'SELL' ? 'text-red-400' : 'text-yellow-400';
                const dirIcon = f?.direction === 'bullish' ? <TrendingUp className="h-3 w-3 text-emerald-400" /> : f?.direction === 'bearish' ? <TrendingDown className="h-3 w-3 text-red-400" /> : <Minus className="h-3 w-3 text-muted-foreground" />;
                const news = r.newsSentiment;
                const forecast = r.forecast;
                return (
                  <TableRow key={r.stock.symbol} className={cn((f?.total ?? 0) >= 55 && 'bg-amber-500/5')}>
                    <TableCell>
                      <div className="font-mono font-medium">{r.stock.symbol}</div>
                      <div className="text-xs text-muted-foreground max-w-[160px] truncate">{r.stock.name}</div>
                      {r.isSimulated && <Badge variant="outline" className="mt-1 text-[10px] border-amber-500/40 text-amber-400"><FlaskConical className="h-2.5 w-2.5 mr-1" />Simulated</Badge>}
                    </TableCell>
                    <TableCell>
                      {r.price != null ? (
                        <div>
                          <div className="font-mono">${r.price.toFixed(2)}</div>
                          <div className={cn('text-xs', (r.changePercent ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400')}>{fmtPct(r.changePercent)}</div>
                        </div>
                      ) : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span className={cn('font-semibold', (f?.total ?? 0) >= 55 ? 'text-amber-400' : (f?.total ?? 0) >= 30 ? 'text-foreground' : 'text-muted-foreground')}>{f?.total ?? 0}</span>
                        {dirIcon}
                      </div>
                      <div className="text-[10px] text-muted-foreground">{f?.label ?? '—'}</div>
                    </TableCell>
                    <TableCell>
                      <div className={cn('font-semibold text-sm', actionColor)}>{action}</div>
                      <div className="text-xs text-muted-foreground">{r.combinedSignal?.confidence ?? 0}% conf · {r.combinedSignal?.suitability ?? 'n/a'}</div>
                      {r.marketCondition && <div className="text-[10px] text-muted-foreground">{r.marketCondition.regime.replace(/_/g, ' ')}</div>}
                    </TableCell>
                    <TableCell>
                      {news ? (
                        <div>
                          <Badge className={cn('text-xs', news.overall === 'bullish' && 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', news.overall === 'bearish' && 'bg-red-500/15 text-red-400 border-red-500/30', news.overall === 'neutral' && 'bg-muted text-muted-foreground border-border')}>
                            {news.overall}
                          </Badge>
                          <div className="text-[10px] text-muted-foreground mt-0.5">+{news.bullish} / -{news.bearish} / {news.neutral} ({news.total})</div>
                        </div>
                      ) : <span className="text-xs text-muted-foreground">No news signal</span>}
                    </TableCell>
                    <TableCell>
                      {forecast ? (
                        <div>
                          <div className={cn('font-medium text-sm', forecast.direction === 'up' ? 'text-emerald-400' : forecast.direction === 'down' ? 'text-red-400' : 'text-muted-foreground')}>
                            {fmtPct(forecast.projectedReturnPct)}
                          </div>
                          <div className="text-[10px] text-muted-foreground">{forecast.direction} · {forecast.confidence} conf</div>
                        </div>
                      ) : <span className="text-xs text-muted-foreground">{r.isSimulated ? 'Simulated (n/a)' : 'No forecast'}</span>}
                    </TableCell>
                    <TableCell className="max-w-[320px]">
                      <ul className="text-xs text-muted-foreground space-y-0.5">
                        {(f?.reasons ?? []).filter(x => x.points > 0 || x.label.includes('simulated')).slice(0, 3).map((reason, i) => (
                          <li key={i} className={cn('leading-tight', reason.direction === 'bullish' && 'text-emerald-400/90', reason.direction === 'bearish' && 'text-red-400/90')}>
                            {reason.label}: <span className="text-muted-foreground">{reason.detail}</span>
                          </li>
                        ))}
                      </ul>
                    </TableCell>
                    <TableCell>
                      <Link to={`/?symbol=${r.stock.symbol}`}>
                        <Button variant="ghost" size="sm">Analyze</Button>
                      </Link>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </ScreenerLayout>
  );
};

export default ScreenerFocus;

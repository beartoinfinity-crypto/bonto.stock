import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpDown, Filter, FlaskConical } from 'lucide-react';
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
import { SectorHeatmap } from '@/components/SectorHeatmap';
import { cn } from '@/lib/utils';

type SortField = 'confidence' | 'symbol' | 'sector' | 'risk';
type SortDirection = 'asc' | 'desc';

export default function ScreenerTechnical() {
  const { results, isLoading, progress, totalStocks, refreshAll, lastUpdated, fromCache } = useScreenerData();
  const [sortField, setSortField] = useState<SortField>('confidence');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [riskFilter, setRiskFilter] = useState('all');
  const [signalFilter, setSignalFilter] = useState('all');
  const [sectorFilter, setSectorFilter] = useState('all');
  const [actionFilter, setActionFilter] = useState('all');
  const [showSimulated, setShowSimulated] = useState(false);

  const sectors = useMemo(() => ['all', ...Array.from(new Set(results.map(r => r.stock.sector)))], [results]);

  const filtered = useMemo(() => {
    let rows = results.filter(r => !r.isLoading);
    if (!showSimulated) rows = rows.filter(r => !r.isSimulated);
    if (riskFilter !== 'all') rows = rows.filter(r => r.combinedSignal?.riskLevel === riskFilter);
    if (signalFilter !== 'all') rows = rows.filter(r => r.combinedSignal?.suitability === signalFilter);
    if (sectorFilter !== 'all') rows = rows.filter(r => r.stock.sector === sectorFilter);
    if (actionFilter !== 'all') rows = rows.filter(r => (r.combinedSignal?.action ?? 'HOLD') === actionFilter);
    rows.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'symbol') cmp = a.stock.symbol.localeCompare(b.stock.symbol);
      else if (sortField === 'sector') cmp = a.stock.sector.localeCompare(b.stock.sector);
      else if (sortField === 'confidence') cmp = (a.combinedSignal?.confidence ?? 0) - (b.combinedSignal?.confidence ?? 0);
      else if (sortField === 'risk') { const o = { low: 1, medium: 2, high: 3 } as Record<string, number>; cmp = (o[a.combinedSignal?.riskLevel ?? 'high'] ?? 9) - (o[b.combinedSignal?.riskLevel ?? 'high'] ?? 9); }
      return sortDirection === 'asc' ? cmp : -cmp;
    });
    return rows;
  }, [results, showSimulated, riskFilter, signalFilter, sectorFilter, actionFilter, sortField, sortDirection]);

  const toggleSort = (f: SortField) => { if (sortField === f) setSortDirection(d => d === 'asc' ? 'desc' : 'asc'); else { setSortField(f); setSortDirection('desc'); } };
  const actionBadge = (a?: string) => a === 'BUY' ? 'text-emerald-400' : a === 'SELL' ? 'text-red-400' : 'text-yellow-400';

  return (
    <ScreenerLayout title="Technical Screener" subtitle="Rule-based pattern/action signals from price history (regime, momentum, volatility)." lastUpdated={lastUpdated} fromCache={fromCache} isLoading={isLoading} onRefresh={() => refreshAll(true)}>
      {isLoading && <Card><CardContent className="py-4"><div className="flex justify-between mb-2 text-sm text-muted-foreground"><span>Analyzing stocks...</span><span>{progress}/{totalStocks}</span></div><Progress value={totalStocks ? (progress / totalStocks) * 100 : 0} className="h-2" /></CardContent></Card>}
      <SectorHeatmap />
      <Card>
        <CardHeader className="pb-3"><div className="flex items-center gap-2"><Filter className="h-4 w-4 text-muted-foreground" /><CardTitle className="text-base">Filters</CardTitle></div></CardHeader>
        <CardContent><div className="flex flex-wrap gap-4 items-end">
          <div className="space-y-1.5"><label className="text-xs text-muted-foreground">Action</label><Select value={actionFilter} onValueChange={setActionFilter}><SelectTrigger className="w-28"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="BUY">BUY</SelectItem><SelectItem value="SELL">SELL</SelectItem><SelectItem value="HOLD">HOLD</SelectItem></SelectContent></Select></div>
          <div className="space-y-1.5"><label className="text-xs text-muted-foreground">Signal quality</label><Select value={signalFilter} onValueChange={setSignalFilter}><SelectTrigger className="w-32"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="excellent">Excellent</SelectItem><SelectItem value="good">Good</SelectItem><SelectItem value="moderate">Moderate</SelectItem><SelectItem value="poor">Poor</SelectItem></SelectContent></Select></div>
          <div className="space-y-1.5"><label className="text-xs text-muted-foreground">Risk</label><Select value={riskFilter} onValueChange={setRiskFilter}><SelectTrigger className="w-28"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="low">Low</SelectItem><SelectItem value="medium">Medium</SelectItem><SelectItem value="high">High</SelectItem></SelectContent></Select></div>
          <div className="space-y-1.5"><label className="text-xs text-muted-foreground">Sector</label><Select value={sectorFilter} onValueChange={setSectorFilter}><SelectTrigger className="w-40"><SelectValue /></SelectTrigger><SelectContent>{sectors.map(s => <SelectItem key={s} value={s}>{s === 'all' ? 'All sectors' : s}</SelectItem>)}</SelectContent></Select></div>
          <div className="flex items-center gap-2 pb-2"><Switch id="sim-t" checked={showSimulated} onCheckedChange={setShowSimulated} /><Label htmlFor="sim-t" className="text-xs text-muted-foreground">Show simulated</Label></div>
        </div></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Technical signals</CardTitle><CardDescription>{filtered.length} stocks. Simulated rows are hidden by default because they are not real pattern signals.</CardDescription></CardHeader>
        <CardContent><Table>
          <TableHeader><TableRow>
            <TableHead className="cursor-pointer" onClick={() => toggleSort('symbol')}>Symbol <ArrowUpDown className="inline h-3 w-3" /></TableHead>
            <TableHead className="cursor-pointer" onClick={() => toggleSort('sector')}>Sector <ArrowUpDown className="inline h-3 w-3" /></TableHead>
            <TableHead>Action</TableHead>
            <TableHead className="cursor-pointer" onClick={() => toggleSort('confidence')}>Confidence <ArrowUpDown className="inline h-3 w-3" /></TableHead>
            <TableHead className="cursor-pointer" onClick={() => toggleSort('risk')}>Risk <ArrowUpDown className="inline h-3 w-3" /></TableHead>
            <TableHead>Regime / context</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead></TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {isLoading && filtered.length === 0 ? Array.from({ length: 8 }).map((_, i) => (<TableRow key={i}>{Array.from({ length: 8 }).map((__, j) => <TableCell key={j}><Skeleton className="h-5 w-full" /></TableCell>)}</TableRow>))
            : filtered.length === 0 ? <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">No stocks match filters.</TableCell></TableRow>
            : filtered.map(r => {
              const s = r.combinedSignal;
              return <TableRow key={r.stock.symbol}>
                <TableCell><div className="font-mono font-medium">{r.stock.symbol}</div><div className="text-xs text-muted-foreground max-w-[160px] truncate">{r.stock.name}</div>{r.isSimulated && <Badge variant="outline" className="mt-1 text-[10px] border-amber-500/40 text-amber-400"><FlaskConical className="h-2.5 w-2.5 mr-1" />Simulated</Badge>}</TableCell>
                <TableCell><Badge variant="outline">{r.stock.sector}</Badge></TableCell>
                <TableCell><div className={cn('font-semibold', actionBadge(s?.action))}>{s?.action ?? '—'}</div><div className="text-xs text-muted-foreground">{s?.suitability ?? 'n/a'}</div></TableCell>
                <TableCell className="font-medium">{s ? `${s.confidence}%` : '—'}</TableCell>
                <TableCell>{s?.riskLevel ?? '—'}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{r.marketCondition ? <div><div>{r.marketCondition.regime.replace(/_/g, ' ')}</div><div>RSI {r.marketCondition.rsiValue} · vol {r.marketCondition.volatility}</div></div> : '—'}</TableCell>
                <TableCell className="max-w-[320px]"><ul className="text-xs text-muted-foreground space-y-0.5">{(s?.actionItems ?? s?.reasoning ?? []).slice(0, 2).map((t, i) => <li key={i}>• {t}</li>)}</ul></TableCell>
                <TableCell><Link to={`/?symbol=${r.stock.symbol}`}><Button variant="ghost" size="sm">Analyze</Button></Link></TableCell>
              </TableRow>;
            })}
          </TableBody>
        </Table></CardContent>
      </Card>
    </ScreenerLayout>
  );
}

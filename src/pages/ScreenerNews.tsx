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
import { PoliticianTrades } from '@/components/PoliticianTrades';
import { cn } from '@/lib/utils';

type SortField = 'news' | 'forecast' | 'symbol' | 'focus';

export default function ScreenerNews() {
  const { results, isLoading, progress, totalStocks, refreshAll, lastUpdated, fromCache } = useScreenerData();
  const [newsFilter, setNewsFilter] = useState('all');
  const [socialFilter, setSocialFilter] = useState('all');
  const [sectorFilter, setSectorFilter] = useState('all');
  const [showSimulated, setShowSimulated] = useState(false);
  const [sortField, setSortField] = useState<SortField>('news');
  const [sortAsc, setSortAsc] = useState(false);

  const sectors = useMemo(() => ['all', ...Array.from(new Set(results.map(r => r.stock.sector)))], [results]);

  const filtered = useMemo(() => {
    let rows = results.filter(r => !r.isLoading);
    if (!showSimulated) rows = rows.filter(r => !r.isSimulated);
    if (newsFilter !== 'all') rows = rows.filter(r => (r.newsSentiment?.overall ?? 'none') === newsFilter);
    if (socialFilter !== 'all') rows = rows.filter(r => (r.socialSentiment?.confirmation ?? 'none') === socialFilter);
    if (sectorFilter !== 'all') rows = rows.filter(r => r.stock.sector === sectorFilter);
    rows.sort((a, b) => {
      const newsMag = (r: typeof a) => {
        const n = r.newsSentiment; if (!n || n.total === 0) return -1;
        return Math.abs(n.bullish - n.bearish) / n.total * 10 + Math.min(n.total, 10);
      };
      const av = sortField === 'news' ? newsMag(a) : sortField === 'forecast' ? (a.forecast?.projectedReturnPct ?? -999) : sortField === 'focus' ? (a.focus?.total ?? -1) : a.stock.symbol;
      const bv = sortField === 'news' ? newsMag(b) : sortField === 'forecast' ? (b.forecast?.projectedReturnPct ?? -999) : sortField === 'focus' ? (b.focus?.total ?? -1) : b.stock.symbol;
      const cmp = typeof av === 'string' && typeof bv === 'string' ? av.localeCompare(bv) : Number(av) - Number(bv);
      return sortAsc ? cmp : -cmp;
    });
    return rows;
  }, [results, showSimulated, newsFilter, socialFilter, sectorFilter, sortField, sortAsc]);

  const toggle = (f: SortField) => { if (sortField === f) setSortAsc(v => !v); else { setSortField(f); setSortAsc(false); } };
  const fmtPct = (n: number | null | undefined) => n == null ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

  return (
    <ScreenerLayout title="News & Social Screener" subtitle="Find stocks with notable news catalysts and social confirmation/divergence (rule-based)." lastUpdated={lastUpdated} fromCache={fromCache} isLoading={isLoading} onRefresh={() => refreshAll(true)}>
      {isLoading && <Card><CardContent className="py-4"><div className="flex justify-between mb-2 text-sm text-muted-foreground"><span>Analyzing stocks...</span><span>{progress}/{totalStocks}</span></div><Progress value={totalStocks ? (progress / totalStocks) * 100 : 0} className="h-2" /></CardContent></Card>}
      <Card className="border-blue-500/20 bg-blue-500/5"><CardContent className="py-4 text-sm text-muted-foreground"><span className="font-medium text-foreground">Signal note:</span> News is keyword-classified from recent headlines (10 days). Social sentiment comes from the configured edge function when available. Neither is a recommendation; use them as catalyst/focus clues alongside the pattern and forecast signals.</CardContent></Card>
      <Card>
        <CardHeader className="pb-3"><div className="flex items-center gap-2"><Filter className="h-4 w-4 text-muted-foreground" /><CardTitle className="text-base">Filters</CardTitle></div></CardHeader>
        <CardContent><div className="flex flex-wrap gap-4 items-end">
          <div className="space-y-1.5"><label className="text-xs text-muted-foreground">News sentiment</label><Select value={newsFilter} onValueChange={setNewsFilter}><SelectTrigger className="w-32"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="bullish">Bullish</SelectItem><SelectItem value="bearish">Bearish</SelectItem><SelectItem value="neutral">Neutral</SelectItem></SelectContent></Select></div>
          <div className="space-y-1.5"><label className="text-xs text-muted-foreground">Social signal</label><Select value={socialFilter} onValueChange={setSocialFilter}><SelectTrigger className="w-36"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="confirmed">Confirmed</SelectItem><SelectItem value="divergence">Divergence</SelectItem><SelectItem value="neutral">Neutral</SelectItem></SelectContent></Select></div>
          <div className="space-y-1.5"><label className="text-xs text-muted-foreground">Sector</label><Select value={sectorFilter} onValueChange={setSectorFilter}><SelectTrigger className="w-40"><SelectValue /></SelectTrigger><SelectContent>{sectors.map(s => <SelectItem key={s} value={s}>{s === 'all' ? 'All sectors' : s}</SelectItem>)}</SelectContent></Select></div>
          <div className="flex items-center gap-2 pb-2"><Switch id="sim-n" checked={showSimulated} onCheckedChange={setShowSimulated} /><Label htmlFor="sim-n" className="text-xs text-muted-foreground">Show simulated</Label></div>
        </div></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>News & social movers</CardTitle><CardDescription>{filtered.length} stocks. Sorted to surface stronger news skew and catalyst signals.</CardDescription></CardHeader>
        <CardContent><Table>
          <TableHeader><TableRow>
            <TableHead className="cursor-pointer" onClick={() => toggle('symbol')}>Symbol <ArrowUpDown className="inline h-3 w-3" /></TableHead>
            <TableHead className="cursor-pointer" onClick={() => toggle('news')}>News (10d) <ArrowUpDown className="inline h-3 w-3" /></TableHead>
            <TableHead>Social</TableHead>
            <TableHead className="cursor-pointer" onClick={() => toggle('forecast')}>Forecast (30d) <ArrowUpDown className="inline h-3 w-3" /></TableHead>
            <TableHead className="cursor-pointer" onClick={() => toggle('focus')}>Focus <ArrowUpDown className="inline h-3 w-3" /></TableHead>
            <TableHead>Pattern</TableHead>
            <TableHead></TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {isLoading && filtered.length === 0 ? Array.from({ length: 8 }).map((_, i) => (<TableRow key={i}>{Array.from({ length: 7 }).map((__, j) => <TableCell key={j}><Skeleton className="h-5 w-full" /></TableCell>)}</TableRow>))
            : filtered.length === 0 ? <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">No stocks match filters.</TableCell></TableRow>
            : filtered.map(r => {
              const n = r.newsSentiment; const soc = r.socialSentiment; const f = r.forecast;
              return <TableRow key={r.stock.symbol}>
                <TableCell><div className="font-mono font-medium">{r.stock.symbol}</div><div className="text-xs text-muted-foreground max-w-[160px] truncate">{r.stock.name}</div>{r.isSimulated && <Badge variant="outline" className="mt-1 text-[10px] border-amber-500/40 text-amber-400"><FlaskConical className="h-2.5 w-2.5 mr-1" />Simulated</Badge>}</TableCell>
                <TableCell>{n ? <div><Badge className={cn('text-xs', n.overall === 'bullish' && 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', n.overall === 'bearish' && 'bg-red-500/15 text-red-400 border-red-500/30', n.overall === 'neutral' && 'bg-muted text-muted-foreground border-border')}>{n.overall}</Badge><div className="text-[10px] text-muted-foreground mt-0.5">+{n.bullish} / -{n.bearish} / {n.neutral} (total {n.total})</div></div> : <span className="text-xs text-muted-foreground">No news signal</span>}</TableCell>
                <TableCell>{soc ? <div><div className="text-sm capitalize">{soc.sentiment}</div><div className={cn('text-[10px]', soc.confirmation === 'confirmed' ? 'text-emerald-400' : soc.confirmation === 'divergence' ? 'text-yellow-400' : 'text-muted-foreground')}>{soc.confirmation}{soc.source ? ` · ${soc.source}` : ''}</div></div> : <span className="text-xs text-muted-foreground">No social signal</span>}</TableCell>
                <TableCell>{f ? <div><div className={cn('font-medium text-sm', f.direction === 'up' ? 'text-emerald-400' : f.direction === 'down' ? 'text-red-400' : 'text-muted-foreground')}>{fmtPct(f.projectedReturnPct)}</div><div className="text-[10px] text-muted-foreground">{f.direction} · {f.confidence} conf</div></div> : <span className="text-xs text-muted-foreground">{r.isSimulated ? 'Simulated (n/a)' : 'No forecast'}</span>}</TableCell>
                <TableCell><div className="font-medium">{r.focus?.total ?? 0}</div><div className="text-[10px] text-muted-foreground">{r.focus?.label ?? '—'}</div></TableCell>
                <TableCell className={cn('text-sm font-medium', r.combinedSignal?.action === 'BUY' ? 'text-emerald-400' : r.combinedSignal?.action === 'SELL' ? 'text-red-400' : 'text-yellow-400')}>{r.combinedSignal?.action ?? '—'}</TableCell>
                <TableCell><Link to={`/?symbol=${r.stock.symbol}`}><Button variant="ghost" size="sm">Analyze</Button></Link></TableCell>
              </TableRow>;
            })}
          </TableBody>
        </Table></CardContent>
      </Card>
      <PoliticianTrades />
    </ScreenerLayout>
  );
}

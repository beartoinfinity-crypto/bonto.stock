import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, RefreshCw, Database, Zap, Target, LineChart, Newspaper, Gem } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

interface Props {
  title: string;
  subtitle: string;
  lastUpdated: Date | null;
  fromCache: boolean;
  isLoading: boolean;
  onRefresh: () => void;
  children: React.ReactNode;
}

/** Shared progress indicator: one run serves all tabs, so switching tabs never restarts it. */
export function ScreenerProgress({ progress, totalStocks }: { progress: number; totalStocks: number }) {
  return (
    <Card>
      <CardContent className="py-4">
        <div className="flex justify-between mb-2 text-sm text-muted-foreground">
          <span>Refreshing today's screen (one shared run) · {progress}/{totalStocks}</span>
          <span className="hidden sm:inline">Switching tabs keeps this run</span>
        </div>
        <Progress value={totalStocks > 0 ? (progress / totalStocks) * 100 : 0} className="h-2" />
      </CardContent>
    </Card>
  );
}

const TABS = [
  { to: '/screener', label: 'Focus', icon: Target, exact: true },
  { to: '/screener/technical', label: 'Technical', icon: LineChart },
  { to: '/screener/news', label: 'News & Social', icon: Newspaper },
  { to: '/screener/value', label: 'Asymmetric Value', icon: Gem },
];

export function ScreenerLayout({ title, subtitle, lastUpdated, fromCache, isLoading, onRefresh, children }: Props) {
  const { pathname } = useLocation();
  const isActive = (to: string, exact?: boolean) => exact ? pathname === to || pathname === '/screener/focus' : pathname.startsWith(to);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card/50 backdrop-blur-sm sticky top-0 z-50">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <Link to="/">
                <Button variant="ghost" size="icon" aria-label="Back to dashboard">
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </Link>
              <div>
                <h1 className="text-2xl font-bold text-foreground">{title}</h1>
                <p className="text-sm text-muted-foreground">{subtitle}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              {lastUpdated && (
                <div
                  className="flex items-center gap-2 text-xs text-muted-foreground hidden sm:flex"
                  title={fromCache ? "Reusing today's cached screen; click Refresh to recompute." : 'Freshly computed from live data.'}
                >
                  {fromCache ? <Database className="h-3.5 w-3.5" /> : <Zap className="h-3.5 w-3.5" />}
                  <div className="text-right">
                    <div className="font-medium">{fromCache ? 'Cached (today)' : 'Live analysis'}</div>
                    <div>
                      {lastUpdated.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}{' '}
                      {lastUpdated.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                </div>
              )}
              <Button onClick={onRefresh} disabled={isLoading} variant="outline" className="gap-2">
                <RefreshCw className={cn('h-4 w-4', isLoading && 'animate-spin')} />
                Refresh
              </Button>
            </div>
          </div>
          <nav className="mt-4 flex gap-2 overflow-x-auto pb-1" aria-label="Screener views">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = isActive(tab.to, tab.exact);
              return (
                <Link key={tab.to} to={tab.to}>
                  <Button variant={active ? 'default' : 'outline'} size="sm" className="gap-2 whitespace-nowrap">
                    <Icon className="h-4 w-4" />
                    {tab.label}
                  </Button>
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="container mx-auto px-4 py-6 space-y-6">
        {children}
      </main>
      <footer className="border-t border-border mt-12">
        <div className="container mx-auto px-4 py-6">
          <p className="text-sm text-muted-foreground text-center">
            StockPulse Screener · Rule-based signals (pattern + news + forecast). Not investment advice.
          </p>
        </div>
      </footer>
    </div>
  );
}

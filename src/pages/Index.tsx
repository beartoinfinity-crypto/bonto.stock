import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLanguage } from '@/lib/i18n';
import { Header } from '@/components/Header';
import { StockSearch } from '@/components/StockSearch';
import { StockMetrics } from '@/components/StockMetrics';
import { PriceChart } from '@/components/PriceChart';
import { MarketStructure } from '@/components/MarketStructure';
import { ChartAnalyst } from '@/components/ChartAnalyst';
import { TechnicalIndicators } from '@/components/TechnicalIndicators';
import { MultiTimeframeRSI } from '@/components/MultiTimeframeRSI';
import { KDJIndicator } from '@/components/KDJIndicator';
import { SignalPanel } from '@/components/SignalPanel';
import { ForecastSimulator } from '@/components/ForecastSimulator';

import { PutCallRatio } from '@/components/PutCallRatio';
import { TodayActionPlan } from '@/components/TodayActionPlan';
import { SentimentMonitor } from '@/components/SentimentMonitor';
import { LiquidityMonitor } from '@/components/LiquidityMonitor';
import { SocialSentimentCheck } from '@/components/SocialSentimentCheck';
import { BackToTop } from '@/components/BackToTop';
import { useStockData } from '@/hooks/useStockData';
import { useAlerts } from '@/hooks/useAlerts';
import { analyzeMarketConditions } from '@/lib/strategyRecommendation';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertCircle, Wifi, WifiOff, Info, X } from 'lucide-react';
import { popularStocks } from '@/lib/stockData';

const Index = () => {
  const { t } = useLanguage();
  const [searchParams] = useSearchParams();
  const symbolParam = searchParams.get('symbol');
  const [showUnknownAlert, setShowUnknownAlert] = useState(true);
  
  // Strip exchange prefix (e.g. "NASDAQ:AAPL" -> "AAPL") from query
  const cleanSymbol = symbolParam ? symbolParam.split(':').pop()!.toUpperCase() : null;
  const isUnknownSymbol = cleanSymbol ? !popularStocks.find(s => s.symbol.toUpperCase() === cleanSymbol) : false;
  const initialStock = cleanSymbol
    ? popularStocks.find(s => s.symbol.toUpperCase() === cleanSymbol) || { ...popularStocks[0], symbol: cleanSymbol, name: cleanSymbol }
    : popularStocks[0];

  const {
    selectedStock,
    historicalData,
    signals,
    isLoading,
    isRealData,
    error,
    lastUpdated,
    setSelectedStock,
    refetch,
  } = useStockData(initialStock);

  const {
    alerts,
    config: alertConfig,
    unreadCount,
    dismissAlert,
    clearAllAlerts,
    toggleRule,
    updateConfig,
    checkMarketConditions,
    checkStrategySignals,
  } = useAlerts();

  // Check for alerts when data changes
  useEffect(() => {
    if (historicalData.length >= 100 && selectedStock.symbol) {
      try {
        const conditions = analyzeMarketConditions(historicalData);
        checkMarketConditions(conditions, selectedStock.symbol);
      } catch (e) {
        // Not enough data for analysis
      }
    }
  }, [historicalData, selectedStock.symbol, checkMarketConditions]);

  useEffect(() => {
    if (signals.length > 0 && selectedStock.symbol) {
      checkStrategySignals(signals, selectedStock.symbol);
    }
  }, [signals, selectedStock.symbol, checkStrategySignals]);

  const socialAction = useMemo(() => {
    if (historicalData.length < 100) return 'HOLD';
    const cond = analyzeMarketConditions(historicalData);
    const regime = cond.regime;
    if (regime === 'uptrend' || regime === 'strong_uptrend') return 'BUY';
    if (regime === 'downtrend' || regime === 'strong_downtrend') return 'SELL';
    return 'HOLD';
  }, [historicalData]);

  return (
    <div className="min-h-screen bg-background">
      <Header
        alerts={alerts}
        alertConfig={alertConfig}
        unreadCount={unreadCount}
        lastUpdated={lastUpdated}
        onDismissAlert={dismissAlert}
        onClearAllAlerts={clearAllAlerts}
        onToggleAlertRule={toggleRule}
        onUpdateAlertConfig={updateConfig}
      />

      <main className="container mx-auto px-4 py-6">
        {/* Search Bar */}
        <div className="mb-6 flex items-center gap-4">
          <div className="max-w-md flex-1">
            <StockSearch
              selectedStock={selectedStock}
              onSelectStock={setSelectedStock}
            />
          </div>
          <Badge 
            variant={isRealData ? "default" : "secondary"} 
            className="flex items-center gap-1.5"
          >
            {isRealData ? (
              <>
                <Wifi className="h-3 w-3" />
                {t('liveData')}
              </>
            ) : (
              <>
                <WifiOff className="h-3 w-3" />
                {t('simulated')}
              </>
            )}
          </Badge>
          {error && (
            <Badge variant="destructive" className="flex items-center gap-1.5">
              <AlertCircle className="h-3 w-3" />
              {error}
            </Badge>
          )}
        </div>

        {/* Unknown Symbol Fallback Alert */}
        {isUnknownSymbol && showUnknownAlert && (
          <Alert className="mb-6 relative border-amber-500/30 bg-amber-500/10 text-amber-200">
            <Info className="h-4 w-4 text-amber-400" />
            <AlertTitle className="text-amber-100">{t('unknownSymbolTitle')}</AlertTitle>
            <AlertDescription className="text-amber-200/90">
              {t('unknownSymbolMsg').replace('{symbol}', cleanSymbol || '')}
            </AlertDescription>
            <button
              onClick={() => setShowUnknownAlert(false)}
              className="absolute right-3 top-3 text-amber-300/70 hover:text-amber-100 transition-colors"
              aria-label={t('unknownSymbolDismiss')}
            >
              <X className="h-4 w-4" />
            </button>
          </Alert>
        )}

        {isLoading ? (
          <div className="grid grid-cols-12 gap-6">
            <div className="col-span-12 lg:col-span-8 space-y-6">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-96 w-full" />
              <Skeleton className="h-64 w-full" />
            </div>
            <div className="col-span-12 lg:col-span-4 space-y-6">
              <Skeleton className="h-64 w-full" />
              <Skeleton className="h-64 w-full" />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-12 gap-6">
            {/* Left Column - price, structure, indicators */}
            <div className="col-span-12 lg:col-span-8 space-y-6">
              <div className="animate-fade-in">
                <StockMetrics stock={selectedStock} historicalData={historicalData} />
              </div>

              <div className="animate-fade-in" style={{ animationDelay: '0.05s' }}>
                <PriceChart data={historicalData} symbol={selectedStock.symbol} lastUpdated={lastUpdated} onRefresh={refetch} />
              </div>

              {/* Grouped: chart structure + analyst read (same price-structure story) */}
              <section className="animate-fade-in space-y-3" style={{ animationDelay: '0.1s' }}>
                <div>
                  <h2 className="text-sm font-semibold text-foreground">Structure & analysis</h2>
                  <p className="text-xs text-muted-foreground">How price is behaving: support/resistance structure and a rule-based chart read.</p>
                </div>
                <Tabs defaultValue="structure" className="w-full">
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="structure">Market structure</TabsTrigger>
                    <TabsTrigger value="analyst">Analyst read</TabsTrigger>
                  </TabsList>
                  <TabsContent value="structure" className="mt-4">
                    <MarketStructure data={historicalData} symbol={selectedStock.symbol} />
                  </TabsContent>
                  <TabsContent value="analyst" className="mt-4">
                    <ChartAnalyst data={historicalData} symbol={selectedStock.symbol} />
                  </TabsContent>
                </Tabs>
              </section>

              {/* Grouped: momentum/oscillator indicators */}
              <section className="animate-fade-in space-y-3" style={{ animationDelay: '0.15s' }}>
                <div>
                  <h2 className="text-sm font-semibold text-foreground">Momentum indicators</h2>
                  <p className="text-xs text-muted-foreground">Oscillators that measure speed/strength. Use together, not as standalone signals.</p>
                </div>
                <Tabs defaultValue="overview" className="w-full">
                  <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="overview">Overview</TabsTrigger>
                    <TabsTrigger value="rsi">RSI (MTF)</TabsTrigger>
                    <TabsTrigger value="kdj">KDJ</TabsTrigger>
                  </TabsList>
                  <TabsContent value="overview" className="mt-4">
                    <TechnicalIndicators data={historicalData} />
                  </TabsContent>
                  <TabsContent value="rsi" className="mt-4">
                    <MultiTimeframeRSI data={historicalData} />
                  </TabsContent>
                  <TabsContent value="kdj" className="mt-4">
                    <KDJIndicator data={historicalData} />
                  </TabsContent>
                </Tabs>
              </section>

              <div className="animate-fade-in" style={{ animationDelay: '0.2s' }}>
                <ForecastSimulator data={historicalData} symbol={selectedStock.symbol} />
              </div>
            </div>

            {/* Right Column - action, signals, context */}
            <div className="col-span-12 lg:col-span-4 space-y-6">
              <div className="animate-fade-in" style={{ animationDelay: '0.05s' }}>
                <TodayActionPlan data={historicalData} signals={signals} symbol={selectedStock.symbol} currentPrice={selectedStock.price} />
              </div>

              {/* Grouped: trade signals + options positioning */}
              <section className="animate-fade-in space-y-3" style={{ animationDelay: '0.1s' }}>
                <div>
                  <h2 className="text-sm font-semibold text-foreground">Signals & positioning</h2>
                  <p className="text-xs text-muted-foreground">Rule-based trade signals and options positioning context.</p>
                </div>
                <Tabs defaultValue="signals" className="w-full">
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="signals">Trade signals</TabsTrigger>
                    <TabsTrigger value="pcr">Put/Call</TabsTrigger>
                  </TabsList>
                  <TabsContent value="signals" className="mt-4">
                    <SignalPanel signals={signals} />
                  </TabsContent>
                  <TabsContent value="pcr" className="mt-4">
                    <PutCallRatio data={historicalData} symbol={selectedStock.symbol} />
                  </TabsContent>
                </Tabs>
              </section>

              {/* Grouped: sentiment + liquidity context */}
              <section className="animate-fade-in space-y-3" style={{ animationDelay: '0.15s' }}>
                <div>
                  <h2 className="text-sm font-semibold text-foreground">Market context</h2>
                  <p className="text-xs text-muted-foreground">Sentiment and liquidity context behind the move. Supporting signals, not triggers.</p>
                </div>
                <Tabs defaultValue="sentiment" className="w-full">
                  <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="sentiment">Sentiment</TabsTrigger>
                    <TabsTrigger value="social">Social</TabsTrigger>
                    <TabsTrigger value="liquidity">Liquidity</TabsTrigger>
                  </TabsList>
                  <TabsContent value="sentiment" className="mt-4">
                    <SentimentMonitor data={historicalData} />
                  </TabsContent>
                  <TabsContent value="social" className="mt-4">
                    <SocialSentimentCheck
                      symbol={selectedStock.symbol}
                      companyName={selectedStock.name}
                      action={socialAction}
                      changePercent={selectedStock.changePercent}
                    />
                  </TabsContent>
                  <TabsContent value="liquidity" className="mt-4">
                    <LiquidityMonitor data={historicalData} />
                  </TabsContent>
                </Tabs>
              </section>
            </div>
          </div>
        )}



        {/* Footer */}
        <footer className="mt-12 py-6 border-t border-border">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <p>{t('footerCopyright')}</p>
            <p>
              {isRealData ? t('footerDataReal') : t('footerDataSim')}
            </p>
          </div>
        </footer>
      </main>
      <BackToTop />
    </div>
  );
};

export default Index;

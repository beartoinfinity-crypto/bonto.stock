import { ScreenerLayout } from '@/components/ScreenerLayout';
import { AsymmetricValueScreener } from '@/components/AsymmetricValueScreener';
import { useScreenerData } from '@/hooks/useScreenerData';
import { Card, CardContent } from '@/components/ui/card';

export default function ScreenerValue() {
  const { isLoading, refreshAll, lastUpdated, fromCache } = useScreenerData();

  return (
    <ScreenerLayout
      title="Asymmetric Value Screener"
      subtitle="Separate value/insider thesis (SEC Form 4 + NAV/value). Not a short-term trading-pattern signal."
      lastUpdated={lastUpdated}
      fromCache={fromCache}
      isLoading={isLoading}
      onRefresh={() => refreshAll(true)}
    >
      <Card className="border-purple-500/20 bg-purple-500/5">
        <CardContent className="py-4 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Different signal type:</span> This screen ranks longer-horizon asymmetric value setups (insider buying clusters + asset/value discounts). It is intentionally separate from the Focus/Technical/News screens, which rank near-term attention from trading pattern, news, and forecast signals.
        </CardContent>
      </Card>
      <AsymmetricValueScreener />
    </ScreenerLayout>
  );
}

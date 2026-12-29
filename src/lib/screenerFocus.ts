import { StockData, calculateEMA } from './stockData';
import type { StrategyRecommendation, MarketCondition } from './strategyRecommendation';

export interface ForecastSignal {
  horizonDays: number;
  projectedReturnPct: number;
  annualizedVolPct: number;
  direction: 'up' | 'down' | 'flat';
  confidence: 'low' | 'medium' | 'high';
}

export function computeForecastSignal(data: StockData[], horizonDays = 30): ForecastSignal | null {
  if (data.length < 60) return null;
  const recent = data.slice(-252);
  if (recent.length < 30) return null;

  const returns: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const prev = recent[i - 1].close;
    const cur = recent[i].close;
    if (prev > 0 && cur > 0) returns.push(Math.log(cur / prev));
  }
  if (returns.length < 20) return null;

  const avgReturn = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, r) => a + (r - avgReturn) ** 2, 0) / returns.length;
  const dailyVol = Math.sqrt(variance);

  const ema20 = calculateEMA(data, 20);
  const ema50 = calculateEMA(data, 50);
  const lastEma20 = ema20[ema20.length - 1] ?? data[data.length - 1].close;
  const lastEma50 = ema50[ema50.length - 1] ?? data[data.length - 1].close;
  const trendStrength = lastEma50 ? (lastEma20 - lastEma50) / lastEma50 : 0;
  const drift = avgReturn + trendStrength * 0.001;

  const projectedReturnPct = (Math.exp(drift * horizonDays) - 1) * 100;
  const annualizedVolPct = dailyVol * Math.sqrt(252) * 100;

  const direction: ForecastSignal['direction'] =
    projectedReturnPct > 1.5 ? 'up' : projectedReturnPct < -1.5 ? 'down' : 'flat';

  // Confidence based on signal-to-noise: projected move vs expected noise over horizon
  const horizonNoisePct = dailyVol * Math.sqrt(horizonDays) * 100;
  const snr = horizonNoisePct > 0 ? Math.abs(projectedReturnPct) / horizonNoisePct : 0;
  const confidence: ForecastSignal['confidence'] = snr > 0.6 ? 'high' : snr > 0.25 ? 'medium' : 'low';

  return { horizonDays, projectedReturnPct, annualizedVolPct, direction, confidence };
}

export type FocusReasonKind = 'pattern' | 'news' | 'forecast';

export interface FocusReason {
  kind: FocusReasonKind;
  label: string;
  detail: string;
  direction: 'bullish' | 'bearish' | 'neutral';
  points: number;
}

export interface FocusScore {
  total: number; // 0-100
  patternScore: number;
  newsScore: number;
  forecastScore: number;
  confluenceBonus: number;
  direction: 'bullish' | 'bearish' | 'neutral';
  reasons: FocusReason[];
  label: 'High focus' | 'Watch' | 'Low focus';
}

export interface FocusInput {
  combinedSignal: StrategyRecommendation | null;
  marketCondition: MarketCondition | null;
  newsSentiment: { bullish: number; bearish: number; neutral: number; total: number; overall: 'bullish' | 'bearish' | 'neutral' } | null;
  socialSentiment: { sentiment: 'bullish' | 'bearish' | 'neutral'; confirmation: 'confirmed' | 'divergence' | 'neutral' } | null;
  forecast: ForecastSignal | null;
  isSimulated: boolean;
}

function clamp(n: number, min: number, max: number) { return Math.max(min, Math.min(max, n)); }

export function computeFocusScore(input: FocusInput): FocusScore {
  const reasons: FocusReason[] = [];
  let patternScore = 0;
  let newsScore = 0;
  let forecastScore = 0;
  let confluenceBonus = 0;

  const action = input.combinedSignal?.action ?? 'HOLD';
  const confidence = input.combinedSignal?.confidence ?? 0;
  const suitability = input.combinedSignal?.suitability ?? 'poor';
  const mc = input.marketCondition;

  // Pattern / trading signal (0-45)
  if (input.combinedSignal && !input.isSimulated) {
    const actionPts = action === 'HOLD' ? 4 : 14;
    const confPts = (confidence / 100) * 18;
    const suitabilityPts = suitability === 'excellent' ? 10 : suitability === 'good' ? 7 : suitability === 'moderate' ? 4 : 1;
    const regimePts = mc ? (Math.abs(mc.regimeScore) / 100) * 3 : 0;
    patternScore = clamp(Math.round(actionPts + confPts + suitabilityPts + regimePts), 0, 45);

    const regimeText = mc ? mc.regime.replace(/_/g, ' ') : 'unknown regime';
    const dir: FocusReason['direction'] = action === 'BUY' ? 'bullish' : action === 'SELL' ? 'bearish' : 'neutral';
    reasons.push({
      kind: 'pattern',
      label: `Pattern: ${action}`,
      detail: `${action} (${confidence}% confidence, ${suitability}) in ${regimeText}${mc ? `, RSI ${mc.rsiValue}` : ''}.`,
      direction: dir,
      points: patternScore,
    });
  } else if (input.combinedSignal && input.isSimulated) {
    reasons.push({
      kind: 'pattern',
      label: 'Pattern: simulated',
      detail: 'Price/history fell back to simulated data; pattern signal is not reliable for focus ranking.',
      direction: 'neutral',
      points: 0,
    });
  } else {
    reasons.push({
      kind: 'pattern',
      label: 'Pattern: unavailable',
      detail: 'Not enough real price history to compute a trading-pattern signal.',
      direction: 'neutral',
      points: 0,
    });
  }

  // News signal (0-25)
  if (input.newsSentiment && input.newsSentiment.total > 0) {
    const { bullish, bearish, total } = input.newsSentiment;
    const net = bullish - bearish;
    const magnitude = Math.abs(net) / total; // 0..1
    const volumeBoost = clamp(total / 10, 0.3, 1); // more articles = more confidence
    newsScore = clamp(Math.round(magnitude * 20 * volumeBoost + (magnitude > 0.25 ? 5 : 0)), 0, 25);
    const dir: FocusReason['direction'] = net > 0 ? 'bullish' : net < 0 ? 'bearish' : 'neutral';
    reasons.push({
      kind: 'news',
      label: `News: ${input.newsSentiment.overall}`,
      detail: `${bullish} bullish / ${bearish} bearish / ${input.newsSentiment.total - bullish - bearish} neutral headlines (10d).`,
      direction: dir,
      points: newsScore,
    });
  } else {
    reasons.push({
      kind: 'news',
      label: 'News: unavailable',
      detail: 'No recent news sentiment available (edge function unavailable or no articles).',
      direction: 'neutral',
      points: 0,
    });
  }

  // Forecast signal (0-20)
  if (input.forecast && !input.isSimulated) {
    const move = Math.abs(input.forecast.projectedReturnPct);
    const movePts = clamp(move / 8, 0, 1) * 14; // 8% projected move => full move pts
    const confPts = input.forecast.confidence === 'high' ? 6 : input.forecast.confidence === 'medium' ? 3 : 1;
    forecastScore = clamp(Math.round(movePts + confPts), 0, 20);
    const dir: FocusReason['direction'] = input.forecast.direction === 'up' ? 'bullish' : input.forecast.direction === 'down' ? 'bearish' : 'neutral';
    const sign = input.forecast.projectedReturnPct >= 0 ? '+' : '';
    reasons.push({
      kind: 'forecast',
      label: `Forecast: ${input.forecast.direction}`,
      detail: `${sign}${input.forecast.projectedReturnPct.toFixed(2)}% projected over ${input.forecast.horizonDays}d (rule-based trend/vol estimate, ${input.forecast.confidence} confidence).`,
      direction: dir,
      points: forecastScore,
    });
  } else if (input.forecast && input.isSimulated) {
    reasons.push({
      kind: 'forecast',
      label: 'Forecast: simulated',
      detail: 'Forecast is based on simulated history; not used for focus ranking.',
      direction: 'neutral',
      points: 0,
    });
  } else {
    reasons.push({
      kind: 'forecast',
      label: 'Forecast: unavailable',
      detail: 'Not enough history for a forecast signal.',
      direction: 'neutral',
      points: 0,
    });
  }

  // Confluence bonus (0-10): pattern/news/forecast agree directionally
  const dirs = reasons.filter(r => r.points > 0 && r.direction !== 'neutral').map(r => r.direction);
  const bullishCount = dirs.filter(d => d === 'bullish').length;
  const bearishCount = dirs.filter(d => d === 'bearish').length;
  const aligned = Math.max(bullishCount, bearishCount);
  if (aligned >= 3) confluenceBonus = 10;
  else if (aligned === 2) confluenceBonus = 5;

  const direction: FocusScore['direction'] = bullishCount > bearishCount ? 'bullish' : bearishCount > bullishCount ? 'bearish' : 'neutral';
  const total = clamp(patternScore + newsScore + forecastScore + confluenceBonus, 0, 100);
  const label: FocusScore['label'] = total >= 55 ? 'High focus' : total >= 30 ? 'Watch' : 'Low focus';

  return { total, patternScore, newsScore, forecastScore, confluenceBonus, direction, reasons, label };
}

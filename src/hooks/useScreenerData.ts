import { useSyncExternalStore, useEffect } from 'react';
import { edgeFn, isEdgeFnAvailable } from '@/lib/edgeFn';
import { fetchHistoricalData, fetchStockQuote } from '@/lib/stockApi';
import { getStrategyRecommendations, StrategyRecommendation, MarketCondition } from '@/lib/strategyRecommendation';
import { screenerStocks, ScreenerStock } from '@/lib/stockScreener';
import { generateHistoricalData } from '@/lib/stockData';
import { computeForecastSignal, computeFocusScore, type ForecastSignal, type FocusScore } from '@/lib/screenerFocus';
import * as storage from '@/lib/storage';

export interface NewsSentimentSummary {
  bullish: number;
  bearish: number;
  neutral: number;
  total: number;
  overall: 'bullish' | 'bearish' | 'neutral';
}

export interface SocialSentimentSummary {
  sentiment: 'bullish' | 'bearish' | 'neutral';
  confirmation: 'confirmed' | 'divergence' | 'neutral';
  confidence: number;
  themes: string[];
  summary: string;
  source?: 'ai' | 'fallback';
}

export interface ScreenerResult {
  stock: ScreenerStock;
  combinedSignal: StrategyRecommendation | null;
  marketCondition: MarketCondition | null;
  forecast: ForecastSignal | null;
  focus: FocusScore | null;
  isLoading: boolean;
  error: string | null;
  isSimulated: boolean;
  price: number | null;
  change: number | null;
  changePercent: number | null;
  newsSentiment: NewsSentimentSummary | null;
  socialSentiment: SocialSentimentSummary | null;
}

export interface UseScreenerDataResult {
  results: ScreenerResult[];
  isLoading: boolean;
  progress: number;
  totalStocks: number;
  refreshAll: (force?: boolean) => void;
  lastUpdated: Date | null;
  fromCache: boolean;
}

// --- Keyword-based news sentiment ---

const BULLISH_KEYWORDS = [
  'surge', 'surges', 'rally', 'rallies', 'soar', 'soars', 'jump', 'jumps',
  'gain', 'gains', 'rise', 'rises', 'climb', 'climbs', 'bull', 'bullish',
  'upgrade', 'upgrades', 'upside', 'outperform', 'overweight', 'buy',
  'beat', 'beats', 'exceed', 'exceeds', 'strong', 'positive', 'growth',
  'record high', 'breakout', 'momentum', 'optimistic', 'optimism',
  'recovery', 'rebound', 'boost', 'boosts', 'opportunity',
];

const BEARISH_KEYWORDS = [
  'fall', 'falls', 'drop', 'drops', 'decline', 'declines', 'plunge', 'plunges',
  'crash', 'crashes', 'sink', 'sinks', 'tumble', 'tumbles', 'bear', 'bearish',
  'downgrade', 'downgrades', 'downside', 'underperform', 'underweight', 'sell',
  'miss', 'misses', 'weak', 'negative', 'loss', 'losses', 'risk', 'risks',
  'concern', 'concerns', 'warning', 'warns', 'trouble', 'fear', 'fears',
  'recession', 'slowdown', 'cut', 'cuts', 'lower', 'lowers', 'slash',
];

// Circuit breaker: when the edge function rate-limits us, stop hammering it.
let newsBlockedUntil = 0;

function noteNewsBlocked(status: number): void {
  if (status === 429 || status === 503) {
    // Back off for the rest of this run / next few minutes.
    newsBlockedUntil = Math.max(newsBlockedUntil, Date.now() + 5 * 60 * 1000);
  }
}

function isNewsBlocked(): boolean {
  return Date.now() < newsBlockedUntil;
}

function classifyArticle(headline: string, summary: string): 'bullish' | 'bearish' | 'neutral' {
  const text = `${headline} ${summary}`.toLowerCase();
  let bull = 0, bear = 0;
  for (const kw of BULLISH_KEYWORDS) { if (text.includes(kw)) bull++; }
  for (const kw of BEARISH_KEYWORDS) { if (text.includes(kw)) bear++; }
  if (bull === 0 && bear === 0) return 'neutral';
  if (bull > bear) return 'bullish';
  if (bear > bull) return 'bearish';
  return 'neutral';
}

async function fetchNewsSentiment(symbol: string): Promise<NewsSentimentSummary | null> {
  try {
    if (isNewsBlocked() || !(await isEdgeFnAvailable())) return null;
    const { data: articles, error } = await edgeFn<Array<{ headline: string; summary: string; datetime: number }>>(
      `stock-data?symbol=${encodeURIComponent(symbol)}&action=news`,
    );
    if (error) {
      const msg = String((error as { message?: string })?.message ?? error);
      const status = /429/.test(msg) ? 429 : /503/.test(msg) ? 503 : 0;
      if (status) noteNewsBlocked(status);
      return null;
    }
    if (!Array.isArray(articles) || articles.length === 0) return null;

    const tenDaysAgo = Date.now() / 1000 - 10 * 24 * 60 * 60;
    const recent = articles.filter(a => a.datetime >= tenDaysAgo);
    if (recent.length === 0) return null;

    let bullish = 0, bearish = 0, neutral = 0;
    for (const a of recent) {
      const s = classifyArticle(a.headline, a.summary || '');
      if (s === 'bullish') bullish++;
      else if (s === 'bearish') bearish++;
      else neutral++;
    }
    const total = bullish + bearish + neutral;
    const overall: 'bullish' | 'bearish' | 'neutral' =
      bullish > bearish && bullish > neutral ? 'bullish' :
      bearish > bullish && bearish > neutral ? 'bearish' : 'neutral';

    return { bullish, bearish, neutral, total, overall };
  } catch {
    return null;
  }
}

async function fetchSocialSentiment(symbol: string, action: string): Promise<SocialSentimentSummary | null> {
  try {
    if (isNewsBlocked() || !(await isEdgeFnAvailable())) return null;
    const { data, error } = await edgeFn('social-sentiment', { symbol, action });
    if (error || !data?.success || !data?.data) return null;
    return {
      sentiment: data.data.sentiment,
      confirmation: data.data.confirmation,
      confidence: Number(data.data.confidence ?? 0),
      themes: data.data.themes || [],
      summary: data.data.summary || '',
      source: data.data.source,
    };
  } catch {
    return null;
  }
}

// --- Local persistence helpers ---

const SCREENER_CACHE_KEY = 'stockpulse_screener_results_v2';
// Cloud-synced mirror (DOCUMENT_KEYS) of a completed same-day screen, so a
// second browser/device can reuse today's results without re-analyzing 63 stocks.
const SCREENER_CLOUD_KEY = 'stockpulse_screener_results';
const SENTIMENT_CACHE_KEY = 'stockpulse_screener_sentiment_v1';

interface DBSignalData {
  signal: StrategyRecommendation;
  marketCondition?: MarketCondition | null;
  forecast?: ForecastSignal | null;
  isSimulated?: boolean;
  price: number | null;
  change: number | null;
  changePercent: number | null;
  newsSentiment?: NewsSentimentSummary | null;
  socialSentiment?: SocialSentimentSummary | null;
}

interface StoredScreenerData {
  entries: Record<string, DBSignalData>;
  computedAt: string;
}

interface SentimentEntry {
  news: NewsSentimentSummary | null;
  social: SocialSentimentSummary | null;
}

interface StoredSentiment {
  dateKey: string;
  entries: Record<string, SentimentEntry>;
}

function localDateKey(d = new Date()): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function loadSentiment(symbol: string): SentimentEntry | null {
  try {
    const raw = storage.getItem(SENTIMENT_CACHE_KEY);
    if (!raw) return null;
    const stored: StoredSentiment = JSON.parse(raw);
    if (stored.dateKey !== localDateKey()) return null;
    return stored.entries?.[symbol] ?? null;
  } catch {
    return null;
  }
}

function saveSentiment(symbol: string, entry: SentimentEntry): void {
  try {
    const raw = storage.getItem(SENTIMENT_CACHE_KEY);
    let stored: StoredSentiment = { dateKey: localDateKey(), entries: {} };
    if (raw) {
      const parsed: StoredSentiment = JSON.parse(raw);
      if (parsed?.dateKey === localDateKey() && parsed.entries) stored = parsed;
    }
    stored.entries[symbol] = entry;
    storage.setItem(SENTIMENT_CACHE_KEY, JSON.stringify(stored));
  } catch { /* quota — sentiment reuse is best-effort */ }
}

function attachFocus(row: Omit<ScreenerResult, 'focus'>): ScreenerResult {
  const focus = computeFocusScore({
    combinedSignal: row.combinedSignal,
    marketCondition: row.marketCondition,
    newsSentiment: row.newsSentiment,
    socialSentiment: row.socialSentiment,
    forecast: row.forecast,
    isSimulated: row.isSimulated,
  });
  return { ...row, focus };
}

/** Same local calendar day — daily bars and the 10-day news window don't change
 * within a day, so a completed screen can be reused across tabs and reloads. */
export function isSameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}

function readStoredEntries(key = SCREENER_CACHE_KEY): StoredScreenerData | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const stored: StoredScreenerData = JSON.parse(raw);
    if (!stored.entries || Object.keys(stored.entries).length === 0) return null;
    return stored;
  } catch {
    return null;
  }
}

function rowFromStored(stock: ScreenerStock, row: DBSignalData): ScreenerResult {
  return attachFocus({
    stock,
    combinedSignal: row.signal || (row as unknown as StrategyRecommendation),
    marketCondition: row.marketCondition ?? null,
    forecast: row.forecast ?? null,
    isLoading: false,
    error: null,
    isSimulated: row.isSimulated ?? false,
    price: row.price ?? null,
    change: row.change ?? null,
    changePercent: row.changePercent ?? null,
    newsSentiment: row.newsSentiment ?? null,
    socialSentiment: row.socialSentiment ?? null,
  });
}

function cacheToResults(stored: StoredScreenerData | null): { results: ScreenerResult[]; computedAt: Date; complete: boolean } | null {
  if (!stored) return null;
  const results: ScreenerResult[] = [];
  for (const stock of screenerStocks) {
    const row = stored.entries[stock.symbol];
    if (row) results.push(rowFromStored(stock, row));
  }
  if (results.length === 0) return null;
  return {
    results,
    computedAt: new Date(stored.computedAt),
    complete: results.length === screenerStocks.length,
  };
}

function loadFromCache(): { results: ScreenerResult[]; computedAt: Date; complete: boolean } | null {
  const local = cacheToResults(readStoredEntries(SCREENER_CACHE_KEY));
  if (local?.complete) return local;
  // Cloud-hydrated copy from another browser/device (see SCREENER_CLOUD_KEY).
  const cloud = cacheToResults(readStoredEntries(SCREENER_CLOUD_KEY));
  if (cloud && cloud.computedAt.getTime() > (local?.computedAt.getTime() ?? 0)) return cloud;
  return local;
}

/** Merge completed rows into the local cache so a partial run survives a reload
 * or tab switch. On a completed run, also mirror once to the cloud-synced key. */
function saveToCache(results: ScreenerResult[], mirrorToCloud = false): void {
  try {
    const entries: Record<string, DBSignalData> = { ...(readStoredEntries()?.entries ?? {}) };
    for (const r of results) {
      if (r.combinedSignal && !r.isLoading) {
        entries[r.stock.symbol] = {
          signal: r.combinedSignal,
          marketCondition: r.marketCondition,
          forecast: r.forecast,
          isSimulated: r.isSimulated,
          price: r.price,
          change: r.change,
          changePercent: r.changePercent,
          newsSentiment: r.newsSentiment,
          socialSentiment: r.socialSentiment,
        };
      }
    }
    if (Object.keys(entries).length === 0) return;
    const data: StoredScreenerData = { entries, computedAt: new Date().toISOString() };
    storage.setItem(SCREENER_CACHE_KEY, JSON.stringify(data));
    if (mirrorToCloud && results.every(r => !r.isLoading)) {
      storage.setItem(SCREENER_CLOUD_KEY, JSON.stringify(data));
    }
  } catch (e) {
    console.warn('Failed to save screener results to cache:', e);
  }
}

// --- Shared store: one analysis run across all /screener/* tabs ---

interface ScreenerStoreState {
  results: ScreenerResult[];
  isLoading: boolean;
  progress: number;
  lastUpdated: Date | null;
  fromCache: boolean;
}

let snapshot: ScreenerStoreState = {
  results: [],
  isLoading: true,
  progress: 0,
  lastUpdated: null,
  fromCache: false,
};
const listeners = new Set<() => void>();
let activeRun: Promise<void> | null = null;

function setState(patch: Partial<ScreenerStoreState>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot(): ScreenerStoreState {
  return snapshot;
}

async function analyzeStock(stock: ScreenerStock): Promise<ScreenerResult> {
  try {
    const cachedSentiment = loadSentiment(stock.symbol);
    const [quoteResult, histResult, freshNews] = await Promise.all([
      fetchStockQuote(stock.symbol),
      fetchHistoricalData(stock.symbol),
      cachedSentiment ? Promise.resolve(null) : fetchNewsSentiment(stock.symbol),
    ]);
    const newsSentiment = cachedSentiment ? cachedSentiment.news : freshNews;

    const price = quoteResult.data?.price ?? null;
    const change = quoteResult.data?.change ?? null;
    const changePercent = quoteResult.data?.changePercent ?? null;

    let dataToAnalyze = histResult.data;
    let isSimulated = !histResult.isRealData;

    if (histResult.error || !histResult.data || histResult.data.length < 100) {
      const basePrice = price || (100 + Math.random() * 400);
      dataToAnalyze = generateHistoricalData(basePrice);
      isSimulated = true;
    }

    const recommendations = getStrategyRecommendations(dataToAnalyze);
    const combinedSignal = recommendations.recommendations.find(r => r.strategy === 'Combined Signal') || null;
    const marketCondition = recommendations.marketCondition ?? null;
    const forecast = isSimulated ? null : computeForecastSignal(dataToAnalyze, 30);

    const action = combinedSignal?.action || 'HOLD';
    let socialSentiment = cachedSentiment?.social ?? null;
    if (!cachedSentiment) {
      // Best-effort and bounded: social is a secondary hint, never block the scan.
      socialSentiment = await Promise.race([
        fetchSocialSentiment(stock.symbol, action),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 4000)),
      ]);
      saveSentiment(stock.symbol, { news: newsSentiment, social: socialSentiment });
    }

    return attachFocus({
      stock, combinedSignal, marketCondition, forecast, isLoading: false, error: null, isSimulated,
      price, change, changePercent, newsSentiment, socialSentiment,
    });
  } catch {
    const basePrice = 100 + Math.random() * 400;
    const simulatedData = generateHistoricalData(basePrice);
    const recommendations = getStrategyRecommendations(simulatedData);
    const combinedSignal = recommendations.recommendations.find(r => r.strategy === 'Combined Signal') || null;
    return attachFocus({
      stock, combinedSignal, marketCondition: recommendations.marketCondition ?? null, forecast: null,
      isLoading: false, error: null, isSimulated: true,
      price: null, change: null, changePercent: null, newsSentiment: null, socialSentiment: null,
    });
  }
}

function ensureLoaded(force = false): Promise<void> {
  // Already running (e.g. user switched tabs or StrictMode double-effect):
  // reuse the in-flight run instead of starting a duplicate analysis.
  if (activeRun) return activeRun;

  const cached = force ? null : loadFromCache();
  const sameDay = cached && isSameLocalDay(cached.computedAt, new Date());
  if (cached?.complete && sameDay) {
    setState({
      results: cached.results,
      isLoading: false,
      progress: screenerStocks.length,
      lastUpdated: cached.computedAt,
      fromCache: true,
    });
    return Promise.resolve();
  }

  // Yesterday's rows can't be partly reused — a new day needs a full re-run.
  // Same-day partial runs resume from the entries already computed.
  const cachedBySymbol = new Map((sameDay ? cached?.results ?? [] : []).map(r => [r.stock.symbol, r]));
  const updatedResults: ScreenerResult[] = screenerStocks.map(stock => cachedBySymbol.get(stock.symbol) ?? {
    stock, combinedSignal: null, marketCondition: null, forecast: null, focus: null,
    isLoading: true, error: null, isSimulated: false,
    price: null, change: null, changePercent: null, newsSentiment: null, socialSentiment: null,
  });
  const doneCount = updatedResults.filter(r => !r.isLoading).length;

  setState({
    results: [...updatedResults],
    isLoading: true,
    progress: doneCount,
    fromCache: doneCount > 0,
  });

  activeRun = (async () => {
    const batchSize = 6;
    for (let i = 0; i < screenerStocks.length; i += batchSize) {
      const batch = screenerStocks.slice(i, i + batchSize);
      const pending = batch
        .map((stock, idx) => ({ stock, idx: i + idx }))
        .filter(({ idx }) => updatedResults[idx].isLoading);
      if (pending.length > 0) {
        const batchResults = await Promise.all(pending.map(({ stock }) => analyzeStock(stock)));
        batchResults.forEach((result, idx) => { updatedResults[pending[idx].idx] = result; });
        saveToCache(updatedResults);
      }
      setState({
        results: [...updatedResults],
        progress: Math.min(i + batchSize, screenerStocks.length),
      });
      if (i + batchSize < screenerStocks.length) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    saveToCache(updatedResults, true);
    setState({ isLoading: false, lastUpdated: new Date(), fromCache: false });
  })().finally(() => { activeRun = null; });

  return activeRun;
}

// --- Hook ---

export function useScreenerData(): UseScreenerDataResult {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => { void ensureLoaded(false); }, []);

  return {
    results: state.results,
    isLoading: state.isLoading,
    progress: state.progress,
    totalStocks: screenerStocks.length,
    refreshAll: (force = true) => { void ensureLoaded(force); },
    lastUpdated: state.lastUpdated,
    fromCache: state.fromCache,
  };
}

import { Stock, StockData, popularStocks, generateHistoricalData } from './stockData';
import { getQuote, putQuote, getHistorical, putHistorical, getHistoricalDump, getMeta, putMeta, isDailyBarSeriesFresh, type CachedQuote } from './localDb';

export interface FetchResult<T> {
  data: T | null;
  error: string | null;
  isRealData: boolean;
  fromCache?: boolean;
}

// ─── CORS proxy (browser only — adds CORS headers to any URL) ─────

const SERVER_PROXY = (url: string) => `/api/proxy?url=${encodeURIComponent(url)}`;

const CORS_PROXIES = [
  (url: string) => `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
  (url: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
];

async function proxyFetch(url: string, timeoutMs = 10000, headers?: Record<string, string>): Promise<Response> {
  // 1. Server-side proxy (primary — no CORS restrictions)
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(SERVER_PROXY(url), { signal: ctrl.signal, headers });
    clearTimeout(timer);
    if (res.ok) return res;
  } catch { /* server proxy unavailable — try fallbacks */ }

  // 2. Try direct (works for same-origin or non-CORS URLs)
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal, headers });
    clearTimeout(timer);
    if (res.ok) return res;
  } catch { /* CORS blocked */ }

  // 3. Third-party CORS proxies (legacy fallback)
  for (const proxy of CORS_PROXIES) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(proxy(url), { signal: ctrl.signal, headers });
      clearTimeout(timer);
      if (res.ok) return res;
    } catch { continue; }
  }

  throw new Error('All fetch methods failed');
}

async function fetchJson(url: string, timeoutMs = 10000, headers?: Record<string, string>): Promise<any> {
  const res = await proxyFetch(url, timeoutMs, headers);
  return await res.json();
}

// ─── Yahoo crumb (session auth for v7/v10 APIs) ────────────────────

let yahooCrumb: string | null = null;
let yahooCrumbExpiry = 0;

/** Reset cached crumb — for testing only */
export function resetYahooCrumb() {
  yahooCrumb = null;
  yahooCrumbExpiry = 0;
}

async function getYahooCrumb(): Promise<string | null> {
  if (yahooCrumb && Date.now() < yahooCrumbExpiry) return yahooCrumb;
  try {
    // Use server-side crumb endpoint (cookies work from server, not browser)
    const res = await fetch('/api/yahoo/crumb');
    if (res.ok) {
      const data = await res.json();
      const crumb = data?.crumb;
      if (crumb && crumb.length > 2) {
        yahooCrumb = crumb;
        yahooCrumbExpiry = Date.now() + 30 * 60 * 1000;
        console.log('[YahooCrumb] Got crumb via server:', crumb.substring(0, 6) + '...');
        return yahooCrumb;
      }
    }
    console.warn('[YahooCrumb] Server crumb endpoint failed, status:', res.status);
  } catch (e) {
    console.warn('[YahooCrumb] Error fetching crumb from server:', e);
  }
  return null;
}

// ─── Quote providers ───────────────────────────────────────────────

function formatMarketCap(raw: number | undefined): string {
  if (!raw || raw <= 0) return 'N/A';
  if (raw >= 1e12) return (raw / 1e12).toFixed(1).replace(/\.0$/, '') + 'T';
  if (raw >= 1e9) return (raw / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (raw >= 1e6) return (raw / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  return raw.toLocaleString();
}

// Curated offline fundamentals (sector / market cap / P/E / name) for the
// tracked universe. Used as a reliable fallback whenever the live Yahoo
// quoteSummary endpoint is unreachable, so the UI never shows Unknown/N/A.
function localFundamentals(symbol: string): { sector: string; marketCap: string; pe: number; name: string | undefined } {
  const s = popularStocks.find(p => p.symbol.toUpperCase() === symbol.toUpperCase());
  return {
    sector: s?.sector ?? 'Unknown',
    marketCap: s?.marketCap ?? 'N/A',
    pe: s?.pe ?? 0,
    name: s?.name,
  };
}

export interface QuoteSummaryResult {
  pe: number;
  marketCap: string;
  sector: string;
  name?: string;
  week52High?: number;
  week52Low?: number;
  volume?: number;
  avgVolume10Day?: number;
}

/** Parse a v10 quoteSummary payload (summaryDetail + assetProfile + price modules). */
function parseQuoteSummary(data: unknown): QuoteSummaryResult | null {
  const result = (data as { quoteSummary?: { result?: unknown[] } })?.quoteSummary?.result?.[0] as
    | {
        summaryDetail?: {
          trailingPE?: { raw?: number }; marketCap?: { raw?: number }; volume?: { raw?: number };
          fiftyTwoWeekHigh?: { raw?: number }; fiftyTwoWeekLow?: { raw?: number };
          averageDailyVolume10Day?: { raw?: number };
        };
        assetProfile?: { sector?: string };
        price?: {
          longName?: string; shortName?: string;
          regularMarketVolume?: { raw?: number };
        };
      }
    | undefined;
  const detail = result?.summaryDetail;
  const profile = result?.assetProfile;
  const price = result?.price;
  if (!detail && !profile && !price) return null;
  return {
    pe: typeof detail?.trailingPE?.raw === 'number' ? detail.trailingPE.raw : 0,
    marketCap: formatMarketCap(detail?.marketCap?.raw),
    sector: (profile?.sector as string) || 'Unknown',
    name: price?.longName || price?.shortName || undefined,
    week52High: typeof detail?.fiftyTwoWeekHigh?.raw === 'number' ? detail.fiftyTwoWeekHigh.raw : undefined,
    week52Low: typeof detail?.fiftyTwoWeekLow?.raw === 'number' ? detail.fiftyTwoWeekLow.raw : undefined,
    volume: typeof price?.regularMarketVolume?.raw === 'number' ? price.regularMarketVolume.raw
      : (typeof detail?.volume?.raw === 'number' ? detail.volume.raw : undefined),
    avgVolume10Day: typeof detail?.averageDailyVolume10Day?.raw === 'number' ? detail.averageDailyVolume10Day.raw : undefined,
  };
}

async function fetchQuoteSummary(symbol: string, preferredHost?: string): Promise<QuoteSummaryResult | null> {
  const MODULES = 'summaryDetail,assetProfile,price';
  // Primary: server-side quoteSummary proxy. Yahoo crumbs are session-bound
  // (they only authorize calls carrying the same session cookie that minted
  // them), so the browser can never call v10 directly — the server keeps the
  // cookie+crumb pair and runs the call for us.
  try {
    const res = await fetch(`/api/yahoo/quote-summary?symbol=${encodeURIComponent(symbol)}&modules=${MODULES}`);
    if (res.ok) {
      const parsed = parseQuoteSummary(await res.json());
      if (parsed) {
        console.log(`[quoteSummary] ${symbol}: server proxy success`, parsed);
        return parsed;
      }
    }
  } catch { /* fall through to direct calls */ }

  const hosts = preferredHost
    ? [preferredHost, ...['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'].filter(h => h !== preferredHost)]
    : ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
  const crumb = await getYahooCrumb();

  // Try v10/quoteSummary with crumb
  if (crumb) {
    for (const host of hosts) {
      try {
        const url = `${host}/v10/finance/quoteSummary/${symbol}?modules=${MODULES}&crumb=${encodeURIComponent(crumb)}`;
        const parsed = parseQuoteSummary(await fetchJson(url, 8000, { 'User-Agent': 'Mozilla/5.0' }));
        if (parsed) {
          console.log(`[quoteSummary] ${symbol}: v10+crumb success from ${host}`, parsed);
          return parsed;
        }
      } catch { continue; }
    }
  }

  // Fallback: try v10 without crumb (may work through CORS proxies)
  for (const host of hosts) {
    try {
      const parsed = parseQuoteSummary(await fetchJson(
        `${host}/v10/finance/quoteSummary/${symbol}?modules=${MODULES}`,
        8000,
        { 'User-Agent': 'Mozilla/5.0' },
      ));
      if (parsed) {
        console.log(`[quoteSummary] ${symbol}: v10 no-crumb success from ${host}`, parsed);
        return parsed;
      }
    } catch { continue; }
  }
  return null;
}

async function quoteFromYahoo(symbol: string): Promise<Stock | null> {
  const hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
  for (const host of hosts) {
    try {
      const data = await fetchJson(
        `${host}/v8/finance/chart/${symbol}?range=1mo&interval=1d`,
        10000,
        { 'User-Agent': 'Mozilla/5.0' },
      );
      const result = data?.chart?.result?.[0];
      const meta = result?.meta;
      const price = meta?.regularMarketPrice;
      if (!price) continue;
      // Compute change from the actual chart candles (most reliable)
      const closes: number[] = (result?.indicators?.quote?.[0]?.close || []).filter(
        (v: number | null) => typeof v === 'number' && v > 0,
      );
      const prevClose = closes.length >= 2 ? closes[closes.length - 2] : (meta?.previousClose ?? price);
      const volumes: number[] = (result?.indicators?.quote?.[0]?.volume || []).filter(
        (v: number | null) => typeof v === 'number',
      );
      const avgVol = volumes.length
        ? volumes.slice(-10).reduce((a, b) => a + b, 0) / Math.min(10, volumes.length)
        : meta?.regularMarketVolume || 0;
      // Fetch P/E and market cap from quoteSummary — pass same host to avoid extra failures
      const summary = await fetchQuoteSummary(symbol, host).catch((e) => {
        console.warn(`[quoteSummary] ${symbol} failed on ${host}:`, e);
        return null;
      });
      const local = localFundamentals(symbol);
      return {
        symbol,
        name: meta?.longName || meta?.shortName || local.name || symbol,
        sector: summary?.sector ?? local.sector,
        price,
        change: price - prevClose,
        changePercent: prevClose ? ((price - prevClose) / prevClose) * 100 : 0,
        volume: Math.round(avgVol),
        marketCap: summary?.marketCap ?? local.marketCap,
        pe: summary?.pe ?? local.pe,
        week52High: meta?.fiftyTwoWeekHigh || 0,
        week52Low: meta?.fiftyTwoWeekLow || 0,
      };
    } catch { continue; }
  }
  return null;
}

async function quoteFromStooq(symbol: string): Promise<Stock | null> {
  try {
    const res = await proxyFetch(
      `https://stooq.com/q/l/?s=${symbol.toLowerCase()}.us&f=sd2t2ohlcvn&h&e=csv`,
      10000,
    );
    const csv = await res.text();
    const lines = csv.trim().split('\n');
    if (lines.length < 2) return null;
    const cols = lines[1].split(',');
    const close = parseFloat(cols[6]);
    const volume = parseInt(cols[7], 10) || 0;
    if (!close || Number.isNaN(close)) return null;

    // Stooq doesn't provide previous close — fetch last 5 days to find it
    let prevClose = 0;
    try {
      const histRes = await proxyFetch(
        `https://stooq.com/q/d/l/?s=${symbol.toLowerCase()}.us&i=d`,
        10000,
      );
      const histCsv = await histRes.text();
      const histLines = histCsv.trim().split('\n');
      // Take the last 2 closes (last is today, second-to-last is previous close)
      const closes: number[] = [];
      for (const line of histLines.slice(1)) {
        const parts = line.split(',');
        const c = parseFloat(parts[4]);
        if (!Number.isNaN(c) && c > 0) closes.push(c);
      }
      if (closes.length >= 2) {
        prevClose = closes[closes.length - 2];
      }
    } catch { /* fall back to open-based calculation below */ }

    const change = prevClose > 0 ? close - prevClose : 0;
    const changePercent = prevClose > 0 ? ((close - prevClose) / prevClose) * 100 : 0;

    // Fetch P/E and market cap from Yahoo quoteSummary (non-blocking — fall back to curated local data)
    const summary = await fetchQuoteSummary(symbol).catch(() => null);
    const local = localFundamentals(symbol);

    return {
      symbol,
      name: (cols[8] || symbol).trim() || local.name || symbol,
      sector: summary?.sector ?? local.sector,
      price: close,
      change,
      changePercent,
      volume,
      marketCap: summary?.marketCap ?? local.marketCap,
      pe: summary?.pe ?? local.pe,
      week52High: 0,
      week52Low: 0,
    };
  } catch { return null; }
}

// ─── Historical candle providers ───────────────────────────────────

async function historyFromYahoo(symbol: string): Promise<StockData[] | null> {
  const hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
  for (const host of hosts) {
    try {
      const data = await fetchJson(
        `${host}/v8/finance/chart/${symbol}?range=10y&interval=1d`,
        15000,
        { 'User-Agent': 'Mozilla/5.0' },
      );
      const result = data?.chart?.result?.[0];
      const stamps: number[] = result?.timestamp || [];
      const q = result?.indicators?.quote?.[0];
      if (!stamps.length || !q) continue;
      const out: StockData[] = [];
      for (let i = 0; i < stamps.length; i++) {
        const close = q.close?.[i];
        if (typeof close !== 'number') continue;
        out.push({
          date: new Date(stamps[i] * 1000).toISOString().slice(0, 10),
          open: q.open?.[i] ?? close,
          high: q.high?.[i] ?? close,
          low: q.low?.[i] ?? close,
          close,
          volume: q.volume?.[i] ?? 0,
        });
      }
      if (out.length) return out;
    } catch { continue; }
  }
  return null;
}

async function historyFromStooq(symbol: string): Promise<StockData[] | null> {
  try {
    const res = await proxyFetch(
      `https://stooq.com/q/d/l/?s=${symbol.toLowerCase()}.us&i=d`,
      15000,
    );
    const csv = await res.text();
    const lines = csv.trim().split('\n');
    if (lines.length < 3) return null;
    const out: StockData[] = [];
    for (const line of lines.slice(1)) {
      const [date, open, high, low, close, volume] = line.split(',');
      const c = parseFloat(close);
      if (!c || Number.isNaN(c)) continue;
      out.push({
        date,
        open: parseFloat(open) || c,
        high: parseFloat(high) || c,
        low: parseFloat(low) || c,
        close: c,
        volume: parseInt(volume, 10) || 0,
      });
    }
    return out.length ? out : null;
  } catch { return null; }
}

// ─── Public API ────────────────────────────────────────────────────

/**
 * Finnhub quote provider for fresh (uncached) lookups. Uses the keys saved on
 * the Settings page (both api_key and api_key_2) via the /api/finnhub/quote
 * proxy, which rotates over the server env keys and any `tokens`. Fast for the
 * Master Matrix page which re-quotes many symbols that have no local cache yet.
 */
async function quoteFromFinnhub(symbol: string): Promise<Stock | null> {
  const keys = getConfiguredFinnhubKeys();
  const tokens = keys.length ? `&tokens=${encodeURIComponent(keys.join(','))}` : '';
  const res = await fetch(`/api/finnhub/quote?symbol=${encodeURIComponent(symbol)}${tokens}`);
  if (!res.ok) return null;
  const wrapped: { finnhubStatus?: number; body?: string } = await res.json().catch(() => ({}));
  let data: { c?: number; d?: number; dp?: number; pc?: number } | null = null;
  try {
    data = wrapped.body ? JSON.parse(wrapped.body) : null;
  } catch { /* not JSON */ }
  const price = data && typeof data.c === 'number' ? data.c : null;
  if (!price || price <= 0) return null;
  const prevClose = typeof data.pc === 'number' && data.pc > 0 ? data.pc : price;
  const local = localFundamentals(symbol);
  const change = typeof data.d === 'number' ? data.d : price - prevClose;
  const changePercent = typeof data.dp === 'number' ? data.dp : (prevClose ? ((price - prevClose) / prevClose) * 100 : 0);
  // Live fundamentals for symbols outside the curated list (e.g. BE) —
  // curated fallback covers the rest.
  let pe = local.pe;
  let marketCap = local.marketCap;
  let sector = local.sector;
  let name = local.name || symbol;
  let week52High = 0;
  let week52Low = 0;
  let volume = 0;
  if (local.sector === 'Unknown') {
    try {
      const summary = await fetchQuoteSummary(symbol);
      if (summary) {
        pe = summary.pe || pe;
        marketCap = summary.marketCap !== 'N/A' ? summary.marketCap : marketCap;
        sector = summary.sector !== 'Unknown' ? summary.sector : sector;
        name = summary.name || name;
        week52High = summary.week52High ?? week52High;
        week52Low = summary.week52Low ?? week52Low;
        volume = summary.volume ?? volume;
      }
    } catch { /* keep curated fallback */ }
  }
  return {
    symbol,
    name,
    sector,
    price,
    change,
    changePercent,
    volume,
    marketCap,
    pe,
    week52High,
    week52Low,
  };
}

export async function fetchStockQuote(symbol: string, forceRefresh = false): Promise<FetchResult<Stock>> {
  if (!forceRefresh) {
    const cached = await getQuote(symbol);
    if (cached) {
      // Self-heal stale/blank fields. Curated data covers the tracked
      // universe; for non-curated symbols (e.g. BE) a blank cached row gets
      // one live quoteSummary attempt (server proxy) to fill the gaps.
      const local = localFundamentals(symbol);
      const curatedBlank = local.sector === 'Unknown';
      let merged: Stock = {
        ...cached,
        sector: cached.sector && cached.sector !== 'Unknown' ? cached.sector : local.sector,
        marketCap: cached.marketCap && cached.marketCap !== 'N/A' ? cached.marketCap : local.marketCap,
        pe: cached.pe && cached.pe > 0 ? cached.pe : local.pe,
        name: cached.name && cached.name !== 'Unknown' && cached.name !== symbol ? cached.name : (local.name ?? cached.name),
        week52High: cached.week52High || 0,
        week52Low: cached.week52Low || 0,
      };
      const needsLive = curatedBlank
        && ((merged.sector === 'Unknown' || (merged.marketCap === 'N/A' && merged.pe <= 0)) || (!merged.week52High && !merged.week52Low));
      if (needsLive) {
        try {
          const summary = await fetchQuoteSummary(symbol);
          if (summary) {
            merged = {
              ...merged,
              name: merged.name === symbol ? (summary.name ?? merged.name) : merged.name,
              sector: summary.sector !== 'Unknown' ? summary.sector : merged.sector,
              marketCap: summary.marketCap !== 'N/A' ? summary.marketCap : merged.marketCap,
              pe: summary.pe > 0 ? summary.pe : merged.pe,
              week52High: summary.week52High ?? merged.week52High,
              week52Low: summary.week52Low ?? merged.week52Low,
              volume: summary.volume ?? merged.volume,
            };
            // persist the healed quote so later loads skip this work
            await putQuote(merged as CachedQuote);
          }
        } catch { /* serve curated/blank values */ }
      }
      return { data: merged, error: null, isRealData: true, fromCache: true };
    }
  }

  const providers: Array<{ name: string; run: () => Promise<Stock | null> }> = [
    { name: 'finnhub', run: () => quoteFromFinnhub(symbol) },
    { name: 'yahoo', run: () => quoteFromYahoo(symbol) },
    { name: 'stooq', run: () => quoteFromStooq(symbol) },
  ];

  for (const provider of providers) {
    try {
      const result = await provider.run();
      if (result && result.price > 0) {
        await putQuote(result as CachedQuote);
        return { data: result, error: null, isRealData: true, fromCache: false };
      }
    } catch { continue; }
  }

  const mockStock = popularStocks.find(s => s.symbol.toUpperCase() === symbol.toUpperCase());
  if (mockStock) {
    return {
      data: mockStock,
      error: 'Live quote unavailable; showing curated fallback profile (not a live quote).',
      isRealData: false,
      fromCache: false,
    };
  }

  return {
    data: {
      symbol: symbol.toUpperCase(),
      name: symbol.toUpperCase(),
      sector: 'Unknown',
      price: 0,
      change: 0,
      changePercent: 0,
      volume: 0,
      marketCap: 'N/A',
      pe: 0,
      week52High: 0,
      week52Low: 0,
    },
    error: 'All providers unavailable and no curated fallback exists for this symbol.',
    isRealData: false,
    fromCache: false,
  };
}

export async function fetchHistoricalData(symbol: string, forceRefresh = false): Promise<FetchResult<StockData[]>> {
  if (!forceRefresh) {
    const cached = await getHistorical(symbol);
    if (cached) {
      return { data: cached as StockData[], error: null, isRealData: true, fromCache: true };
    }
  }

  const providers: Array<{ name: string; run: () => Promise<StockData[] | null> }> = [
    { name: 'yahoo', run: () => historyFromYahoo(symbol) },
    { name: 'stooq', run: () => historyFromStooq(symbol) },
  ];

  for (const provider of providers) {
    try {
      const rows = await provider.run();
      if (rows && rows.length > 0) {
        await putHistorical(symbol, rows as unknown as Record<string, unknown>[]);
        return { data: rows, error: null, isRealData: true, fromCache: false };
      }
    } catch { continue; }
  }

  // Live providers blocked — fall back to the nightly-synced Supabase bars
  // (stock_historical, refreshed by the server-side sync-stock-data jobs).
  // A fresher cloud series also wins over a stale SQLite cache below.
  try {
    const cloudBars = await (await import('./supabaseHistory')).fetchStoredHistoryForSymbol(symbol);
    if (cloudBars.length > 0) {
      await putHistorical(symbol, cloudBars as unknown as Record<string, unknown>[]);
      const lastBarDate = cloudBars[cloudBars.length - 1].date;
      return {
        data: cloudBars,
        error: isDailyBarSeriesFresh(lastBarDate) ? null : `Cloud bars end ${lastBarDate} (stale)`,
        isRealData: true,
        fromCache: false,
      };
    }
  } catch { /* cloud unavailable — keep falling back */ }

  // Stale SQLite cache is still better than synthetic bars (real OHLCV,
  // tactical signals stay computable) — read it raw, bypassing the
  // freshness gate via the dump API.
  try {
    const raw = await getHistoricalDump(symbol);
    if (raw && raw.length > 0) {
      return { data: raw as StockData[], error: `Cached bars end ${raw[raw.length - 1].date}`, isRealData: true, fromCache: true };
    }
  } catch { /* no cache at all */ }

  const mockStock = popularStocks.find(s => s.symbol.toUpperCase() === symbol.toUpperCase());
  const basePrice = mockStock?.price && mockStock.price > 0 ? mockStock.price : 100;
  return {
    data: generateHistoricalData(basePrice),
    error: mockStock
      ? 'Live history unavailable; showing simulated history based on curated fallback price.'
      : 'All providers unavailable; showing simulated history (not real data).',
    isRealData: false,
    fromCache: false,
  };
}

// ─── Earnings surprises (PEAD input) ──────────────────────────────────

/**
 * Compute an EPS surprise % from a quarterly actual-minus-estimate pair.
 * Yahoo's quarterly `surprise`/`surprisePercent` fields are frequently blank,
 * so the surprise is derived from actual and estimate, falling back to Yahoo's
 * own numbers when present.
 */
interface YahooEarningsRow {
  date?: unknown;
  actual?: { raw?: number } | number;
  estimate?: { raw?: number } | number;
}

function rowNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object' && typeof (value as { raw?: unknown }).raw === 'number') {
    return (value as { raw: number }).raw;
  }
  return null;
}

function computeSurprisePair(q: YahooEarningsRow): { actual: number | null; estimate: number | null; surprise: number | null; surprisePercent: number | null } {
  const actual = rowNumber(q.actual);
  const estimate = rowNumber(q.estimate);
  if (actual == null || estimate == null) {
    return { actual, estimate, surprise: null, surprisePercent: null };
  }
  const surprise = Math.round((actual - estimate) * 100) / 100;
  const surprisePercent = estimate !== 0 ? Math.round((surprise / Math.abs(estimate)) * 10_000) / 100 : null;
  return { actual, estimate, surprise, surprisePercent };
}

export interface EarningsSurpriseRow {
  period: string;
  date: string;
  actual: number | null;
  estimate: number | null;
  surprise: number | null;
  surprisePercent: number | null;
}

/**
 * Fetch recent quarterly earnings actuals vs estimates for a symbol via the
 * Yahoo quoteSummary `earnings` module (allows `earningsHistory` for a deeper
 * panel). Returns rows ordered by quarter ascending. Null if the provider is
 * unreachable.
 */
export async function fetchEarningsSurprises(symbol: string): Promise<EarningsSurpriseRow[] | null> {
  const crumb = await getYahooCrumb();
  const hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
  for (const host of hosts) {
    try {
      // The quoteSummary `earnings` module is 401-protected and needs a crumb,
      // exactly like `summaryDetail`/`assetProfile`. Build it the same way.
      const url = `${host}/v10/finance/quoteSummary/${encodeURIComponent(symbol.toUpperCase())}?modules=earnings&crumb=${encodeURIComponent(crumb ?? '')}`;
      const data = await fetchJson(url, 8000, { 'User-Agent': 'Mozilla/5.0' });
      const quarterly = data?.quoteSummary?.result?.[0]?.earnings?.earningsChart?.quarterly;
      if (!Array.isArray(quarterly) || quarterly.length === 0) continue;
      const rows: EarningsSurpriseRow[] = quarterly.map((q: YahooEarningsRow) => {
        const pair = computeSurprisePair(q);
        return {
          period: typeof q?.date === 'string' ? q.date : '',
          date: typeof q?.date === 'string' ? parseQuarterLabelToISO(q.date) : '',
          actual: pair.actual,
          estimate: pair.estimate,
          surprise: pair.surprise,
          surprisePercent: pair.surprisePercent,
        };
      });
      return rows;
    } catch { continue; }
  }
  return null;
}

const EARNINGS_CACHE_KEY = (symbol: string) => `pead::${symbol.toUpperCase()}`;
const EARNINGS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h — quarterly actuals are stable between reports

interface FinnhubEarningsRow {
  symbol: string;
  quarter: number;
  year: number;
  actual: number;
  estimate: number;
  surprise: number;
  surprisePercent: number;
}

/**
 * Reads the Finnhub API key(s) the user saved on the Settings page
 * (`stockpulse_api_config` in localStorage). The proxy tries these client keys
 * in addition to the server env keys, and rotates on rate-limit/access errors.
 */
function getConfiguredFinnhubKeys(): string[] {
  try {
    const cfg = JSON.parse(localStorage.getItem('stockpulse_api_config') || '{}');
    const f = (cfg && cfg.finnhub) || {};
    return [f.api_key, f.api_key_2].filter(
      (k): k is string => typeof k === 'string' && k.trim().length > 0,
    );
  } catch {
    return [];
  }
}

/**
 * Backup earnings-surprise source via the Finnhub server proxy. Sends any
 * user-configured keys as `tokens` so the proxy can rotate between them; parses
 * the proxy's wrapped `{finnhubStatus, body}` payload and maps the rows onto
 * the shared EarningsSurpriseRow shape.
 */
export async function fetchFinnhubEarningsSurprises(symbol: string): Promise<EarningsSurpriseRow[] | null> {
  const upper = symbol.toUpperCase();
  const keys = getConfiguredFinnhubKeys();
  const tokens = keys.length ? `&tokens=${encodeURIComponent(keys.join(','))}` : '';
  const res = await fetch(`/api/finnhub/earnings-surprises?symbol=${encodeURIComponent(upper)}${tokens}`);
  if (!res.ok) return null;
  const wrapped: { finnhubStatus?: number; body?: string } = await res.json().catch(() => ({}));
  let data: unknown;
  try {
    data = wrapped.body ? JSON.parse(wrapped.body) : null;
  } catch {
    return null;
  }
  if (!Array.isArray(data) || data.length === 0) return null;

  const rows: EarningsSurpriseRow[] = (data as FinnhubEarningsRow[])
    .map((r) => {
      const period = `${r.quarter}Q${r.year}`;
      const surprise = Number.isFinite(r.surprise) ? Math.round(r.surprise * 100) / 100 : null;
      const surprisePercent = Number.isFinite(r.surprisePercent) ? Math.round(r.surprisePercent * 100) / 100 : null;
      return {
        period,
        date: parseQuarterLabelToISO(period),
        actual: Number.isFinite(r.actual) ? r.actual : null,
        estimate: Number.isFinite(r.estimate) ? r.estimate : null,
        surprise,
        surprisePercent,
      };
    })
    .filter((r) => r.actual !== null && r.estimate !== null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return rows.length > 0 ? rows : null;
}

/**
 * Cached earnings surprises for the PEAD page. Hits the local sql.js metadata
 * store first (24h TTL), then tries Yahoo, Finnhub, and the keyless
 * stockanalysis.com source in order, caching whatever succeeds so /hedge-fund
 * doesn't hammer providers.
 */
export async function getEarningsSurprises(symbol: string): Promise<EarningsSurpriseRow[] | null> {
  const cached = await getMeta(EARNINGS_CACHE_KEY(symbol), EARNINGS_CACHE_TTL_MS);
  if (Array.isArray(cached)) return cached as EarningsSurpriseRow[];

  let rows = await fetchEarningsSurprises(symbol);
  if (!rows || rows.length === 0) {
    rows = await fetchFinnhubEarningsSurprises(symbol);
  }
  if (!rows || rows.length === 0) {
    rows = await fetchStockAnalysisEarnings(symbol);
  }

  if (rows && rows.length > 0) {
    await putMeta(EARNINGS_CACHE_KEY(symbol), rows);
  }
  return rows;
}

interface StockAnalysisEarningsEntry {
  date: string;
  year?: number;
  period?: string;
  eps_est: number | null;
  eps_actual: number | null;
  eps_surprise: number | null;
  eps_surprise_percent: number | null;
  confirmed?: boolean;
}

function monthToQuarter(dateIso: string): number | null {
  const d = new Date(dateIso);
  const m = d.getUTCMonth() + 1;
  if (Number.isNaN(m)) return null;
  return Math.ceil(m / 3);
}

/**
 * Keyless earnings-surprise fallback via stockanalysis.com (proxied server-side
 * as /api/earnings/stockanalysis). Works without any API key, so the PEAD page
 * still gets BEAT/MISS history even when Yahoo's crumb and Finnhub keys are
 * blocked or rate-limited.
 */
export async function fetchStockAnalysisEarnings(symbol: string): Promise<EarningsSurpriseRow[] | null> {
  const upper = symbol.toUpperCase().replace(/[^A-Z0-9.-]/g, '');
  const res = await fetch(`/api/earnings/stockanalysis?symbol=${encodeURIComponent(upper)}`);
  if (!res.ok) return null;
  const wrapped: { status?: number; body?: string } = await res.json().catch(() => ({}));
  let payload: unknown;
  try {
    payload = wrapped.body ? JSON.parse(wrapped.body) : null;
  } catch {
    return null;
  }
  const arr = payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
    ? ((payload as { data: StockAnalysisEarningsEntry[] }).data)
    : null;
  if (!arr || arr.length === 0) return null;

  const rows: EarningsSurpriseRow[] = [];
  for (const e of arr) {
    if (!e || e.confirmed !== true || e.eps_actual == null || e.eps_est == null) continue;
    const q = monthToQuarter(e.date);
    if (!q) continue;
    const year = new Date(e.date).getUTCFullYear();
    if (!Number.isFinite(year)) continue;
    const period = `${q}Q${year}`;
    const surprise = Number.isFinite(e.eps_surprise as number) ? Math.round((e.eps_surprise as number) * 100) / 100 : null;
    const surprisePercent = Number.isFinite(e.eps_surprise_percent as number) ? Math.round((e.eps_surprise_percent as number) * 10000) / 100 : null;
    rows.push({
      period,
      date: parseQuarterLabelToISO(period),
      actual: e.eps_actual,
      estimate: e.eps_est,
      surprise,
      surprisePercent,
    });
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return rows.length > 0 ? rows : null;
}

/** Convert a Yahoo quarter label like "1Q2024" into an ISO end-of-quarter date string. */
function parseQuarterLabelToISO(period: string): string {
  const qEnd: Record<number, string> = { 1: '-03-31', 2: '-06-30', 3: '-09-30', 4: '-12-31' };
  const m = /(?:(\d)[Qq]|Q[Qq]?(\d))\s*[-/]?\s*(20\d\d)/.exec(period.trim());
  const qNum = m ? Number(m[1] ?? m[2]) : NaN;
  const year = m ? Number(m[3]) : NaN;
  if (!Number.isFinite(qNum) || qNum < 1 || qNum > 4 || !Number.isFinite(year) || !qEnd[qNum]) return '';
  return `${year}${qEnd[qNum]}`;
}

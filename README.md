# Dan's StockPulse

Stock analysis dashboard with cloud-first storage. Runs in the browser; deploys to Vercel (Express server). (Testing)

> **Education only. Not financial advice.**

## Quick Start

```bash
npm install
npm run dev        # → http://localhost:8080
npm run build      # production build → dist/
npm run test       # vitest
npm start          # serve dist/ via Express
```

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Vite + TypeScript + React 18 |
| UI | shadcn/ui (Radix) + Tailwind CSS |
| Charts | Recharts |
| Data Fetching | TanStack React Query |
| Local DB | sql.js (WASM SQLite) — IndexedDB / File System API persistence |
| Cloud DB | Supabase (PostgreSQL) — primary source of truth |
| Cron | **Supabase Edge Functions + pg_cron** (server-side, 24/7) for data production; browser scheduler keeps only local maintenance |
| Server | Express (`index.js`) — serves dist/ + server-side proxy |
| Deploy | Vercel (auto-deploy on push to main) |

## Pages

| Route | Page | Description |
|-------|------|-------------|
| `/` | Dashboard | Price charts, signals, sentiment, action plan. **Phones (<768px viewport) auto-redirect to `/m`** unless the user chose the full site (remembered flag) |
| `/m` | Mobile hub | Touch-optimized entry: symbol search + popular list. Detail at `/m/:symbol` (sticky price summary, scrub-to-inspect chart, key stats, news) |
| `/risk` | Portfolio Risk | Holdings beta/correlation/volatility, drawdown, sector concentration, stress scenario, growth-of-100 chart |
| `/commodities` | Commodities | 30 live futures (energy, metals, grains, softs, livestock) with industry exposure map |
| `/book` | Desk Book | Hand-kept position book: lots, weighted-average cost, mark-to-market P&L |
| `/flow` | Options Flow | Real CBOE delayed option tape — put/call, OI walls, max pain, expected move, unusual activity, full chain |
| `/funds` | 13F Funds | Institutional portfolios from SEC EDGAR — holdings, % of portfolio, quarter-over-quarter deltas |
| `/macro` | Macro Board | 12 FRED series (rates, labor, prices, credit) with latest, YoY change, and windowed charts |
| `/smart-money` | Smart Money Screener | Choose a universe (curated 41, S&P 500, NASDAQ-100, or the ~501-symbol union) scored 0–100 from four live signals: SEC Form 4 insider buys, 13F famous-manager holdings, congress trades, short-interest squeeze pressure — sortable columns (score, insider $, 13F, congress, short, price, Δ%) and a clickable top-score card |
| `/analysis` | Analysis Hub | One shared symbol + verdict-first summary with tabs: Masters (`?tab=masters`), Agent report (`?tab=agents`), Tactical replay (`?tab=tactical`), Universe matrix (`?tab=matrix`); `?symbol=NVDA` selects the ticker. Old URLs `/tactical`, `/masters`, `/trading-agents`, `/masters-matrix` redirect here (preserving query params) |
| `/screener` | Screener — Focus | Stocks needing attention from pattern, news, or forecast signals (`/screener/focus`) |
| `/screener/technical` | Screener — Technical | Batch technical pattern screen |
| `/screener/news` | Screener — News | News-driven signal screen |
| `/screener/value` | Screener — Value | Asymmetric Value Screener |
| `/masters-matrix/:symbol` | Stock History | Per-stock daily 12-master history, with past-year backfill |
| `/ledger` | Simulated Traders | Seven personas trade the shared S&P 500 / NASDAQ-100 universe daily (server-simulated at each session's official close); cloud viewer with run-status badge + Re-run session; accumulated Decisions + All Transactions with filter bar, live stats, pagination |
| `/api-settings` | API Settings | Third-party provider API-key entry |
| `/settings` | Settings | Auth, watchlist, DB export/import, cloud sync |
| `/admin` | Admin | Browser cron job management (local maintenance only, password-protected) |

## Architecture

See [`docs/CODEBASE.md`](docs/CODEBASE.md) for file-by-file docs, architecture diagrams, data flow, storage hierarchy, signal engine, and all component details.

## License

MIT

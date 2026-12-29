import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import Index from "./pages/Index";
import ScreenerFocus from "./pages/ScreenerFocus";
import ScreenerTechnical from "./pages/ScreenerTechnical";
import ScreenerNews from "./pages/ScreenerNews";
import ScreenerValue from "./pages/ScreenerValue";
import Analysis from "./pages/Analysis";
import StockHistory from "./pages/StockHistory";
import TradeLedger from "./pages/TradeLedger";
import NotFound from "./pages/NotFound";
import Settings from "./pages/Settings";
import ApiSettings from "./pages/ApiSettings";
import Admin from "./pages/Admin";
import MobileStock from "./pages/MobileStock";
import PortfolioRisk from "./pages/PortfolioRisk";
import Commodities from "./pages/Commodities";
import DeskBook from "./pages/DeskBook";
import OptionsFlow from "./pages/OptionsFlow";
import Funds from "./pages/Funds";
import Macro from "./pages/Macro";
import SmartMoneyScreener from "./pages/SmartMoneyScreener";
import { purgeExpired } from "@/lib/localDb";
import { startScheduler } from "@/lib/localCron";
import { fetchRemoteSyncConfig, getClient, pullAll } from "@/lib/supabaseDb";
import { mobileRedirectTarget } from "@/lib/siteMode";
import { LegacyAnalysisRedirect } from "@/lib/analysisRoutes";
import { LanguageProvider } from "@/lib/i18n";

// Purge expired SQLite entries on startup
purgeExpired().then(n => { if (n > 0) console.log(`[LocalDB] Purged ${n} expired entries`); });

// Start local cron scheduler
startScheduler();

// Cloud-first hydration: Supabase is the primary store — refresh the local
// mirror (localStorage + SQLite) from the cloud shortly after boot. Await the
// server-managed sync config first, so even a browser that never had per-browser
// Settings input still hydrates once SUPABASE_URL/ANON_KEY are set on Vercel.
setTimeout(async () => {
  await fetchRemoteSyncConfig();
  if (!getClient()) return;
  pullAll()
    .then(n => {
      if (n > 0) {
        console.log(`[SupabaseSync] Hydrated ${n} keys from cloud on boot`);
        window.dispatchEvent(new Event('stockpulse-sync'));
        window.dispatchEvent(new Event('stockpulse-politician-sync'));
      } else {
        console.log('[SupabaseSync] Boot hydration: cloud empty or unchanged');
      }
    })
    .catch(e => console.warn('[SupabaseSync] Boot hydration failed:', e));
}, 4000);

const queryClient = new QueryClient();

// On phones (viewport < 768px) the dashboard root bounces to the mobile view.
// The full-site choice is remembered (see siteMode.ts), so users who opted for
// the full dashboard are left alone.
const IndexRoute = () => {
  const { search } = useLocation();
  const navigate = useNavigate();
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const target = mobileRedirectTarget(search);
    if (target) navigate(target, { replace: true });
    else setChecked(true);
  }, [search, navigate]);

  if (!checked) return null;
  return <Index />;
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <LanguageProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<IndexRoute />} />
            <Route path="/screener" element={<ScreenerFocus />} />
            <Route path="/screener/focus" element={<ScreenerFocus />} />
            <Route path="/screener/technical" element={<ScreenerTechnical />} />
            <Route path="/screener/news" element={<ScreenerNews />} />
            <Route path="/screener/value" element={<ScreenerValue />} />
            <Route path="/analysis" element={<Analysis />} />
            <Route path="/tactical" element={<LegacyAnalysisRedirect tab="tactical" />} />
            <Route path="/masters" element={<LegacyAnalysisRedirect tab="masters" />} />
            <Route path="/trading-agents" element={<LegacyAnalysisRedirect tab="agents" />} />
            <Route path="/masters-matrix" element={<LegacyAnalysisRedirect tab="matrix" />} />
            <Route path="/masters-matrix/:symbol" element={<StockHistory />} />
            <Route path="/ledger" element={<TradeLedger />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/api-settings" element={<ApiSettings />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/m" element={<MobileStock />} />
            <Route path="/m/:symbol" element={<MobileStock />} />
            <Route path="/risk" element={<PortfolioRisk />} />
            <Route path="/commodities" element={<Commodities />} />
            <Route path="/book" element={<DeskBook />} />
            <Route path="/flow" element={<OptionsFlow />} />
            <Route path="/funds" element={<Funds />} />
            <Route path="/macro" element={<Macro />} />
            <Route path="/smart-money" element={<SmartMoneyScreener />} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </LanguageProvider>
  </QueryClientProvider>
);

export default App;

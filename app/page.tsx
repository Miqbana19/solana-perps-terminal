"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import PerpsPanel from "@/components/PerpsPanel";
import PredictPanel from "@/components/PredictPanel";
import PortfolioPanel from "@/components/PortfolioPanel";
import InsightsPanel from "@/components/InsightsPanel";
import ScreenerPanel from "@/components/ScreenerPanel";
import WalletBar from "@/components/WalletBar";
import { SolanaProvider } from "@/lib/solana-client";
import type { PerpRow } from "@/lib/phoenix";
import {
  listPredictMarkets,
  readOnlyClient,
  distributedTokens,
  type PredictMarket,
} from "@/lib/predict";
import { buildInsights, type Insight } from "@/lib/insights";

type Tab = "perps" | "predict" | "portfolio" | "signals" | "screener";

const TABS: { id: Tab; label: string }[] = [
  { id: "perps", label: "Perps" },
  { id: "predict", label: "Prediction Markets" },
  { id: "screener", label: "Screener" },
  { id: "portfolio", label: "Portfolio" },
  { id: "signals", label: "Signals" },
];

function Terminal() {
  const [tab, setTab] = useState<Tab>("perps");
  const [rows, setRows] = useState<PerpRow[]>([]);
  const [rowsErr, setRowsErr] = useState<string | null>(null);
  const [marks, setMarks] = useState<Record<string, number>>({});
  const [predictMarkets, setPredictMarkets] = useState<PredictMarket[]>([]);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  const loadRows = useCallback(async () => {
    try {
      const res = await fetch("/api/phoenix/markets");
      if (!res.ok) throw new Error(`Phoenix ${res.status}`);
      const d = (await res.json()) as { rows: PerpRow[]; updatedAt: number };
      setRows(d.rows);
      setUpdatedAt(d.updatedAt);
      setRowsErr(null);
    } catch (e) {
      setRowsErr(e instanceof Error ? e.message : "Phoenix unavailable");
    }
  }, []);

  useEffect(() => {
    loadRows();
    const t = setInterval(loadRows, 15000);
    return () => clearInterval(t);
  }, [loadRows]);

  // Fetch prediction markets at the app level (not only when the Predict tab
  // is open) so Portfolio + Signals always have live pm-AMM data.
  const loadPredict = useCallback(async () => {
    try {
      const { markets } = await listPredictMarkets(readOnlyClient());
      setPredictMarkets(markets);
    } catch {
      // PredictPanel shows its own error state; the parent keeps stale data.
    }
  }, []);

  useEffect(() => {
    loadPredict();
    const t = setInterval(loadPredict, 60000);
    return () => clearInterval(t);
  }, [loadPredict]);

  const onMarkets = useCallback((m: PredictMarket[]) => setPredictMarkets(m), []);
  const onMarks = useCallback((m: Record<string, number>) => setMarks(m), []);

  const insights: Insight[] = useMemo(() => {
    const pm = predictMarkets.map((m) => ({
      pda: m.pda.toBase58(),
      marketId: m.marketId,
      name: m.name,
      price: m.price,
      secondsLeft: m.secondsLeft,
      expired: m.expired,
      resolved: m.resolved,
      winner: m.winner,
      distributed: distributedTokens(m),
    }));
    return buildInsights(rows, pm);
  }, [rows, predictMarkets]);

  return (
    <div className="min-h-screen bg-black text-zinc-100">
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-black/90 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 py-3 flex flex-wrap items-center gap-3">
          <div>
            <h1 className="text-lg font-bold leading-none">
              Perp<span className="text-emerald-400">Predict</span>{" "}
              <span className="text-xs font-normal text-zinc-400">Solana terminal</span>
            </h1>
            <p className="text-xs text-zinc-500 mt-1">
              Phoenix perps + pm-AMM prediction markets, one dashboard
            </p>
          </div>
          <nav className="ml-auto flex gap-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                  tab === t.id ? "bg-white text-black" : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
                }`}
              >
                {t.label}
                {t.id === "signals" && insights.length > 0 && (
                  <span className="ml-1 rounded-full bg-rose-500 px-1.5 text-[10px] text-white">
                    {insights.length}
                  </span>
                )}
              </button>
            ))}
          </nav>
          <WalletBar />
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-4">
        {rowsErr && (
          <div className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">
            Phoenix data: {rowsErr} — retrying every 15s.
          </div>
        )}
        {updatedAt && (
          <p className="mb-3 text-xs text-zinc-500">
            Phoenix data updated {new Date(updatedAt).toLocaleTimeString()} · refreshes every 15s ·
            perps are paper-traded (mainnet program), prediction markets trade live on devnet.
          </p>
        )}

        {tab === "perps" && <PerpsPanel rows={rows} marks={marks} onMarks={onMarks} />}
        {tab === "predict" && <PredictPanel onMarkets={onMarkets} />}
        {tab === "screener" && <ScreenerPanel />}
        {tab === "portfolio" && <PortfolioPanel marks={marks} predictMarkets={predictMarkets} />}
        {tab === "signals" && <InsightsPanel insights={insights} />}
      </main>

      <footer className="mx-auto max-w-7xl px-4 pb-6 text-xs text-zinc-600 leading-relaxed">
        Built for the Solana Perps + Prediction Markets Hackathon (Dec 2026). Perps data: Phoenix
        (mainnet, read-only). Prediction markets: PREDICT pm-AMM on devnet — program{" "}
        <span className="font-mono">GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y</span>. Paper
        trading uses virtual money; prediction-market trades use free devnet test mUSDC. Screener
        data by{" "}
        <a className="underline" href="https://www.coingecko.com/" target="_blank" rel="noreferrer">
          CoinGecko
        </a>{" "}
        (Long Tail hackathon entry, Dec 2026). Not financial advice.
      </footer>
    </div>
  );
}

export default function Home() {
  return (
    <SolanaProvider>
      <Terminal />
    </SolanaProvider>
  );
}

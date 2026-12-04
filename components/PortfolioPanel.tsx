"use client";

import { useEffect, useState } from "react";
import { loadPaper, unrealizedPnl, paperEquity, PAPER_START_BALANCE, type PaperState } from "@/lib/paper";
import type { PredictMarket } from "@/lib/predict";

function fmt(n: number, dp = 2): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

export default function PortfolioPanel({
  marks,
  predictMarkets,
}: {
  marks: Record<string, number>;
  predictMarkets: PredictMarket[];
}) {
  const [paper, setPaper] = useState<PaperState>({
    balance: PAPER_START_BALANCE,
    positions: [],
    history: [],
  });

  useEffect(() => {
    setPaper(loadPaper());
    const t = setInterval(() => setPaper(loadPaper()), 5000);
    return () => clearInterval(t);
  }, []);

  const open = paper.positions.filter((p) => p.status === "open");
  const closed = paper.positions.filter((p) => p.status === "closed");
  const equity = paperEquity(paper, marks);
  const totalRealized = closed.reduce((a, p) => a + (p.pnl ?? 0), 0);
  const totalUnrealized = open.reduce((a, p) => a + unrealizedPnl(p, marks[p.symbol] ?? p.entryPrice), 0);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
        <h2 className="font-semibold">Perps paper account</h2>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-zinc-900 p-3">
            <div className="text-xs text-zinc-500">Equity</div>
            <div className="font-mono font-bold text-lg">${fmt(equity)}</div>
          </div>
          <div className="rounded-lg bg-zinc-900 p-3">
            <div className="text-xs text-zinc-500">Unrealized</div>
            <div className={`font-mono font-bold text-lg ${totalUnrealized >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              {totalUnrealized >= 0 ? "+" : ""}${fmt(totalUnrealized)}
            </div>
          </div>
          <div className="rounded-lg bg-zinc-900 p-3">
            <div className="text-xs text-zinc-500">Realized</div>
            <div className={`font-mono font-bold text-lg ${totalRealized >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              {totalRealized >= 0 ? "+" : ""}${fmt(totalRealized)}
            </div>
          </div>
        </div>
        <div className="mt-4">
          <h3 className="text-sm font-semibold text-zinc-300">Open positions ({open.length})</h3>
          {open.length === 0 && <p className="text-sm text-zinc-500 mt-1">No open paper positions. Open one from the Perps tab.</p>}
          <div className="mt-2 space-y-2">
            {open.map((p) => {
              const m = marks[p.symbol] ?? p.entryPrice;
              const pnl = unrealizedPnl(p, m);
              return (
                <div key={p.id} className="flex justify-between rounded-lg bg-zinc-900 px-3 py-2 text-sm">
                  <span>
                    <span className="font-semibold">{p.side.toUpperCase()} {p.symbol} {p.leverage}x</span>
                    <span className="text-zinc-500"> · ${fmt(p.sizeUsd)} @ ${fmt(p.entryPrice)}</span>
                  </span>
                  <span className={`font-mono font-semibold ${pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {pnl >= 0 ? "+" : ""}${fmt(pnl)}
                  </span>
                </div>
              );
            })}
          </div>
          {closed.length > 0 && (
            <>
              <h3 className="text-sm font-semibold text-zinc-300 mt-4">Closed ({closed.length})</h3>
              <div className="mt-2 space-y-2">
                {closed.slice(-5).reverse().map((p) => (
                  <div key={p.id} className="flex justify-between rounded-lg bg-zinc-900/60 px-3 py-2 text-sm">
                    <span>
                      <span className="font-semibold">{p.side.toUpperCase()} {p.symbol} {p.leverage}x</span>
                      <span className="text-zinc-500"> · ${fmt(p.entryPrice)} → ${fmt(p.exitPrice ?? 0)}</span>
                    </span>
                    <span className={`font-mono font-semibold ${(p.pnl ?? 0) >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      {(p.pnl ?? 0) >= 0 ? "+" : ""}${fmt(p.pnl ?? 0)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
        <h2 className="font-semibold">Prediction markets (devnet)</h2>
        <p className="text-xs text-zinc-400 mt-1">
          Live pm-AMM markets. Your YES/NO balances live in the burner wallet — see the Prediction Markets tab to trade or claim.
        </p>
        <div className="mt-3 space-y-2">
          {predictMarkets.slice(0, 8).map((m) => (
            <div key={m.marketId} className="flex justify-between gap-3 rounded-lg bg-zinc-900 px-3 py-2 text-sm">
              <span className="truncate">{m.name}</span>
              <span className="shrink-0 font-mono">
                <span className="text-emerald-300">YES {(m.price * 100).toFixed(0)}%</span>
                {" · "}
                <span className="text-rose-300">NO {((1 - m.price) * 100).toFixed(0)}%</span>
              </span>
            </div>
          ))}
          {predictMarkets.length === 0 && (
            <p className="text-sm text-zinc-500">No live markets right now.</p>
          )}
        </div>
        <div className="mt-4 rounded-lg bg-zinc-900 p-3 text-xs text-zinc-400 leading-relaxed">
          <span className="font-semibold text-zinc-200">How the two halves fit:</span> perps are
          paper-traded against live Phoenix prices (mainnet program, real money required), while
          prediction markets trade for real on devnet pm-AMM with free test mUSDC. One dashboard,
          one portfolio view, one set of signals.
        </div>
      </div>
    </div>
  );
}

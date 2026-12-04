"use client";

import { useEffect, useMemo, useState } from "react";
import type { PerpRow, PhoenixOrderbook, PhoenixCandle, PhoenixStats } from "@/lib/phoenix";
import {
  loadPaper,
  openPaperPosition,
  closePaperPosition,
  unrealizedPnl,
  paperEquity,
  bookSkew,
  PAPER_START_BALANCE,
  resetPaper,
  type PaperState,
  type PaperSide,
} from "@/lib/paper";

function fmt(n: number, dp = 2): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
function fmtUsd(n: number): string {
  if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (Math.abs(n) >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

interface MarketDetail {
  book: PhoenixOrderbook;
  candles: PhoenixCandle[];
  stats: PhoenixStats;
}

export default function PerpsPanel({
  rows,
  marks,
  onMarks,
}: {
  rows: PerpRow[];
  marks: Record<string, number>;
  onMarks: (m: Record<string, number>) => void;
}) {
  const [selected, setSelected] = useState<string>("SOL");
  const [detail, setDetail] = useState<MarketDetail | null>(null);
  const [detailErr, setDetailErr] = useState<string | null>(null);
  const [paper, setPaper] = useState<PaperState>({
    balance: PAPER_START_BALANCE,
    positions: [],
    history: [],
  });
  // Load persisted paper state after mount so server and client render the
  // same HTML on first pass (no hydration mismatch).
  useEffect(() => {
    setPaper(loadPaper());
  }, []);
  const [side, setSide] = useState<PaperSide>("long");
  const [sizeUsd, setSizeUsd] = useState("100");
  const [leverage, setLeverage] = useState(5);
  const [tradeErr, setTradeErr] = useState<string | null>(null);
  const [tradeMsg, setTradeMsg] = useState<string | null>(null);

  const row = useMemo(() => rows.find((r) => r.symbol === selected) ?? rows[0], [rows, selected]);
  const mark = row ? marks[row.symbol] ?? row.markPrice : 0;

  // Push latest marks up so the portfolio can value paper positions.
  useEffect(() => {
    if (rows.length) {
      const m: Record<string, number> = {};
      for (const r of rows) m[r.symbol] = r.markPrice;
      onMarks(m);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  // Load orderbook + candles + stats for the selected market.
  useEffect(() => {
    if (!row) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/phoenix/market?symbol=${row.symbol}`);
        if (!res.ok) throw new Error(`Phoenix ${res.status}`);
        const d = (await res.json()) as MarketDetail;
        if (!cancelled) {
          setDetail(d);
          setDetailErr(null);
        }
      } catch (e) {
        if (!cancelled) setDetailErr(e instanceof Error ? e.message : "load failed");
      }
    };
    load();
    const t = setInterval(load, 15000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [row?.symbol]);

  const equity = paperEquity(paper, marks);
  const openPositions = paper.positions.filter((p) => p.status === "open");
  const skew = detail ? bookSkew(detail.book.bids, detail.book.asks) : 0;

  const doTrade = () => {
    if (!row) return;
    setTradeErr(null);
    setTradeMsg(null);
    const size = Number(sizeUsd);
    if (!Number.isFinite(size) || size <= 0) {
      setTradeErr("Enter a size in USD");
      return;
    }
    try {
      const next = openPaperPosition(paper, row.symbol, side, mark, size, leverage);
      setPaper(next);
      setTradeMsg(
        `Opened ${side.toUpperCase()} ${row.symbol} $${size} @ ${leverage}x — margin $${fmt(size / leverage)}. Paper only, no real money.`,
      );
    } catch (e) {
      setTradeErr(e instanceof Error ? e.message : "trade failed");
    }
  };

  const doClose = (id: string) => {
    const next = closePaperPosition(paper, id, marks[paper.positions.find((p) => p.id === id)?.symbol ?? ""] ?? 0);
    setPaper(next);
  };

  const crypto = rows.filter((r) => r.assetClass === "crypto");
  const rwa = rows.filter((r) => r.assetClass !== "crypto");

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      {/* Markets table */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
          <h2 className="font-semibold">Phoenix perps — live data · paper trading only</h2>
          <span className="text-xs text-zinc-400">
            {crypto.length} crypto · {rwa.length} equities &amp; commodities
          </span>
        </div>
        <p className="px-4 py-2 text-xs text-zinc-500 border-b border-zinc-800">
          Phoenix perps runs on mainnet only (no devnet market), so orders here are simulated
          against live Phoenix prices — no real money moves and no on-chain order is placed.
        </p>
        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-zinc-950 text-zinc-400 text-xs">
              <tr>
                <th className="text-left px-3 py-2">Market</th>
                <th className="text-right px-3 py-2">Price</th>
                <th className="text-right px-3 py-2">24h</th>
                <th className="text-right px-3 py-2">Funding 8h</th>
                <th className="text-right px-3 py-2">Open int.</th>
                <th className="text-right px-3 py-2">Vol 24h</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.symbol}
                  onClick={() => setSelected(r.symbol)}
                  className={`cursor-pointer hover:bg-zinc-900 ${selected === r.symbol ? "bg-zinc-900" : ""}`}
                >
                  <td className="px-3 py-2">
                    <span className="font-semibold">{r.symbol}</span>
                    <span className="block text-xs text-zinc-500 truncate max-w-[180px]">{r.name}</span>
                  </td>
                  <td className="text-right px-3 py-2 font-mono">${fmt(r.markPrice)}</td>
                  <td className={`text-right px-3 py-2 font-mono ${r.change24hPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    {r.change24hPct >= 0 ? "+" : ""}
                    {r.change24hPct.toFixed(2)}%
                  </td>
                  <td className={`text-right px-3 py-2 font-mono ${r.fundingRate8h >= 0 ? "text-amber-300" : "text-sky-300"}`}>
                    {(r.fundingRate8h * 100).toFixed(3)}%
                  </td>
                  <td className="text-right px-3 py-2 font-mono">{fmtUsd(r.openInterest * r.markPrice)}</td>
                  <td className="text-right px-3 py-2 font-mono">{fmtUsd(r.volumeUsd24h)}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-zinc-500">
                    Loading Phoenix markets…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detail + paper trade */}
      <div className="space-y-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
          <div className="flex items-baseline justify-between">
            <h3 className="text-lg font-bold">
              {row?.symbol ?? "—"} <span className="text-sm font-normal text-zinc-400">/ USD perp</span>
            </h3>
            <span className="text-xl font-mono font-bold">${row ? fmt(row.markPrice) : "—"}</span>
          </div>
          {row && (
            <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <div className="rounded bg-zinc-900 p-2">
                <div className="text-zinc-500">24h change</div>
                <div className={`font-mono font-semibold ${row.change24hPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                  {row.change24hPct >= 0 ? "+" : ""}
                  {row.change24hPct.toFixed(2)}%
                </div>
              </div>
              <div className="rounded bg-zinc-900 p-2">
                <div className="text-zinc-500">Funding 8h</div>
                <div className="font-mono font-semibold">{(row.fundingRate8h * 100).toFixed(3)}%</div>
              </div>
              <div className="rounded bg-zinc-900 p-2">
                <div className="text-zinc-500">Max leverage</div>
                <div className="font-mono font-semibold">{row.maxLeverage}x</div>
              </div>
              <div className="rounded bg-zinc-900 p-2">
                <div className="text-zinc-500">Open interest</div>
                <div className="font-mono font-semibold">{fmtUsd(row.openInterest * row.markPrice)}</div>
              </div>
              <div className="rounded bg-zinc-900 p-2">
                <div className="text-zinc-500">Vol 24h</div>
                <div className="font-mono font-semibold">{fmtUsd(row.volumeUsd24h)}</div>
              </div>
              <div className="rounded bg-zinc-900 p-2">
                <div className="text-zinc-500">Book skew</div>
                <div className="font-mono font-semibold">
                  {detail ? `${skew >= 0 ? "+" : ""}${skew.toFixed(0)}% ${skew >= 0 ? "bid" : "ask"}` : "—"}
                </div>
              </div>
            </div>
          )}
          {detailErr && <p className="mt-2 text-xs text-rose-400">Detail: {detailErr}</p>}
          {detail && detail.book && (
            <div className="mt-3 grid grid-cols-2 gap-3 text-xs font-mono">
              <div>
                <div className="text-zinc-500 mb-1">Asks (top 5)</div>
                {detail.book.asks.slice(0, 5).map(([p, q]) => (
                  <div key={p} className="flex justify-between text-rose-300">
                    <span>${fmt(p)}</span>
                    <span>{fmt(q, 2)}</span>
                  </div>
                ))}
              </div>
              <div>
                <div className="text-zinc-500 mb-1">Bids (top 5)</div>
                {detail.book.bids.slice(0, 5).map(([p, q]) => (
                  <div key={p} className="flex justify-between text-emerald-300">
                    <span>${fmt(p)}</span>
                    <span>{fmt(q, 2)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Paper trade form */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
          <h3 className="font-semibold">Paper trade — practice, no real money</h3>
          <p className="text-xs text-zinc-400 mt-1">
            Virtual balance <span className="font-mono text-zinc-200">${fmt(paper.balance)}</span> · equity{" "}
            <span className="font-mono text-zinc-200">${fmt(equity)}</span> · priced off live Phoenix marks.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => setSide("long")}
              className={`flex-1 rounded-lg py-2 font-semibold ${side === "long" ? "bg-emerald-500 text-black" : "bg-zinc-800 text-zinc-300"}`}
            >
              LONG
            </button>
            <button
              onClick={() => setSide("short")}
              className={`flex-1 rounded-lg py-2 font-semibold ${side === "short" ? "bg-rose-500 text-black" : "bg-zinc-800 text-zinc-300"}`}
            >
              SHORT
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="text-xs text-zinc-400">
              Size (USD)
              <input
                value={sizeUsd}
                onChange={(e) => setSizeUsd(e.target.value)}
                inputMode="decimal"
                className="mt-1 w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 font-mono"
              />
            </label>
            <label className="text-xs text-zinc-400">
              Leverage
              <select
                value={leverage}
                onChange={(e) => setLeverage(Number(e.target.value))}
                className="mt-1 w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 font-mono"
              >
                {[1, 2, 3, 5, 10, 20].map((l) => (
                  <option key={l} value={l}>
                    {l}x
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="mt-2 text-xs text-zinc-500">
            Margin ${fmt(Number(sizeUsd || 0) / leverage)} · entry ~${row ? fmt(mark) : "—"}
          </div>
          <button
            onClick={doTrade}
            className="mt-3 w-full rounded-lg bg-white text-black font-semibold py-2.5 hover:bg-zinc-200"
          >
            Open {side.toUpperCase()} {row?.symbol ?? ""}
          </button>
          {tradeErr && <p className="mt-2 text-xs text-rose-400">{tradeErr}</p>}
          {tradeMsg && <p className="mt-2 text-xs text-emerald-400">{tradeMsg}</p>}
          <button
            onClick={() => setPaper(resetPaper())}
            className="mt-2 text-xs text-zinc-500 underline"
          >
            Reset paper account (${PAPER_START_BALANCE.toLocaleString()} virtual)
          </button>
        </div>

        {/* Open paper positions */}
        {openPositions.length > 0 && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
            <h3 className="font-semibold">Open paper positions</h3>
            <div className="mt-2 space-y-2">
              {openPositions.map((p) => {
                const m = marks[p.symbol] ?? p.entryPrice;
                const pnl = unrealizedPnl(p, m);
                return (
                  <div key={p.id} className="rounded-lg bg-zinc-900 p-3 text-sm">
                    <div className="flex justify-between">
                      <span className="font-semibold">
                        {p.side.toUpperCase()} {p.symbol} {p.leverage}x
                      </span>
                      <span className={`font-mono font-semibold ${pnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {pnl >= 0 ? "+" : ""}${fmt(pnl)}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400 mt-1">
                      Entry ${fmt(p.entryPrice)} · Mark ${fmt(m)} · Size ${fmt(p.sizeUsd)} · Margin ${fmt(p.margin)}
                    </div>
                    <button
                      onClick={() => doClose(p.id)}
                      className="mt-2 rounded bg-zinc-800 px-3 py-1 text-xs font-semibold hover:bg-zinc-700"
                    >
                      Close @ ${fmt(m)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

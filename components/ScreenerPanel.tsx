"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

// ---------------------------------------------------------------- types

interface RiskFactor {
  label: string;
  points: number;
  detail: string;
}

interface RiskAssessment {
  score: number;
  verdict: "Low" | "Medium" | "High";
  factors: RiskFactor[];
}

interface ScreenerPool {
  poolAddress: string;
  name: string;
  baseTokenAddress: string | null;
  baseTokenSymbol: string | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  poolCreatedAt: string | null;
  buys24h: number;
  sells24h: number;
  risk: RiskAssessment;
}

interface TokenDetail {
  address: string;
  info: {
    attributes: {
      name: string;
      symbol: string;
      decimals: number;
      mint_authority: string | null;
      freeze_authority: string | null;
      is_honeypot: string | null;
      gt_verified: boolean;
      gt_score: number | null;
      holders: { count: number | null; distribution_percentage: number | null };
      developer_holding_percentage: string | null;
      launchpad_details: { graduation_percentage: number | null } | null;
    };
  } | null;
  holders: { address: string; balance: string | null; percentage: number | null }[];
  bestPool: {
    address: string;
    name: string;
    priceUsd: number | null;
    fdvUsd: number | null;
    liquidityUsd: number | null;
    volume24hUsd: number | null;
    change24hPct: number | null;
    poolCreatedAt: string | null;
    buys24h: number;
    sells24h: number;
  } | null;
  trades: {
    attributes: {
      block_timestamp: string;
      tx_hash: string;
      kind: "buy" | "sell";
      price_from_in_usd: string;
      volume_in_usd: string;
    };
  }[];
  ohlcv: { time: number; open: number; high: number; low: number; close: number; volume: number }[];
  risk: RiskAssessment | null;
}

interface BasisData {
  spotUsd: number;
  spotChange24hPct: number | null;
  markUsd: number;
  fundingRate8h: number;
  fundingAnnualized: number;
  basisBps: number | null;
}

interface LogEntry {
  address: string;
  name: string;
  symbol: string;
  verdict: "Low" | "Medium" | "High";
  score: number;
  priceUsd: number | null;
  liquidityUsd: number | null;
  at: number;
}

// ---------------------------------------------------------------- helpers

const LOG_KEY = "perp-terminal-screener-log";

function loadLog(): LogEntry[] {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? (arr as LogEntry[]).filter((x) => x && typeof x.address === "string") : [];
  } catch {
    return [];
  }
}

function saveLogEntry(e: LogEntry) {
  try {
    const log = loadLog().filter((x) => x.address !== e.address);
    localStorage.setItem(LOG_KEY, JSON.stringify([e, ...log].slice(0, 30)));
  } catch {
    // storage unavailable — the log just won't persist.
  }
}

function fmtUsd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n === 0) return "$0";
  if (n < 0.01) return `$${n.toExponential(1)}`;
  if (n < 1000) return `$${n.toFixed(2)}`;
  if (n < 1_000_000) return `$${(n / 1000).toFixed(1)}K`;
  return `$${(n / 1_000_000).toFixed(2)}M`;
}

function fmtPct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

function timeAgo(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const VERDICT_STYLE: Record<string, string> = {
  Low: "bg-emerald-500/15 text-emerald-300",
  Medium: "bg-amber-400/20 text-amber-300",
  High: "bg-rose-500/15 text-rose-300",
};

function RiskChip({ risk }: { risk: RiskAssessment }) {
  return (
    <span
      title={`Risk score ${risk.score}/100 — higher is riskier. ${risk.factors.map((f) => `${f.label} (${f.points > 0 ? "+" : ""}${f.points})`).join("; ")}`}
      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${VERDICT_STYLE[risk.verdict]}`}
    >
      {risk.verdict} · {risk.score}
    </span>
  );
}

function Sparkline({ closes }: { closes: number[] }) {
  const pts = useMemo(() => {
    if (closes.length < 2) return "";
    const min = Math.min(...closes);
    const max = Math.max(...closes);
    const span = max - min || 1;
    const w = 160;
    const h = 36;
    return closes
      .map((c, i) => `${((i / (closes.length - 1)) * w).toFixed(1)},${(h - ((c - min) / span) * (h - 4) - 2).toFixed(1)}`)
      .join(" ");
  }, [closes]);
  const up = closes.length >= 2 && closes[closes.length - 1] >= closes[0];
  if (!pts) return <span className="text-xs text-zinc-500">No price history yet</span>;
  return (
    <svg width="160" height="36" className="shrink-0">
      <polyline
        points={pts}
        fill="none"
        stroke={up ? "#34d399" : "#fb7185"}
        strokeWidth="1.5"
      />
    </svg>
  );
}

// ---------------------------------------------------------------- panel

export default function ScreenerPanel() {
  const [pools, setPools] = useState<ScreenerPool[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<ScreenerPool[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<TokenDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailErr, setDetailErr] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [basis, setBasis] = useState<BasisData | null>(null);
  const [basisErr, setBasisErr] = useState<string | null>(null);

  const loadPools = useCallback(async () => {
    try {
      const res = await fetch("/api/screener/pools?limit=20");
      if (!res.ok) throw new Error(`Screener ${res.status}`);
      const d = (await res.json()) as { pools: ScreenerPool[]; updatedAt: number };
      setPools(d.pools);
      setUpdatedAt(d.updatedAt);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Screener unavailable");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBasis = useCallback(async () => {
    try {
      const res = await fetch("/api/screener/basis");
      if (!res.ok) throw new Error(`Basis ${res.status}`);
      setBasis((await res.json()) as BasisData);
      setBasisErr(null);
    } catch (e) {
      setBasisErr(e instanceof Error ? e.message : "Basis unavailable");
    }
  }, []);

  useEffect(() => {
    loadPools();
    loadBasis();
    setLog(loadLog());
    const t = setInterval(() => {
      loadPools();
      loadBasis();
    }, 60_000);
    return () => clearInterval(t);
  }, [loadPools, loadBasis]);

  const openToken = useCallback(async (address: string, name?: string, symbol?: string) => {
    setSelected(address);
    setDetail(null);
    setDetailErr(null);
    setDetailBusy(true);
    try {
      const res = await fetch(`/api/screener/token?address=${encodeURIComponent(address)}`);
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? `Token ${res.status}`);
      }
      const d = (await res.json()) as TokenDetail;
      setDetail(d);
      if (d.risk) {
        const entry: LogEntry = {
          address,
          name: d.info?.attributes.name ?? name ?? address.slice(0, 8),
          symbol: d.info?.attributes.symbol ?? symbol ?? "",
          verdict: d.risk.verdict,
          score: d.risk.score,
          priceUsd: d.bestPool?.priceUsd ?? null,
          liquidityUsd: d.bestPool?.liquidityUsd ?? null,
          at: Date.now(),
        };
        saveLogEntry(entry);
        setLog(loadLog());
      }
    } catch (e) {
      setDetailErr(e instanceof Error ? e.message : "Could not load token");
    } finally {
      setDetailBusy(false);
    }
  }, []);

  const doSearch = useCallback(async () => {
    const q = query.trim();
    if (q.length < 2) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    try {
      // A 32–44 char base58 string is a token address — look it up directly.
      if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)) {
        await openToken(q);
        setSearchResults(null);
        return;
      }
      const res = await fetch(`/api/screener/search?q=${encodeURIComponent(q)}`);
      if (!res.ok) throw new Error(`Search ${res.status}`);
      const d = (await res.json()) as { pools: ScreenerPool[] };
      setSearchResults(d.pools);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  }, [query, openToken]);

  const shownPools = searchResults ?? pools;
  const closes = useMemo(() => (detail?.ohlcv ?? []).map((c) => c.close), [detail]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Long Tail Screener</h2>
            <p className="mt-1 max-w-2xl text-sm text-zinc-400">
              New Solana pools, scored for risk from CoinGecko onchain data — mint/freeze
              authority, holder concentration, liquidity, pool age and sell pressure. Click a
              pool to see the full breakdown before you buy.
            </p>
          </div>
          <span className="rounded-full bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-300">
            Data by CoinGecko
          </span>
        </div>

        <div className="mt-4 flex gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void doSearch();
            }}
            placeholder="Search a token name/symbol, or paste a Solana mint address…"
            className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            onClick={() => void doSearch()}
            disabled={searching}
            className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50"
          >
            {searching ? "…" : "Screen"}
          </button>
          {searchResults !== null && (
            <button
              onClick={() => {
                setSearchResults(null);
                setQuery("");
              }}
              className="rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-300"
            >
              Clear
            </button>
          )}
        </div>

        {updatedAt && (
          <p className="mt-2 text-xs text-zinc-500">
            Pools updated {new Date(updatedAt).toLocaleTimeString()} · refreshes every 60s ·{" "}
            <a
              className="underline"
              href="https://www.coingecko.com/"
              target="_blank"
              rel="noreferrer"
            >
              Data provided by CoinGecko
            </a>
          </p>
        )}
      </div>

      {err && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">
          Screener data: {err} — retrying every 60s. (Needs COINGECKO_API_KEY on the server.)
        </div>
      )}

      {/* Basis strip: Phoenix SOL perp mark vs CoinGecko SOL spot */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
        <h3 className="text-sm font-semibold">SOL basis — perps vs spot</h3>
        {basis ? (
          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <span>
              CoinGecko spot <b className="text-zinc-100">${basis.spotUsd.toFixed(2)}</b>{" "}
              <span className="text-zinc-500">
                ({basis.spotChange24hPct != null ? fmtPct(basis.spotChange24hPct) : "—"} 24h)
              </span>
            </span>
            <span>
              Phoenix perp mark <b className="text-zinc-100">${basis.markUsd.toFixed(2)}</b>
            </span>
            <span>
              Basis{" "}
              <b className={basis.basisBps != null && basis.basisBps >= 0 ? "text-emerald-300" : "text-rose-300"}>
                {basis.basisBps != null ? `${basis.basisBps >= 0 ? "+" : ""}${basis.basisBps.toFixed(0)} bps` : "—"}
              </b>{" "}
              <span className="text-zinc-500">(perp vs spot)</span>
            </span>
            <span>
              Funding 8h{" "}
              <b className="text-zinc-100">{(basis.fundingRate8h * 100).toFixed(3)}%</b>
            </span>
          </div>
        ) : (
          <p className="mt-2 text-sm text-zinc-500">{basisErr ?? "Loading basis…"}</p>
        )}
        <p className="mt-1 text-xs text-zinc-500">
          Positive basis = the perp trades above spot (longs pay). Spot price from CoinGecko;
          mark price from Phoenix.
        </p>
      </div>

      {/* Token detail */}
      {selected && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {detail?.info ? `${detail.info.attributes.name} (${detail.info.attributes.symbol})` : selected.slice(0, 12) + "…"}
            </h3>
            <button
              onClick={() => {
                setSelected(null);
                setDetail(null);
              }}
              className="rounded-lg bg-zinc-800 px-2 py-1 text-xs text-zinc-300"
            >
              Close
            </button>
          </div>
          {detailBusy && <p className="mt-2 text-sm text-zinc-500">Loading CoinGecko data…</p>}
          {detailErr && <p className="mt-2 text-sm text-rose-300">{detailErr}</p>}
          {detail && (
            <div className="mt-3 space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                {detail.risk && <RiskChip risk={detail.risk} />}
                {detail.bestPool && (
                  <>
                    <span className="text-sm">
                      Price <b>{detail.bestPool.priceUsd != null ? `$${detail.bestPool.priceUsd.toExponential(2)}` : "—"}</b>
                    </span>
                    <span className="text-sm">
                      Liquidity <b>{fmtUsd(detail.bestPool.liquidityUsd)}</b>
                    </span>
                    <span className="text-sm">
                      24h vol <b>{fmtUsd(detail.bestPool.volume24hUsd)}</b>
                    </span>
                    <span className="text-sm">
                      24h <b>{fmtPct(detail.bestPool.change24hPct)}</b>
                    </span>
                    <span className="text-sm text-zinc-500">
                      Pool {timeAgo(detail.bestPool.poolCreatedAt)}
                    </span>
                  </>
                )}
              </div>

              {detail.risk && (
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Why this score ({detail.risk.score}/100 — higher is riskier)
                  </h4>
                  <ul className="mt-1 space-y-1">
                    {detail.risk.factors.map((f) => (
                      <li key={f.label} className="flex gap-2 text-sm">
                        <span
                          className={`shrink-0 font-mono ${f.points > 0 ? "text-rose-300" : f.points < 0 ? "text-emerald-300" : "text-zinc-500"}`}
                        >
                          {f.points > 0 ? `+${f.points}` : f.points}
                        </span>
                        <span>
                          <b>{f.label}</b>{" "}
                          <span className="text-zinc-400">— {f.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap gap-6">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Price (30 days)
                  </h4>
                  <div className="mt-1">
                    <Sparkline closes={closes} />
                  </div>
                </div>
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Security flags
                  </h4>
                  <ul className="mt-1 space-y-1 text-sm">
                    <li>
                      Mint authority:{" "}
                      <b>{detail.info?.attributes.mint_authority ?? "—"}</b>
                    </li>
                    <li>
                      Freeze authority:{" "}
                      <b>{detail.info?.attributes.freeze_authority ?? "—"}</b>
                    </li>
                    <li>
                      Honeypot: <b>{detail.info?.attributes.is_honeypot ?? "—"}</b>
                    </li>
                    <li>
                      CoinGecko verified:{" "}
                      <b>{detail.info?.attributes.gt_verified ? "yes" : "no"}</b>
                    </li>
                    <li>
                      Holders:{" "}
                      <b>
                        {detail.info?.attributes.holders.count != null
                          ? detail.info.attributes.holders.count.toLocaleString()
                          : "—"}
                      </b>
                    </li>
                    <li>
                      Developer holding:{" "}
                      <b>{detail.info?.attributes.developer_holding_percentage ?? "—"}%</b>
                    </li>
                  </ul>
                </div>
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Top holders
                  </h4>
                  {detail.holders.length > 0 ? (
                    <ul className="mt-1 space-y-1 text-sm">
                      {detail.holders.slice(0, 5).map((h) => (
                        <li key={h.address} className="font-mono text-xs">
                          {h.address.slice(0, 8)}…{h.address.slice(-4)} —{" "}
                          {h.percentage != null && Number(h.percentage) >= 0
                            ? `${Number(h.percentage).toFixed(1)}%`
                            : "—"}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-sm text-zinc-500">No holder breakdown yet.</p>
                  )}
                </div>
              </div>

              {detail.trades.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Recent trades
                  </h4>
                  <ul className="mt-1 space-y-1 text-sm">
                    {detail.trades.slice(0, 8).map((t) => (
                      <li key={t.attributes.tx_hash} className="flex gap-3">
                        <span
                          className={
                            t.attributes.kind === "buy" ? "text-emerald-300" : "text-rose-300"
                          }
                        >
                          {t.attributes.kind.toUpperCase()}
                        </span>
                        <span>{fmtUsd(Number(t.attributes.volume_in_usd))}</span>
                        <span className="text-zinc-500">
                          {new Date(t.attributes.block_timestamp).toLocaleTimeString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs text-zinc-500">
                Mint address{" "}
                <span className="font-mono break-all">{detail.address}</span> · Data by{" "}
                <a className="underline" href="https://www.coingecko.com/" target="_blank" rel="noreferrer">
                  CoinGecko
                </a>
              </p>
            </div>
          )}
        </div>
      )}

      {/* New pools table */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
        <h3 className="text-sm font-semibold">
          {searchResults !== null ? `Search results (${shownPools.length})` : "Newest Solana pools"}
        </h3>
        {loading ? (
          <p className="mt-2 text-sm text-zinc-500">Loading pools from CoinGecko…</p>
        ) : shownPools.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">
            {searchResults !== null ? "No Solana pools matched that search." : "No pools right now — try again in a minute."}
          </p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-800 text-xs text-zinc-500">
                  <th className="py-2 pr-2 font-medium">Pool</th>
                  <th className="py-2 pr-2 font-medium">Risk</th>
                  <th className="py-2 pr-2 font-medium">Price</th>
                  <th className="py-2 pr-2 font-medium">Liquidity</th>
                  <th className="py-2 pr-2 font-medium">24h vol</th>
                  <th className="py-2 pr-2 font-medium">24h</th>
                  <th className="py-2 pr-2 font-medium">Age</th>
                  <th className="py-2 font-medium">24h trades</th>
                </tr>
              </thead>
              <tbody>
                {shownPools.map((p) => (
                  <tr
                    key={p.poolAddress}
                    onClick={() => void openToken(p.baseTokenAddress ?? "", p.name, p.baseTokenSymbol ?? undefined)}
                    className={`cursor-pointer border-b border-zinc-900 hover:bg-zinc-900 ${selected === p.baseTokenAddress ? "bg-zinc-900" : ""}`}
                  >
                    <td className="py-2 pr-2">
                      <div className="font-medium">{p.name}</div>
                      <div className="font-mono text-[11px] text-zinc-500">
                        {p.baseTokenAddress ? `${p.baseTokenAddress.slice(0, 6)}…${p.baseTokenAddress.slice(-4)}` : "—"}
                      </div>
                    </td>
                    <td className="py-2 pr-2">
                      <RiskChip risk={p.risk} />
                    </td>
                    <td className="py-2 pr-2">
                      {p.priceUsd != null ? `$${p.priceUsd.toExponential(2)}` : "—"}
                    </td>
                    <td className="py-2 pr-2">{fmtUsd(p.liquidityUsd)}</td>
                    <td className="py-2 pr-2">{fmtUsd(p.volume24hUsd)}</td>
                    <td className={`py-2 pr-2 ${p.change24hPct != null && p.change24hPct < 0 ? "text-rose-300" : "text-emerald-300"}`}>
                      {fmtPct(p.change24hPct)}
                    </td>
                    <td className="py-2 pr-2 text-zinc-400">{timeAgo(p.poolCreatedAt)}</td>
                    <td className="py-2 text-zinc-400">
                      {p.buys24h}B / {p.sells24h}S
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-zinc-500">
          Risk is a heuristic from CoinGecko data (mint/freeze authority, holders, liquidity,
          age, sell pressure) — not an audit, not financial advice. Data by{" "}
          <a className="underline" href="https://www.coingecko.com/" target="_blank" rel="noreferrer">
            CoinGecko
          </a>
          .
        </p>
      </div>

      {/* Decision log */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Decision log</h3>
          {log.length > 0 && (
            <button
              onClick={() => {
                try {
                  localStorage.removeItem(LOG_KEY);
                } catch {
                  // ignore
                }
                setLog([]);
              }}
              className="rounded-lg bg-zinc-800 px-2 py-1 text-xs text-zinc-300"
            >
              Clear
            </button>
          )}
        </div>
        {log.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">
            Tokens you screen are logged here with their verdict, so you can see what you
            checked and what you decided. Nothing is logged yet.
          </p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {log.map((e) => (
              <li
                key={`${e.address}-${e.at}`}
                onClick={() => void openToken(e.address, e.name, e.symbol)}
                className="flex cursor-pointer flex-wrap items-center gap-3 rounded-lg px-2 py-1 hover:bg-zinc-900"
              >
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${VERDICT_STYLE[e.verdict]}`}
                >
                  {e.verdict} · {e.score}
                </span>
                <span className="font-medium">
                  {e.name} {e.symbol ? `(${e.symbol})` : ""}
                </span>
                <span className="text-zinc-400">Liq {fmtUsd(e.liquidityUsd)}</span>
                <span className="ml-auto text-xs text-zinc-500">
                  {new Date(e.at).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

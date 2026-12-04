// Rule-based "AI insights" — transparent, explainable signals computed from
// live Phoenix + pm-AMM data. No black box: every insight cites the number
// that triggered it.

import type { PerpRow } from "./phoenix";

export interface Insight {
  id: string;
  kind: "funding" | "momentum" | "odds" | "expiry" | "volume" | "skew" | "risk";
  severity: "info" | "watch" | "alert";
  title: string;
  detail: string;
  symbol?: string;
  at: number;
}

export function fundingInsights(rows: PerpRow[]): Insight[] {
  const out: Insight[] = [];
  const sorted = [...rows].sort((a, b) => Math.abs(b.fundingAnnualized) - Math.abs(a.fundingAnnualized));
  for (const r of sorted.slice(0, 3)) {
    if (Math.abs(r.fundingAnnualized) < 5) continue;
    const longsPay = r.fundingAnnualized > 0;
    out.push({
      id: `fund-${r.symbol}`,
      kind: "funding",
      severity: Math.abs(r.fundingAnnualized) > 20 ? "alert" : "watch",
      title: `${r.symbol}: funding ${r.fundingAnnualized > 0 ? "+" : ""}${r.fundingAnnualized.toFixed(1)}% annualized`,
      detail: longsPay
        ? `Longs pay shorts ${Math.abs(r.fundingAnnualized).toFixed(1)}%/yr to hold. Crowded long — a long squeeze pays you to be short, but momentum can keep running.`
        : `Shorts pay longs ${Math.abs(r.fundingAnnualized).toFixed(1)}%/yr to hold. Crowded short — being long earns funding, but a short squeeze can spike price.`,
      symbol: r.symbol,
      at: Date.now(),
    });
  }
  return out;
}

export function momentumInsights(rows: PerpRow[]): Insight[] {
  const out: Insight[] = [];
  const movers = [...rows]
    .filter((r) => Math.abs(r.change24hPct) >= 5)
    .sort((a, b) => Math.abs(b.change24hPct) - Math.abs(a.change24hPct))
    .slice(0, 3);
  for (const r of movers) {
    out.push({
      id: `mom-${r.symbol}`,
      kind: "momentum",
      severity: Math.abs(r.change24hPct) >= 10 ? "alert" : "watch",
      title: `${r.symbol} ${r.change24hPct > 0 ? "up" : "down"} ${Math.abs(r.change24hPct).toFixed(1)}% in 24h`,
      detail: `Mark $${r.markPrice.toLocaleString()} on $${(r.volumeUsd24h / 1e6).toFixed(1)}M daily volume. ${
        r.change24hPct > 0
          ? "Strong up move — check funding before chasing; a hot market can reverse fast."
          : "Sharp down move — forced sellers may still be active; watch for a relief bounce or further flush."
      }`,
      symbol: r.symbol,
      at: Date.now(),
    });
  }
  return out;
}

export function volumeInsights(rows: PerpRow[]): Insight[] {
  const out: Insight[] = [];
  const totalVol = rows.reduce((a, r) => a + r.volumeUsd24h, 0);
  const top = rows[0];
  if (top && totalVol > 0) {
    const share = (top.volumeUsd24h / totalVol) * 100;
    out.push({
      id: "vol-top",
      kind: "volume",
      severity: "info",
      title: `${top.symbol} leads Phoenix volume at $${(top.volumeUsd24h / 1e6).toFixed(1)}M (${share.toFixed(0)}% of tracked)`,
      detail: `Total tracked 24h volume $${(totalVol / 1e6).toFixed(1)}M across ${rows.length} markets. Liquidity concentrates where the crowd is — tighter spreads, easier fills.`,
      symbol: top.symbol,
      at: Date.now(),
    });
  }
  return out;
}

export interface PredictMarketView {
  pda: string;
  marketId: string;
  name: string;
  price: number; // YES price 0..1
  secondsLeft: number;
  expired: boolean;
  resolved: boolean;
  winner: "yes" | "no" | null;
  /** Total outcome tokens ever minted on-chain (YES + NO) — the activity
      proxy: 0 means the market has never traded and its price is the seed. */
  distributed: number;
}

export function predictInsights(markets: PredictMarketView[]): Insight[] {
  const out: Insight[] = [];
  const live = markets.filter((m) => !m.resolved && !m.expired);
  // Near-coin-flip markets with big moves are interesting; extreme odds are lopsided.
  for (const m of live) {
    if (m.price >= 0.45 && m.price <= 0.55) {
      out.push({
        id: `odds-${m.marketId}`,
        kind: "odds",
        severity: "info",
        title: `"${m.name}" is a coin flip (${(m.price * 100).toFixed(0)}% YES)`,
        detail: `The crowd is split. A coin-flip market is where new information moves the price most — watch for news that breaks the tie.`,
        at: Date.now(),
      });
    } else if (m.price >= 0.9 || m.price <= 0.1) {
      out.push({
        id: `odds-${m.marketId}`,
        kind: "odds",
        severity: "watch",
        title: `"${m.name}" is lopsided (${(m.price * 100).toFixed(0)}% YES)`,
        detail: `The market is near-certain. Buying the favorite pays little; the underdog pays ~${(1 / Math.max(m.price, 0.01)).toFixed(1)}x if wrong — only if you genuinely disagree with the crowd.`,
        at: Date.now(),
      });
    }
  }
  // Expiring soon
  const soon = live
    .filter((m) => m.secondsLeft > 0 && m.secondsLeft < 3600)
    .sort((a, b) => a.secondsLeft - b.secondsLeft)
    .slice(0, 2);
  for (const m of soon) {
    out.push({
      id: `exp-${m.marketId}`,
      kind: "expiry",
      severity: "alert",
      title: `"${m.name}" expires in ${Math.max(1, Math.round(m.secondsLeft / 60))} min`,
      detail: `Price ${(m.price * 100).toFixed(0)}% YES. Near expiry the pm-AMM pulls liquidity — prices can swing hard on small trades. Trade size accordingly.`,
      at: Date.now(),
    });
  }
  return out.slice(0, 5);
}

/**
 * Crowded-trade combo: extreme funding AND a big 24h move in the same
 * direction. One extreme alone is noise; both together mean the crowd is
 * piled into the move and paying to stay there — the classic squeeze setup.
 */
export function crowdedInsights(rows: PerpRow[]): Insight[] {
  const out: Insight[] = [];
  for (const r of rows) {
    const fund = r.fundingAnnualized;
    const move = r.change24hPct;
    if (Math.abs(fund) < 10 || Math.abs(move) < 5) continue;
    if (Math.sign(fund) !== Math.sign(move)) continue;
    const crowdedLong = fund > 0;
    out.push({
      id: `crowd-${r.symbol}`,
      kind: "skew",
      severity: Math.abs(fund) > 50 || Math.abs(move) >= 10 ? "alert" : "watch",
      title: `${r.symbol}: crowded ${crowdedLong ? "long" : "short"} — funding ${fund > 0 ? "+" : ""}${fund.toFixed(0)}%/yr, price ${move > 0 ? "+" : ""}${move.toFixed(1)}% in 24h`,
      detail: crowdedLong
        ? `Longs are piled in AND paying ${fund.toFixed(0)}%/yr to hold while price runs up. If momentum stalls, longs pay funding on a flat market and unwind together — a long squeeze.`
        : `Shorts are piled in AND paying ${Math.abs(fund).toFixed(0)}%/yr to hold while price falls. If the down move stalls, shorts pay funding on a flat market and cover together — a short squeeze.`,
      symbol: r.symbol,
      at: Date.now(),
    });
  }
  return out.sort((a, b) => (b.severity === "alert" ? 1 : 0) - (a.severity === "alert" ? 1 : 0)).slice(0, 2);
}

/**
 * Risk: a market that LOOKS confident but has never traded. Its price is
 * still the 50/50 seed (or close to it), not crowd wisdom — the first real
 * trade can move it a lot, so a lopsided price with <1 token minted is a
 * trap, not a bargain. Capped at 2, most lopsided first.
 */
export function riskInsights(markets: PredictMarketView[]): Insight[] {
  const out: Insight[] = [];
  const live = markets.filter((m) => !m.resolved && !m.expired);
  const thinLopsided = live
    .filter((m) => m.distributed < 1 && (m.price >= 0.8 || m.price <= 0.2))
    .sort((a, b) => Math.abs(b.price - 0.5) - Math.abs(a.price - 0.5))
    .slice(0, 2);
  for (const m of thinLopsided) {
    out.push({
      id: `risk-${m.marketId}`,
      kind: "risk",
      severity: "watch",
      title: `"${m.name}" looks ${(m.price * 100).toFixed(0)}% certain — but it has never traded`,
      detail: `Only ${m.distributed.toFixed(2)} outcome tokens ever minted on-chain, so this price is the seed, not the crowd. A single ${m.price >= 0.8 ? "NO" : "YES"} buy can move it hard — size small or wait for real flow.`,
      at: Date.now(),
    });
  }
  return out;
}

export function buildInsights(rows: PerpRow[], markets: PredictMarketView[]): Insight[] {
  // Perps signals alone can fill the whole feed (3 funding + 3 momentum +
  // 2 crowded = 8), which used to starve every prediction-market signal.
  // Balance it: cap the perps block, guarantee the risk signal a slot, then
  // fill the rest with volume + prediction-market signals. Cap 10 total.
  const perps = [...fundingInsights(rows), ...momentumInsights(rows), ...crowdedInsights(rows)];
  const risk = riskInsights(markets);
  const rest = [...volumeInsights(rows), ...predictInsights(markets)];
  return [...perps.slice(0, 5), ...risk.slice(0, 2), ...rest].slice(0, 10);
}

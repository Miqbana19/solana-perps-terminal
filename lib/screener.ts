// Long Tail Screener — risk scoring.
// Every input comes from CoinGecko onchain data (see lib/coingecko.ts).
// The score is a RISK score: 0 = safest, 100 = riskiest. It is a heuristic
// for a hackathon screener, not financial advice and not an audit.

import type { CgPool, CgTokenInfo, CgTopHolder } from "./coingecko";

export type RiskVerdict = "Low" | "Medium" | "High";

export interface RiskFactor {
  label: string;
  points: number;
  detail: string;
}

export interface RiskAssessment {
  /** 0 (safest) — 100 (riskiest). */
  score: number;
  verdict: RiskVerdict;
  factors: RiskFactor[];
}

function num(v: string | null | undefined): number {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : NaN;
}

function poolAgeHours(pool: CgPool): number | null {
  const created = pool.attributes.pool_created_at;
  if (!created) return null;
  const ms = Date.now() - new Date(created).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return ms / 3_600_000;
}

/**
 * Score one pool + its base token.
 * Weights are deliberately transparent: every factor lists its points and
 * the exact data behind it, so a judge can see why a token scored as it did.
 */
export function computeRisk(
  pool: CgPool,
  info: CgTokenInfo | null,
  topHolders: CgTopHolder[],
): RiskAssessment {
  const factors: RiskFactor[] = [];
  const a = pool.attributes;

  // 1. Mint authority — a live mint authority can inflate supply at will.
  if (info) {
    if (info.attributes.mint_authority === "yes") {
      factors.push({
        label: "Mint authority active",
        points: 25,
        detail: "The token creator can mint new supply at any time.",
      });
    } else if (info.attributes.mint_authority === "no") {
      factors.push({
        label: "Mint authority revoked",
        points: 0,
        detail: "Supply cannot be inflated by the creator.",
      });
    }
  }

  // 2. Freeze authority — a live freeze authority can lock holders' tokens.
  if (info) {
    if (info.attributes.freeze_authority === "yes") {
      factors.push({
        label: "Freeze authority active",
        points: 20,
        detail: "The token creator can freeze any holder's balance.",
      });
    } else if (info.attributes.freeze_authority === "no") {
      factors.push({
        label: "Freeze authority revoked",
        points: 0,
        detail: "No one can freeze holder balances.",
      });
    }
  }

  // 3. Honeypot flag from CoinGecko.
  if (info) {
    const hp = info.attributes.is_honeypot;
    if (hp === "yes") {
      factors.push({
        label: "Flagged as honeypot",
        points: 40,
        detail: "CoinGecko flags this token as a honeypot (sells may fail).",
      });
    } else if (hp === "unknown") {
      factors.push({
        label: "Honeypot status unknown",
        points: 10,
        detail: "CoinGecko has not verified whether sells work for this token.",
      });
    } else if (hp === "no") {
      factors.push({
        label: "Not a honeypot",
        points: 0,
        detail: "CoinGecko reports sells work for this token.",
      });
    }
  }

  // 4. Holder concentration — top 10 holders' share of supply.
  // CoinGecko returns percentage as a STRING — coerce before summing.
  const top10 = topHolders.slice(0, 10).reduce((sum, h) => {
    const pct = typeof h.percentage === "number" ? h.percentage : Number(h.percentage);
    return sum + (Number.isFinite(pct) ? pct : 0);
  }, 0);
  if (topHolders.length > 0 && top10 > 0) {
    if (top10 >= 50) {
      factors.push({
        label: `Top 10 holders own ${top10.toFixed(1)}%`,
        points: 15,
        detail: "A small group can move the price or dump on buyers.",
      });
    } else if (top10 >= 30) {
      factors.push({
        label: `Top 10 holders own ${top10.toFixed(1)}%`,
        points: 8,
        detail: "Holder concentration is elevated.",
      });
    } else {
      factors.push({
        label: `Top 10 holders own ${top10.toFixed(1)}%`,
        points: 0,
        detail: "Supply is reasonably spread out.",
      });
    }
  } else if (info?.attributes.holders?.distribution_percentage != null) {
    // CoinGecko sometimes returns this as a string — coerce before formatting.
    const dp = Number(info.attributes.holders.distribution_percentage);
    if (Number.isFinite(dp)) {
      factors.push({
        label: `Top-holder distribution ${dp.toFixed(1)}%`,
        points: dp >= 50 ? 12 : dp >= 30 ? 6 : 0,
        detail: "Holder concentration from CoinGecko token info.",
      });
    } else {
      factors.push({
        label: "Holder data unavailable",
        points: 5,
        detail: "CoinGecko has no holder breakdown for this token yet.",
      });
    }
  } else {
    factors.push({
      label: "Holder data unavailable",
      points: 5,
      detail: "CoinGecko has no holder breakdown for this token yet.",
    });
  }

  // 5. Developer holding.
  if (info) {
    const dev = num(info.attributes.developer_holding_percentage);
    if (Number.isFinite(dev) && dev > 0) {
      if (dev >= 10) {
        factors.push({
          label: `Developer holds ${dev.toFixed(1)}%`,
          points: 10,
          detail: "The deployer still holds a large share of supply.",
        });
      } else if (dev >= 5) {
        factors.push({
          label: `Developer holds ${dev.toFixed(1)}%`,
          points: 5,
          detail: "The deployer holds a meaningful share of supply.",
        });
      }
    }
  }

  // 6. Pool age — brand-new pools have no track record.
  const ageH = poolAgeHours(pool);
  if (ageH != null) {
    if (ageH < 1) {
      factors.push({
        label: `Pool is ${Math.max(1, Math.round(ageH * 60))} min old`,
        points: 10,
        detail: "Created less than an hour ago; no track record.",
      });
    } else if (ageH < 6) {
      factors.push({
        label: `Pool is ${ageH.toFixed(1)}h old`,
        points: 5,
        detail: "Created less than 6 hours ago.",
      });
    } else if (ageH < 24) {
      factors.push({
        label: `Pool is ${ageH.toFixed(1)}h old`,
        points: 2,
        detail: "Created less than a day ago.",
      });
    }
  }

  // 7. Liquidity depth (reserve in USD).
  const liq = num(a.reserve_in_usd);
  if (Number.isFinite(liq)) {
    if (liq < 1_000) {
      factors.push({
        label: `Liquidity $${liq.toLocaleString()}`,
        points: 10,
        detail: "Very thin liquidity — a single trade can move the price a lot.",
      });
    } else if (liq < 10_000) {
      factors.push({
        label: `Liquidity $${liq.toLocaleString()}`,
        points: 5,
        detail: "Thin liquidity for the size of the pool.",
      });
    } else if (liq < 50_000) {
      factors.push({
        label: `Liquidity $${liq.toLocaleString()}`,
        points: 2,
        detail: "Modest liquidity.",
      });
    }
  }

  // 8. Sell pressure in the last 24h.
  const t24 = a.transactions?.h24;
  if (t24 && t24.buys + t24.sells > 0) {
    const { buys, sells } = t24;
    if (sells > buys * 1.5) {
      factors.push({
        label: `24h: ${sells} sells vs ${buys} buys`,
        points: 8,
        detail: "Sellers strongly outnumber buyers in the last 24h.",
      });
    } else if (sells > buys) {
      factors.push({
        label: `24h: ${sells} sells vs ${buys} buys`,
        points: 4,
        detail: "Sellers outnumber buyers in the last 24h.",
      });
    }
  }

  // 9. CoinGecko verification lowers risk.
  if (info?.attributes.gt_verified) {
    factors.push({
      label: "CoinGecko verified",
      points: -10,
      detail: "CoinGecko has verified this token's information.",
    });
  }

  // 10. Launchpad graduation (pump.fun-style): low graduation = early/risky.
  // CoinGecko sometimes returns this as a string — coerce before comparing.
  const gradRaw = info?.attributes.launchpad_details?.graduation_percentage;
  const grad = typeof gradRaw === "number" ? gradRaw : Number(gradRaw);
  if (Number.isFinite(grad) && grad < 10) {
    factors.push({
      label: `Launchpad graduation ${grad.toFixed(1)}%`,
      points: 3,
      detail: "Still early in its launchpad bonding curve.",
    });
  }

  const raw = factors.reduce((sum, f) => sum + f.points, 0);
  const score = Math.max(0, Math.min(100, raw));
  const verdict: RiskVerdict = score >= 60 ? "High" : score >= 30 ? "Medium" : "Low";
  return { score, verdict, factors };
}

/** One screened row: a pool + its token + its risk assessment. */
export interface ScreenerPool {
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

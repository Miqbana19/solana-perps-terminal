import { NextResponse } from "next/server";
import {
  getNewPools,
  getTokenInfo,
  baseTokenAddress,
  type CgPool,
} from "@/lib/coingecko";
import { computeRisk, type ScreenerPool } from "@/lib/screener";

export const dynamic = "force-dynamic";

// In-memory cache: the new-pools list changes slowly, and each refresh
// costs 1 + N CoinGecko calls. Cache for 60s so a page reload doesn't
// re-spend quota.
let cache: { at: number; pools: ScreenerPool[] } | null = null;
const TTL_MS = 60_000;

function toScreenerPool(pool: CgPool, info: Awaited<ReturnType<typeof getTokenInfo>>): ScreenerPool {
  const a = pool.attributes;
  const risk = computeRisk(pool, info, []);
  return {
    poolAddress: a.address,
    name: a.name,
    baseTokenAddress: baseTokenAddress(pool),
    baseTokenSymbol: info?.attributes.symbol ?? null,
    priceUsd: a.base_token_price_usd ? Number(a.base_token_price_usd) : null,
    fdvUsd: a.fdv_usd ? Number(a.fdv_usd) : null,
    liquidityUsd: a.reserve_in_usd ? Number(a.reserve_in_usd) : null,
    volume24hUsd: a.volume_usd?.h24 ? Number(a.volume_usd.h24) : null,
    change24hPct: a.price_change_percentage?.h24
      ? Number(a.price_change_percentage.h24)
      : null,
    poolCreatedAt: a.pool_created_at,
    buys24h: a.transactions?.h24?.buys ?? 0,
    sells24h: a.transactions?.h24?.sells ?? 0,
    risk,
  };
}

/**
 * GET /api/screener/pools?limit=20 — newest Solana pools from CoinGecko,
 * each enriched with its base-token info and a risk assessment.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const limit = Math.min(30, Math.max(1, Number(url.searchParams.get("limit") ?? "20") || 20));
    const now = Date.now();
    if (cache && now - cache.at < TTL_MS && cache.pools.length >= limit) {
      return NextResponse.json({ pools: cache.pools.slice(0, limit), updatedAt: cache.at, cached: true });
    }
    const pools = await getNewPools(limit);
    const infos = await Promise.all(
      pools.map(async (p) => {
        const addr = baseTokenAddress(p);
        if (!addr) return null;
        try {
          return await getTokenInfo(addr);
        } catch {
          return null;
        }
      }),
    );
    const rows = pools.map((p, i) => toScreenerPool(p, infos[i]));
    cache = { at: now, pools: rows };
    return NextResponse.json({ pools: rows, updatedAt: now, cached: false });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Screener unavailable" },
      { status: 502 },
    );
  }
}

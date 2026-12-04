import { NextResponse } from "next/server";
import { searchPools, getTokenInfo, baseTokenAddress } from "@/lib/coingecko";
import { computeRisk } from "@/lib/screener";

export const dynamic = "force-dynamic";

/**
 * GET /api/screener/search?q=... — search Solana pools by name/symbol.
 * Returns pool summaries with a risk assessment each.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const q = (url.searchParams.get("q") ?? "").trim();
    if (q.length < 2) {
      return NextResponse.json({ pools: [], updatedAt: Date.now() });
    }
    const pools = await searchPools(q, 10);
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
    const rows = pools.map((p, i) => {
      const a = p.attributes;
      return {
        poolAddress: a.address,
        name: a.name,
        baseTokenAddress: baseTokenAddress(p),
        baseTokenSymbol: infos[i]?.attributes.symbol ?? null,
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
        risk: computeRisk(p, infos[i], []),
      };
    });
    return NextResponse.json({ pools: rows, updatedAt: Date.now() });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Screener unavailable" },
      { status: 502 },
    );
  }
}

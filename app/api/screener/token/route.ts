import { NextResponse } from "next/server";
import {
  getTokenInfo,
  getTopHolders,
  getTokenPools,
  getPoolTrades,
  getPoolOhlcv,
} from "@/lib/coingecko";
import { computeRisk } from "@/lib/screener";

export const dynamic = "force-dynamic";

/**
 * GET /api/screener/token?address=<solana token mint>
 * Full CoinGecko picture for one token: metadata + security flags,
 * top holders, best pool, daily OHLCV, recent trades, and the risk
 * assessment. All data is from CoinGecko.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const address = (url.searchParams.get("address") ?? "").trim();
    if (!address || address.length < 32) {
      return NextResponse.json({ error: "Pass a Solana token address (?address=...)" }, { status: 400 });
    }
    const [info, holders, pools] = await Promise.all([
      getTokenInfo(address),
      getTopHolders(address),
      getTokenPools(address),
    ]);
    if (!info && pools.length === 0) {
      return NextResponse.json({ error: "Token not found on CoinGecko" }, { status: 404 });
    }
    // Best pool = highest 24h volume.
    const best = [...pools].sort((a, b) => {
      const va = Number(a.attributes.volume_usd?.h24 ?? 0);
      const vb = Number(b.attributes.volume_usd?.h24 ?? 0);
      return vb - va;
    })[0];
    const [trades, ohlcv] = best
      ? await Promise.all([
          getPoolTrades(best.attributes.address, 20),
          getPoolOhlcv(best.attributes.address, "day", 30),
        ])
      : [[], []];
    const risk = best ? computeRisk(best, info, holders) : null;
    return NextResponse.json({
      address,
      info,
      holders,
      bestPool: best
        ? {
            address: best.attributes.address,
            name: best.attributes.name,
            priceUsd: best.attributes.base_token_price_usd
              ? Number(best.attributes.base_token_price_usd)
              : null,
            fdvUsd: best.attributes.fdv_usd ? Number(best.attributes.fdv_usd) : null,
            liquidityUsd: best.attributes.reserve_in_usd
              ? Number(best.attributes.reserve_in_usd)
              : null,
            volume24hUsd: best.attributes.volume_usd?.h24
              ? Number(best.attributes.volume_usd.h24)
              : null,
            change24hPct: best.attributes.price_change_percentage?.h24
              ? Number(best.attributes.price_change_percentage.h24)
              : null,
            poolCreatedAt: best.attributes.pool_created_at,
            buys24h: best.attributes.transactions?.h24?.buys ?? 0,
            sells24h: best.attributes.transactions?.h24?.sells ?? 0,
          }
        : null,
      pools: pools.map((p) => ({
        address: p.attributes.address,
        name: p.attributes.name,
        volume24hUsd: p.attributes.volume_usd?.h24
          ? Number(p.attributes.volume_usd.h24)
          : null,
      })),
      trades,
      ohlcv,
      risk,
      updatedAt: Date.now(),
    });
  } catch (e) {
    // A non-404 failure reaching here means CoinGecko itself was
    // unreachable (egress/timeout/5xx) — not "token doesn't exist".
    // Say so plainly instead of a misleading 404.
    return NextResponse.json(
      { error: "CoinGecko is unreachable right now — try again in a moment." },
      { status: 502 },
    );
  }
}

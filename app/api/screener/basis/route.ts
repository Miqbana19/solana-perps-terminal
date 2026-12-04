import { NextResponse } from "next/server";
import { getSpotPrice } from "@/lib/coingecko";
import { fetchStats } from "@/lib/phoenix";

export const dynamic = "force-dynamic";

/**
 * GET /api/screener/basis — perps-vs-spot basis for SOL.
 * CoinGecko SOL spot price vs the Phoenix SOL-PERP mark price.
 * basisBps = (mark - spot) / spot * 10000. Positive = perp trades at a
 * premium to spot (longs pay), negative = perp at a discount.
 */
export async function GET() {
  try {
    const [spot, stats] = await Promise.all([
      getSpotPrice("solana"),
      fetchStats("SOL"),
    ]);
    const mark = stats.mark_price;
    const basisBps = spot.usd > 0 ? ((mark - spot.usd) / spot.usd) * 10_000 : null;
    return NextResponse.json({
      spotUsd: spot.usd,
      spotChange24hPct: spot.usd24hChange,
      markUsd: mark,
      oracleUsd: stats.oracle_price,
      fundingRate8h: stats.eight_hour_funding_rate,
      fundingAnnualized: stats.annualized_funding_rate,
      basisBps,
      updatedAt: Date.now(),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Basis unavailable" },
      { status: 502 },
    );
  }
}

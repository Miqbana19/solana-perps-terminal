import { NextResponse } from "next/server";
import { fetchMarkets, fetchAllStats, mergeRows } from "@/lib/phoenix";

export const dynamic = "force-dynamic";

/** GET /api/phoenix/markets — merged perp rows (markets + latest stats), sorted by volume. */
export async function GET() {
  try {
    const [markets, stats] = await Promise.all([fetchMarkets(), fetchAllStats()]);
    const rows = mergeRows(markets, stats);
    return NextResponse.json({ rows, updatedAt: Date.now() });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Phoenix unavailable" },
      { status: 502 },
    );
  }
}

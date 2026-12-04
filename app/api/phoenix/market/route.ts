import { NextResponse, type NextRequest } from "next/server";
import { fetchOrderbook, fetchCandles, fetchStats } from "@/lib/phoenix";

export const dynamic = "force-dynamic";

/** GET /api/phoenix/market?symbol=SOL — orderbook + candles + stats for one market. */
export async function GET(req: NextRequest) {
  const symbol = (req.nextUrl.searchParams.get("symbol") ?? "SOL").toUpperCase();
  const resolution = req.nextUrl.searchParams.get("resolution") ?? "60";
  try {
    const [book, candles, stats] = await Promise.all([
      fetchOrderbook(symbol),
      fetchCandles(symbol, resolution, 120).catch(() => []),
      fetchStats(symbol),
    ]);
    return NextResponse.json({ symbol, book, candles, stats, updatedAt: Date.now() });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Phoenix unavailable" },
      { status: 502 },
    );
  }
}

import { NextResponse } from "next/server";
import { fetchPriceAtHermes } from "@/lib/pyth";

export const dynamic = "force-dynamic";

/**
 * GET /api/pyth-price?asset=SOL&publishTime=<unix seconds>
 *
 * Exact Pyth price at a timestamp via Hermes (server-side only). The Pyth
 * API key lives in the server env (PYTH_API_KEY) and NEVER reaches the
 * browser — this route is how the "Resolve with Pyth" button gets an
 * exact-at-expiry proof + VAA without ever seeing the key.
 *
 * Returns the full PythPriceProof JSON (source "hermes", price,
 * publishTime, VAA, hermesUrl). The proof is public by design — it is
 * shown in the UI and stored in localStorage so anyone can re-verify it.
 * The API key is never returned or logged.
 *
 * Errors: 400 bad params, 503 Hermes not configured (no key),
 * 502 Hermes unreachable/failed. The client falls back to the on-chain
 * push feed on any non-200.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const asset = (url.searchParams.get("asset") ?? "").trim().toUpperCase();
    const publishTimeRaw = (url.searchParams.get("publishTime") ?? "").trim();
    if (asset !== "SOL" && asset !== "BTC") {
      return NextResponse.json({ error: "Pass asset=SOL or asset=BTC" }, { status: 400 });
    }
    const publishTime = Number(publishTimeRaw);
    if (!Number.isInteger(publishTime) || publishTime <= 0) {
      return NextResponse.json({ error: "Pass a unix publishTime (seconds)" }, { status: 400 });
    }
    if (!process.env.PYTH_API_KEY) {
      return NextResponse.json(
        { error: "Hermes is not configured (no Pyth API key on the server)" },
        { status: 503 },
      );
    }
    const proof = await fetchPriceAtHermes(asset, publishTime);
    return NextResponse.json(proof);
  } catch {
    // Hermes itself failed (network/5xx/no update at that time). Keep the
    // message short and generic — never leak upstream bodies or the key.
    return NextResponse.json(
      { error: "Hermes is unavailable right now — try again in a moment." },
      { status: 502 },
    );
  }
}

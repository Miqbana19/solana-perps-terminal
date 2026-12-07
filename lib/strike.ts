/**
 * Pyth price-strike markets for PerpPredict (small version — client-side).
 *
 * A price-strike market is a pm-AMM market whose name encodes everything
 * the resolver needs:
 *   "SOL > 212.00 @ 2026-12-05T10:00:00Z"
 *     ^asset  ^strike   ^expiry (ISO, == endTs)
 *
 * Only SOL/BTC are offered: on devnet their Pyth push feeds update ~every
 * minute, while ETH can lag hours (the guard would refuse it anyway).
 *
 * Resolution is authority-only for legacy markets (the pm-AMM program has
 * no on-chain oracle): the market creator's wallet calls `resolveMarket`
 * with the side implied by the Pyth price proof. `resolveStrikeMarket`
 * below is the ONE shared flow used by both the "Resolve with Pyth" button
 * in PredictPanel and the E2E script (scripts/pyth-e2e.ts) — the same code,
 * the same guard, the same proof. What it is NOT: an on-chain oracle. The
 * UI says so.
 *
 * EXCEPTION — PDA markets (see lib/pda-resolver.ts): a market whose
 * authority is the `perppredict_pda` program's PDA resolves ON-CHAIN via
 * `resolve_via_pda`, permissionless, from a Pyth push update inside
 * [endTs, endTs+120s]. `resolveStrikeMarket` routes those markets there
 * automatically (and the keeper, scripts/pda-keeper.cjs, resolves them
 * without any browser). The guard rules are identical in both paths.
 *
 * The proof is stored in localStorage keyed by market PDA so the
 * "Auto-resolved by Pyth" badge and proof box survive reloads. Proofs are
 * never published to the repo in this version (that is keeper territory).
 */
import type { Connection } from "@solana/web3.js";
import { PublicKey } from "@solana/web3.js";
import type { PmAmmClient } from "@pm-amm/sdk";
import type { AnchorProvider } from "@anchor-lang/core";
import {
  fetchPriceAt,
  resolveSide,
  verifyInstructions,
  type PythPriceProof,
} from "./pyth.ts";
import { evaluateResolveGuard, type GuardDecision } from "./resolve-guard.ts";
import { isPdaAuthority, resolvePdaStrikeMarket } from "./pda-resolver.ts";

/** Strike assets offered in the UI. ETH is excluded: devnet staleness. */
export const STRIKE_ASSETS = ["SOL", "BTC"] as const;
export type StrikeAsset = (typeof STRIKE_ASSETS)[number];

/** Durations offered (seconds). On-chain minimum is 300. */
export const STRIKE_DURATIONS = [
  { secs: 900, label: "15m" },
  { secs: 3600, label: "1h" },
  { secs: 86400, label: "24h" },
] as const;

/** Seed liquidity (human mUSDC) per strike market — same as free-text markets. */
export const STRIKE_SEED_USDC = 50;

/** Strike rounding increment per asset (keeps the strike human-readable). */
export const STRIKE_STEP: Record<StrikeAsset, number> = {
  SOL: 1,
  BTC: 100,
};

/** Strike display decimals per asset. */
export const STRIKE_DECIMALS: Record<StrikeAsset, number> = {
  SOL: 2,
  BTC: 2,
};

export function roundStrike(asset: StrikeAsset, spot: number): number {
  const step = STRIKE_STEP[asset];
  return Math.round(spot / step) * step;
}

/** Machine-readable strike market name. endTs is the on-chain expiry. */
export function strikeMarketName(asset: StrikeAsset, strike: number, endTs: number): string {
  const iso = new Date(endTs * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return `${asset} > ${strike.toFixed(STRIKE_DECIMALS[asset])} @ ${iso}`;
}

/** Parse a strike market name back into parts. SOL/BTC only; anything else is not a strike market. */
export function parseStrikeMarket(name: string): { asset: StrikeAsset; strike: number } | null {
  const m = /^([A-Z]{3,4}) > ([0-9.]+) @ /.exec(name);
  if (!m) return null;
  if (m[1] !== "SOL" && m[1] !== "BTC") return null;
  return { asset: m[1], strike: Number(m[2]) };
}

export function isStrikeMarket(name: string): boolean {
  return parseStrikeMarket(name) !== null;
}

export function durationLabel(secs: number): string {
  if (secs === 900) return "15m";
  if (secs === 3600) return "1h";
  if (secs === 86400) return "24h";
  if (secs < 3600) return `${Math.round(secs / 60)}m`;
  if (secs < 86400) return `${Math.round(secs / 3600)}h`;
  return `${Math.round(secs / 86400)}d`;
}

/** The public proof document for one Pyth resolution (shown in the UI, saved in localStorage). */
export interface PythProofDoc {
  marketPda: string;
  name: string;
  asset: string;
  strike: number;
  endTs: number;
  side: "yes" | "no";
  pyth: PythPriceProof;
  resolveSignature: string;
  resolvedAt: string; // ISO timestamp
  verify: string; // human re-verification instructions
}

export interface StrikeResolveResult {
  ok: boolean;
  side?: "yes" | "no";
  proof?: PythPriceProof;
  decision: GuardDecision;
  signature?: string;
  proofDoc?: PythProofDoc;
}

/**
 * Resolve one expired strike market with a Pyth price proof.
 * Shared by the UI button and the E2E script — same code, same guard.
 * Returns ok:false with the guard decision (never resolves) when the price
 * is stale or low-confidence; the caller must show the reason, not retry
 * blindly. Throws only for non-strike names and RPC/price-fetch failures.
 *
 * `proofOverride` (optional): a proof the caller already fetched — e.g. a
 * server script that pulled the Hermes proof from the deployed
 * /api/pyth-price route (the Pyth key lives in Vercel, not locally).
 * When omitted, the proof is fetched via fetchPriceAt (route first in the
 * browser, Hermes directly on the server, push feed as fallback).
 */
export async function resolveStrikeMarket(
  client: PmAmmClient,
  pda: PublicKey,
  name: string,
  endTs: number,
  connection?: Connection,
  proofOverride?: PythPriceProof,
  opts?: {
    /** AnchorProvider of the caller's wallet — needed for PDA markets. */
    provider?: AnchorProvider;
    /** On-chain market authority (base58). PDA authority routes on-chain. */
    authority?: string;
    /** Numeric market id (string) — needed for the PDA program call. */
    marketId?: string;
  },
): Promise<StrikeResolveResult> {
  const parsed = parseStrikeMarket(name);
  if (!parsed) throw new Error("not a Pyth price-strike market");
  // PDA-authority markets resolve ON-CHAIN via the perppredict_pda program:
  // anyone may call resolve_via_pda with an in-window Pyth push update; the
  // program checks the price against its stored strike and CPIs into pm-AMM.
  // The keeper does this automatically; the button below is the manual path.
  if (opts?.authority && opts.provider && opts.marketId) {
    if (isPdaAuthority(new PublicKey(opts.authority))) {
      const res = await resolvePdaStrikeMarket(
        opts.provider,
        pda,
        Number(opts.marketId),
        parsed.asset,
        parsed.strike,
        endTs,
      );
      if (!res.ok) return { ok: false, proof: res.proof, decision: res.decision };
      const proofDoc: PythProofDoc = {
        marketPda: pda.toBase58(),
        name,
        asset: parsed.asset,
        strike: parsed.strike,
        endTs,
        side: res.side,
        pyth: res.proof,
        resolveSignature: res.signature,
        resolvedAt: new Date().toISOString(),
        verify: verifyInstructions(res.proof),
      };
      return {
        ok: true,
        side: res.side,
        proof: res.proof,
        decision: {
          ok: true,
          reason: "ok",
          detail: "resolved on-chain by the PDA program from the Pyth push feed",
        },
        signature: res.signature,
        proofDoc,
      };
    }
  }
  const proof = proofOverride ?? (await fetchPriceAt(parsed.asset, endTs, connection));
  const decision = evaluateResolveGuard(proof, endTs);
  if (!decision.ok) return { ok: false, proof, decision };
  const side = resolveSide(proof.price, parsed.strike);
  const signature = await client.send.resolveMarket(pda, side);
  const proofDoc: PythProofDoc = {
    marketPda: pda.toBase58(),
    name,
    asset: parsed.asset,
    strike: parsed.strike,
    endTs,
    side,
    pyth: proof,
    resolveSignature: signature,
    resolvedAt: new Date().toISOString(),
    verify: verifyInstructions(proof),
  };
  return { ok: true, side, proof, decision, signature, proofDoc };
}

// ---- proof storage (localStorage, browser only) ---------------------------

const PROOFS_KEY = "perp-terminal-pyth-proofs";

function loadProofMap(): Record<string, PythProofDoc> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(PROOFS_KEY);
    const obj = raw ? (JSON.parse(raw) as unknown) : {};
    return obj && typeof obj === "object" ? (obj as Record<string, PythProofDoc>) : {};
  } catch {
    return {};
  }
}

/** Save a proof doc for a market PDA (shown as "Auto-resolved by Pyth"). */
export function savePythProof(doc: PythProofDoc): void {
  try {
    if (typeof localStorage === "undefined") return;
    const map = loadProofMap();
    map[doc.marketPda] = doc;
    localStorage.setItem(PROOFS_KEY, JSON.stringify(map));
  } catch {
    // storage unavailable — the proof is still shown in-session.
  }
}

/** Load a stored proof doc for a market PDA, if this browser resolved it. */
export function loadPythProof(marketPda: string): PythProofDoc | null {
  return loadProofMap()[marketPda] ?? null;
}

/** All stored proof docs, keyed by market PDA (for list badges). */
export function loadAllPythProofs(): Record<string, PythProofDoc> {
  return loadProofMap();
}

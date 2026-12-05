// PREDICT pm-AMM client wrapper (devnet).
// Program: GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y
// Collateral: mock USDC 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ (6 dp)
// Docs: https://predict-pm-amm.dev — SDK @pm-amm/sdk, helpers in lib/pm-amm/.

import { Connection, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, decodeName, deriveMarketPda, type MarketAccount } from "@pm-amm/sdk";
import { DEVNET } from "./pm-amm/burner";
import { marketState, fetchMarkets, type MarketState } from "./pm-amm/pm-amm-helpers";

export const PREDICT_PROGRAM_ID = DEVNET.programId;
export const PREDICT_USDC_MINT = DEVNET.usdcMint;
export const DEVNET_RPC = DEVNET.rpc;

export interface PredictMarket extends MarketState {
  pda: PublicKey;
  marketId: string;
  name: string;
  endTs: number;
  resolved: boolean;
  /** Market authority (the only wallet allowed to resolve it). */
  authority: string;
  raw: MarketAccount;
  /** Created by this browser (stored in localStorage) — shown first. */
  mine?: boolean;
}

function toPredictMarket(pda: PublicKey, market: MarketAccount, now: number): PredictMarket {
  const st = marketState(market, now);
  return {
    ...st,
    pda,
    marketId: market.marketId?.toString() ?? pda.toBase58().slice(0, 8),
    name: decodeName(market.name) || `Market ${market.marketId?.toString() ?? ""}`,
    endTs: market.endTs.toNumber(),
    resolved: market.resolved,
    authority: market.authority.toBase58(),
    raw: market,
  };
}

export function readOnlyClient(rpc = DEVNET_RPC): PmAmmClient {
  const connection = new Connection(rpc, "confirmed");
  // Read-only provider: a dummy keypair that never signs.
  const dummy = new Wallet(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { publicKey: PublicKey.default } as any,
  );
  const provider = new AnchorProvider(connection, dummy, { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PREDICT_PROGRAM_ID, PREDICT_USDC_MINT);
}

/**
 * Verified traction snapshot — REAL on-chain devnet numbers for the two
 * wallets this app uses (shared demo burner 27i9cz3i… + test wallet
 * 6fYkpp…). Computed Dec 4, 2026 by scripts/traction.cjs from devnet RPC:
 * every pm-AMM program transaction of both wallets was fetched and
 * classified by its program log (InitializeMarket = market created,
 * Swap = trade; the 50 mUSDC seed deposit is creation collateral, NOT
 * volume). Volume = sum of |mUSDC balance delta| across swap txs.
 * Re-run scripts/traction.cjs to refresh. Never invent these numbers.
 */
export const TRACTION_SNAPSHOT = {
  verifiedAt: "Dec 4, 2026",
  /** Swap instructions (6 buys + 1 sell) across the two wallets. */
  trades: 7,
  /** mUSDC moved by those swaps (25 demo buys + 5 test buy + 4.789 test sell). */
  volumeMusdc: 34.79,
  /** Distinct wallets that traded (demo + test). */
  wallets: 2,
  /** InitializeMarket instructions (5 demo + 1 test). */
  marketsCreated: 6,
} as const;

/**
 * Total outcome tokens ever minted in a market (YES + NO, in whole tokens).
 * The pm-AMM program stores no per-market volume, so this is the on-chain
 * activity proxy the risk badge uses: a market with 0 minted tokens has
 * never had a trade (its price is still the 50/50 seed, not crowd wisdom).
 * Derived from MarketAccount.totalYesDistributed/totalNoDistributed, which
 * the app already fetches with every market.
 */
export function distributedTokens(m: PredictMarket): number {
  return (
    (Number(m.raw.totalYesDistributed.toString()) + Number(m.raw.totalNoDistributed.toString())) / 1e6
  );
}

export type RiskBadge = { label: string; tone: "thin" | "soon" | "deep" };

/**
 * Risk badge from on-chain data the app already fetches. Priority:
 * expiring soon beats thin (most actionable), thin beats deep.
 * - "Expires soon": <1h left — the pm-AMM pulls liquidity near expiry, so
 *   prices swing hard on small trades.
 * - "Thin market": <1 outcome token ever minted — no real trading behind
 *   the price; a single trade can move it a lot. (73% of live devnet
 *   markets are thin by this measure — verified Dec 4, 2026.)
 * - "Deep": >=50 tokens minted — meaningful flow behind the price.
 * Otherwise no badge.
 */
export function riskBadge(m: PredictMarket): RiskBadge | null {
  if (m.secondsLeft > 0 && m.secondsLeft < 3600) return { label: "Expires soon", tone: "soon" };
  const d = distributedTokens(m);
  if (d < 1) return { label: "Thin market", tone: "thin" };
  if (d >= 50) return { label: "Deep", tone: "deep" };
  return null;
}

/** All devnet markets, newest first, expired/resolved filtered out by default. */
export async function listPredictMarkets(
  client: PmAmmClient,
  opts: { includeExpired?: boolean } = {},
): Promise<{ markets: PredictMarket[]; totalLive: number; totalAll: number }> {
  const accounts = await client.fetchAllMarkets(443);
  const now = Math.floor(Date.now() / 1000);
  const out: PredictMarket[] = [];
  let totalLive = 0;
  for (const acc of accounts) {
    if (!acc) continue;
    const pda = acc.publicKey;
    const market = acc.account;
    const st = marketState(market, now);
    if (!st.expired && !market.resolved) totalLive++;
    if (!opts.includeExpired && (st.expired || market.resolved)) continue;
    out.push(toPredictMarket(pda, market, now));
  }
  // Soonest-expiring first (the ones people are trading now), capped so the
  // UI stays snappy — devnet holds hundreds of live markets.
  out.sort((a, b) => a.endTs - b.endTs);
  return { markets: out.slice(0, 100), totalLive, totalAll: accounts.length };
}

/**
 * Fetch specific markets by PDA (e.g. the ones this browser created) and
 * return them as PredictMarket objects. A created market has a 7-day
 * duration, so it sorts last in listPredictMarkets and is cut by the 100-cap
 * — fetching it directly is how the UI shows "your markets" first.
 * With includeExpired, expired-unresolved and resolved markets are included
 * too (needed so an expired strike market can show its "Resolve with Pyth"
 * button, and a resolved one its proof / claim button). Default keeps the
 * old live-only behavior.
 */
export async function fetchPredictMarketsByPda(
  client: PmAmmClient,
  pdas: PublicKey[],
  opts: { includeExpired?: boolean } = {},
): Promise<PredictMarket[]> {
  if (pdas.length === 0) return [];
  const accounts = await fetchMarkets(client, pdas);
  const now = Math.floor(Date.now() / 1000);
  const out: PredictMarket[] = [];
  accounts.forEach((m, i) => {
    if (!m) return;
    const st = marketState(m, now);
    if (!opts.includeExpired && (st.expired || m.resolved)) return;
    out.push({ ...toPredictMarket(pdas[i], m, now), mine: true });
  });
  return out;
}

/**
 * Look a market up by its numeric market ID (e.g. 3104274297096, the number
 * shown as #ID in the market list). The program derives every market PDA
 * from its market_id, so the PDA is derived and the account fetched
 * directly — this works even for expired markets that dropped off the
 * 100-live list in listPredictMarkets. Returns null when no market exists
 * at that ID. Read-only; never resolves anything.
 */
export async function fetchPredictMarketById(
  client: PmAmmClient,
  marketId: bigint,
): Promise<PredictMarket | null> {
  const pda = deriveMarketPda(PREDICT_PROGRAM_ID, marketId);
  const [m] = await fetchPredictMarketsByPda(client, [pda], { includeExpired: true });
  return m ?? null;
}

/** YES/NO token balances for a wallet in one market. */
export async function marketBalances(
  connection: Connection,
  client: PmAmmClient,
  marketPda: PublicKey,
  owner: PublicKey,
): Promise<{ yes: number; no: number }> {
  const yesMint = client.yesMint(marketPda);
  const noMint = client.noMint(marketPda);
  const [yes, no] = await Promise.all([
    connection
      .getTokenAccountBalance(getAssociatedTokenAddressSync(yesMint, owner))
      .then((b) => Number(b.value.uiAmount ?? 0))
      .catch(() => 0),
    connection
      .getTokenAccountBalance(getAssociatedTokenAddressSync(noMint, owner))
      .then((b) => Number(b.value.uiAmount ?? 0))
      .catch(() => 0),
  ]);
  return { yes, no };
}

export function formatCountdown(secondsLeft: number): string {
  if (secondsLeft <= 0) return "ended";
  const d = Math.floor(secondsLeft / 86400);
  const h = Math.floor((secondsLeft % 86400) / 3600);
  const m = Math.floor((secondsLeft % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

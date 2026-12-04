// PREDICT pm-AMM client wrapper (devnet).
// Program: GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y
// Collateral: mock USDC 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ (6 dp)
// Docs: https://predict-pm-amm.dev — SDK @pm-amm/sdk, helpers in lib/pm-amm/.

import { Connection, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, decodeName, type MarketAccount } from "@pm-amm/sdk";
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

/** All devnet markets, newest first, expired/resolved filtered out by default. */
export async function listPredictMarkets(
  client: PmAmmClient,
  opts: { includeExpired?: boolean } = {},
): Promise<PredictMarket[]> {
  const accounts = await client.fetchAllMarkets(443);
  const now = Math.floor(Date.now() / 1000);
  const out: PredictMarket[] = [];
  for (const acc of accounts) {
    if (!acc) continue;
    const pda = acc.publicKey;
    const market = acc.account;
    const st = marketState(market, now);
    if (!opts.includeExpired && (st.expired || market.resolved)) continue;
    out.push(toPredictMarket(pda, market, now));
  }
  // Soonest-expiring first (the ones people are trading now), capped so the
  // UI stays snappy — devnet holds hundreds of live markets.
  out.sort((a, b) => a.endTs - b.endTs);
  return out.slice(0, 100);
}

/**
 * Fetch specific markets by PDA (e.g. the ones this browser created) and
 * return them as PredictMarket objects. A created market has a 7-day
 * duration, so it sorts last in listPredictMarkets and is cut by the 100-cap
 * — fetching it directly is how the UI shows "your markets" first.
 */
export async function fetchPredictMarketsByPda(
  client: PmAmmClient,
  pdas: PublicKey[],
): Promise<PredictMarket[]> {
  if (pdas.length === 0) return [];
  const accounts = await fetchMarkets(client, pdas);
  const now = Math.floor(Date.now() / 1000);
  const out: PredictMarket[] = [];
  accounts.forEach((m, i) => {
    if (!m) return;
    const st = marketState(m, now);
    if (st.expired || m.resolved) return;
    out.push({ ...toPredictMarket(pdas[i], m, now), mine: true });
  });
  return out;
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

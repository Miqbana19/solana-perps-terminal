/**
 * PDA resolver — browser-side client for the `perppredict_pda` program.
 *
 * Markets created through the PDA program carry the program's authority PDA
 * as their pm-AMM authority, so `resolveMarket` (authority-only) can never
 * resolve them. Instead anyone can call `resolve_via_pda` with an on-chain
 * Pyth PriceUpdateV2 whose publish_time is inside [endTs, endTs+120s]; the
 * program checks the price against the strike stored in its MarketConfig and
 * CPIs into pm-AMM `resolve_market` as the PDA signer. The caller only pays
 * the transaction fee — resolution is permissionless.
 *
 * This module is the browser half of the keeper (scripts/pda-keeper.cjs):
 * same guards, same push-feed source, no API key needed. The program id +
 * IDL live in lib/pda-idl.json (adapted from the built program's IDL).
 *
 * Program (devnet): CMzkDkb5yS7Siwig9YWeBNyMqYE7JGzXMKc5UPses8Kk
 * Config PDA:       89HsKBSbjRLAWFS5PLEPgiHAC72L9rj1foY9bmyQGjJc
 * Authority PDA:    7MS8rRxSQ4B3e3U4LbpD2fpoPaVMBsVxbSVLShZoWAT1
 */
import { AnchorProvider, BN, Program } from "@anchor-lang/core";
import type { Idl } from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import idl from "./pda-idl.json";
import {
  PYTH_FEEDS,
  PYTH_FEED_ACCOUNTS,
  PYTH_RECEIVER_PROGRAM,
  decodePriceUpdateV2,
  resolveSide,
} from "./pyth";
import type { PythPriceProof } from "./pyth";
import { evaluateResolveGuard } from "./resolve-guard";
import type { StrikeAsset } from "./strike";

export const PDA_PROGRAM_ID = new PublicKey(
  "CMzkDkb5yS7Siwig9YWeBNyMqYE7JGzXMKc5UPses8Kk",
);
export const PM_AMM_PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);
export const PDA_RESOLVE_WINDOW_SECS = 120;

/** The program's authority PDA — the pm-AMM authority of every PDA market. */
export function derivePdaAuthority(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("authority")],
    PDA_PROGRAM_ID,
  )[0];
}

export function isPdaAuthority(authority: PublicKey): boolean {
  return authority.equals(derivePdaAuthority());
}

function deriveMarketPdas(marketId: number) {
  const mid = Buffer.alloc(8);
  mid.writeBigUInt64LE(BigInt(marketId));
  const pda = (seeds: (Buffer | Uint8Array)[]) =>
    PublicKey.findProgramAddressSync(seeds, PDA_PROGRAM_ID)[0];
  return {
    authority: derivePdaAuthority(),
    config: pda([Buffer.from("config")]),
    marketConfig: pda([Buffer.from("market-config"), mid]),
  };
}

/**
 * Resolve a PDA-authority strike market from the sponsored Pyth push feed.
 * The connected wallet signs as `caller` (fee payer only — permissionless).
 * Returns the resolve signature + the side, or a guard refusal (never
 * resolves on a stale / low-confidence price; the program re-checks the
 * same window and confidence on-chain).
 */
export async function resolvePdaStrikeMarket(
  provider: AnchorProvider,
  marketPda: PublicKey,
  marketId: number,
  asset: StrikeAsset,
  strike: number,
  endTs: number,
): Promise<
  | { ok: true; side: "yes" | "no"; signature: string; proof: PythPriceProof }
  | { ok: false; proof: PythPriceProof; decision: ReturnType<typeof evaluateResolveGuard> }
> {
  const connection = provider.connection;
  const feedId = PYTH_FEEDS[asset];
  const pushAccount = new PublicKey(PYTH_FEED_ACCOUNTS[asset]);
  const info = await connection.getAccountInfo(pushAccount);
  if (!info) throw new Error(`no sponsored push account for ${asset}`);
  if (!info.owner.equals(PYTH_RECEIVER_PROGRAM)) {
    throw new Error("push account is not owned by the Pyth receiver program");
  }
  const d = decodePriceUpdateV2(info.data);
  const price = Number(d.price) * Math.pow(10, d.expo);
  const conf = Number(d.conf) * Math.pow(10, d.expo);
  const proof: PythPriceProof = {
    asset,
    price,
    rawPrice: d.price.toString(),
    conf,
    expo: d.expo,
    publishTime: Number(d.publishTime),
    feedId,
    source: "onchain-push",
    account: pushAccount.toBase58(),
  };
  const decision = evaluateResolveGuard(proof, endTs);
  if (!decision.ok) return { ok: false, proof, decision };
  const side = resolveSide(price, strike);
  const program = new Program(idl as Idl, provider);
  const pdas = deriveMarketPdas(marketId);
  const signature = await program.methods
    .resolveViaPda(new BN(marketId.toString()))
    .accountsStrict({
      caller: provider.wallet.publicKey,
      authority: pdas.authority,
      config: pdas.config,
      marketConfig: pdas.marketConfig,
      market: marketPda,
      priceUpdate: pushAccount,
      pmAmmProgram: PM_AMM_PROGRAM_ID,
    })
    .rpc();
  return { ok: true, side, signature, proof };
}

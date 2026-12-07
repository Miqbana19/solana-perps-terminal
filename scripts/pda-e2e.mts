/**
 * PerpPredict PDA E2E — one full loop on devnet, proof to JSON.
 *
 * Ported from StrikePulse worker/pda-e2e.cjs (HasanAsgap/strikepulse, MIT)
 * and adapted for PerpPredict. Steps:
 *   1. create one 600s SOL PDA market (strike = spot, rounded) via the keeper lib
 *   2. seed 20 mUSDC liquidity
 *   3. trade both sides with the demo wallet (buy YES + buy NO, 5 mUSDC each)
 *   4. wait for expiry, then resolve via the PDA program (push fallback, poll 10s)
 *   5. re-read the market account: resolved=1, winningSide; claim winnings if held
 *   6. write the proof JSON (tx signatures + market state) to the goal folder
 *
 * Usage: npx tsx scripts/pda-e2e.mts
 * Env: same as pda-keeper.cjs (KEEPER_KEYPAIR_PATH = test wallet = payer/creator;
 *      DEMO_KEYPAIR_PATH = demo wallet = trader/claimer).
 * Devnet only. No mainnet, no real money.
 */
import * as fs from "fs";
import * as path from "path";
import anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import keeper from "./pda-keeper.cjs";
import { fetchMarkets, minOutput, quoteSwap } from "../lib/pm-amm/pm-amm-helpers.ts";

const PROOF_PATH =
  process.env.PDA_E2E_PROOF ||
  "/home/hatch/workspace/goals/solana-perps-terminal-monitor-and-improve/files/pda-resolve-proof.json";
const DEMO_KEYPAIR_PATH =
  process.env.DEMO_KEYPAIR_PATH ||
  "/home/hatch/workspace/hackathons/solana-perps-terminal-devnet-wallets/devnet-demo-burner.json";
const DURATION = 600;
const SEED_USDC = 20;
const TRADE_MICRO = 5_000_000; // 5 mUSDC per side

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowSecs = () => Math.floor(Date.now() / 1000);

function loadKeypair(p: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
}

async function main() {
  const conn = new Connection(process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com", "confirmed");
  const programId = keeper.loadProgramId();
  const creator = keeper.loadKeypair();
  const trader = loadKeypair(DEMO_KEYPAIR_PATH);
  const program = keeper.loadPdaProgram(conn, creator);
  const creatorProvider = new anchor.AnchorProvider(conn, new anchor.Wallet(creator), { commitment: "confirmed" });
  const traderProvider = new anchor.AnchorProvider(conn, new anchor.Wallet(trader), { commitment: "confirmed" });
  const creatorClient = PmAmmClient.fromProvider(creatorProvider, keeper.PM_AMM_ID, keeper.USDC_MINT);
  const traderClient = PmAmmClient.fromProvider(traderProvider, keeper.PM_AMM_ID, keeper.USDC_MINT);

  console.log("creator:", creator.publicKey.toBase58(), "| trader:", trader.publicKey.toBase58());
  console.log("program:", programId.toBase58());

  // 1) spot price from the sponsored push account
  const feedId = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
  const push = await conn.getAccountInfo(new PublicKey(keeper.FEED_ACCOUNTS[feedId]));
  if (!push) throw new Error("no sponsored SOL push account");
  const pd = keeper.decodePriceUpdateV2(push.data);
  const spot = Number(pd.price) * Math.pow(10, pd.expo);
  const strike = Math.round(spot);
  const endTs = nowSecs() + DURATION;
  const iso = new Date(endTs * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const name = `SOL > ${strike.toFixed(2)} @ ${iso}`;
  const marketId = await keeper.freshMarketId(conn);
  console.log(`1) creating PDA market #${marketId} ${name} (spot ${spot})`);
  const created = await keeper.createPdaMarket({
    conn, payer: creator, program, programId, marketId, endTs, name,
    initialPriceBps: 5000, feedIdHex: feedId, strike, strikeExponent: pd.expo,
  });
  console.log("   CREATE_SIG", created.signature);

  // 2) seed liquidity
  const seedSig = await keeper.depositLiquidityHttp({ conn, client: creatorClient, marketPda: created.marketPda, amountUsdc: SEED_USDC });
  console.log("2) SEED_SIG", seedSig);

  // 3) trade both sides with the demo wallet (5 mUSDC YES + 5 mUSDC NO)
  const marketPda = new PublicKey(created.marketPda);
  let accounts = await fetchMarkets(traderClient, [marketPda]);
  let market = accounts[0];
  if (!market) throw new Error("created market not readable");
  for (const dir of ["usdcToYes", "usdcToNo"] as const) {
    const q = quoteSwap(market, dir, TRADE_MICRO);
    const sig = await traderClient.send.swap(marketPda, dir, TRADE_MICRO, minOutput(q));
    console.log(`3) bought ${dir}: ~${(q.out / 1e6).toFixed(2)} tokens, tx ${sig}`);
    accounts = await fetchMarkets(traderClient, [marketPda]);
    market = accounts[0] ?? market;
  }

  // 4) wait for expiry, then resolve via the push fallback (poll every 10s)
  const deadline = endTs + keeper.PDA_RESOLVE_WINDOW_SECS - 5;
  let resolveSig: string | null = null;
  console.log(`4) waiting for expiry (endTs ${endTs}, ${new Date(endTs * 1000).toISOString()})…`);
  while (!resolveSig && nowSecs() < deadline) {
    const t = nowSecs();
    if (t < endTs) { await sleep(10000); continue; }
    const best = await keeper.pickPushCandidate(conn, feedId, keeper.FEED_ACCOUNTS[feedId], endTs);
    if (best) {
      console.log(`   push candidate ${best.key} publishTime ${best.publishTime}`);
      try {
        const r = await keeper.resolvePdaMarketWithPushAccount({
          conn, caller: creator, program, programId, marketId, priceUpdatePubkey: best.key,
        });
        resolveSig = r.signature;
        console.log("   RESOLVE_SIG", resolveSig);
      } catch (e) {
        console.log(`   resolve attempt failed: ${(e as Error).message}`);
        await sleep(10000);
      }
    } else {
      console.log(`   no in-window update yet (t=${t}, endTs=${endTs})`);
      await sleep(10000);
    }
  }
  if (!resolveSig) throw new Error("resolve window closed without a successful resolve");

  // 5) verify on-chain + claim winnings if the trader holds the winning side
  const mInfo = await conn.getAccountInfo(marketPda);
  if (!mInfo) throw new Error("market account missing after resolve");
  const m = keeper.decodeMarketAccount(mInfo.data);
  console.log(`5) MARKET resolved=${m.resolved} winningSide=${m.winningSide} (1=Yes, 2=No) authority=${m.authority}`);
  if (m.resolved !== 1) throw new Error("market not resolved on-chain");
  let claimSig: string | null = null;
  try {
    claimSig = await traderClient.send.claimWinnings(marketPda);
    console.log("   CLAIM_SIG", claimSig);
  } catch (e) {
    console.log("   claim skipped/failed:", (e as Error).message);
  }

  // 6) proof JSON
  const proof = {
    program: "perppredict_pda",
    programId: programId.toBase58(),
    network: "devnet",
    marketId,
    marketPda: created.marketPda,
    name,
    strike,
    strikeExponent: pd.expo,
    endTs,
    resolvedAt: new Date().toISOString(),
    winningSide: m.winningSide,
    createSig: created.signature,
    seedSig,
    resolveSig,
    claimSig,
    creator: creator.publicKey.toBase58(),
    trader: trader.publicKey.toBase58(),
    method: "push-fallback (sponsored Pyth push feed, no API key)",
  };
  fs.mkdirSync(path.dirname(PROOF_PATH), { recursive: true });
  fs.writeFileSync(PROOF_PATH, JSON.stringify(proof, null, 2));
  console.log("6) proof written:", PROOF_PATH);
  console.log("E2E OK — PDA market resolved on-chain");
}

main().catch((e) => { console.error("FATAL", e instanceof Error ? e.message : e); process.exit(1); });

/**
 * Pyth auto-resolution E2E (devnet) — proves the SMALL version end to end.
 *
 *   node scripts/pyth-e2e.mts
 *
 * Flow (all with the shared demo wallet 27i9cz3i…WeZj):
 *   1. Load the demo keypair (mode-600 file, never committed, never printed).
 *   2. Check balances; top up mUSDC via the faucet if low.
 *   3. Create a 15-minute SOL price-strike market (strike = live Pyth spot,
 *      rounded to $1), seeded with 50 mUSDC.
 *   4. Buy 5 mUSDC YES + 5 mUSDC NO (so the wallet holds winning tokens
 *      whichever side wins — this also proves real trading on the market).
 *   5. Wait for expiry, then IMMEDIATELY resolve with the shared
 *      `resolveStrikeMarket` flow (the same code the "Resolve with Pyth"
 *      button calls): Pyth push-feed proof -> guard -> resolveMarket.
 *      The push-feed guard only passes within 5 minutes after expiry, so
 *      the script polls every 10 s and resolves at once.
 *   6. Claim winnings for the winning side.
 *   7. Write the proof JSON to the goal folder (NOT the repo) and print
 *      every tx + the verification summary to stdout.
 *
 * Run time is ~17 minutes (15m market + resolve + claim). No secrets are
 * printed. Exit code 0 only if create -> trade -> resolve -> claim all
 * succeeded on-chain.
 */
import * as fs from "fs";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  DEVNET,
  createBurnerClient,
  fundBurner,
  getBalances,
} from "../lib/pm-amm/burner.ts";
import { fetchMarkets, minOutput, quoteSwap } from "../lib/pm-amm/pm-amm-helpers.ts";
import { fetchSpotPrice } from "../lib/pyth.ts";
import {
  STRIKE_SEED_USDC,
  roundStrike,
  strikeMarketName,
  resolveStrikeMarket,
  type PythProofDoc,
} from "../lib/strike.ts";

const DEMO_PATH =
  "/home/hatch/workspace/hackathons/solana-perps-terminal-devnet-wallets/devnet-demo-burner.json";
const PROOF_OUT =
  "/home/hatch/workspace/goals/solana-perps-terminal-monitor-and-improve/files/pyth-e2e-proof.json";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowSecs = () => Math.floor(Date.now() / 1000);
const iso = (ts: number) => new Date(ts * 1000).toISOString();
const SOLSCAN = "https://solscan.io/tx/";

async function main() {
  const connection = new Connection(DEVNET.rpc, "confirmed");
  const demo = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(DEMO_PATH, "utf8")) as number[]),
  );
  console.log("demo wallet:", demo.publicKey.toBase58());
  const client = createBurnerClient(connection, demo);

  // 1. Balances (+ faucet top-up if low on mUSDC).
  let bal = await getBalances(connection, demo.publicKey);
  console.log("balances before:", bal);
  if (bal.usdc < 100) {
    console.log("mUSDC low — asking the faucet…");
    const fund = await fundBurner(connection, demo.publicKey);
    console.log("faucet:", JSON.stringify(fund));
    bal = await getBalances(connection, demo.publicKey);
    console.log("balances after faucet:", bal);
  }
  if (bal.usdc < STRIKE_SEED_USDC + 10) throw new Error(`not enough mUSDC: ${bal.usdc}`);
  if (bal.sol < 0.05) throw new Error(`not enough SOL for fees: ${bal.sol}`);

  // 2. Live SOL spot -> strike -> create the 15m market.
  const spot = await fetchSpotPrice("SOL", connection);
  const strike = roundStrike("SOL", spot);
  const endTs = nowSecs() + 900;
  const name = strikeMarketName("SOL", strike, endTs);
  console.log(`live SOL spot $${spot.toFixed(2)} -> strike $${strike.toFixed(2)}`);
  console.log(`creating market: ${name} (ends ${iso(endTs)})`);
  const created = await client.send.createMarket({
    name,
    durationSecs: 900,
    initialPriceBps: 5000,
    depositUsdc: STRIKE_SEED_USDC,
  });
  const pda = new PublicKey(created.marketPda);
  console.log("market created:", JSON.stringify(created));
  console.log("create tx:", SOLSCAN + created.signature);
  console.log("MARKET_PDA=" + created.marketPda);

  // 3. Trade both sides (5 mUSDC YES + 5 mUSDC NO) so the wallet can claim
  //    whichever side wins.
  let accounts = await fetchMarkets(client, [pda]);
  let market = accounts[0];
  if (!market) throw new Error("created market not readable");
  for (const dir of ["usdcToYes", "usdcToNo"] as const) {
    const q = quoteSwap(market, dir, 5_000_000);
    const sig = await client.send.swap(pda, dir, 5_000_000, minOutput(q));
    console.log(`bought ${dir}: ~${(q.out / 1e6).toFixed(2)} tokens, tx ${SOLSCAN}${sig}`);
    accounts = await fetchMarkets(client, [pda]);
    market = accounts[0] ?? market;
  }

  // 4. Wait for expiry, polling every 10 s.
  console.log(`waiting for expiry at ${iso(endTs)} (~${Math.round((endTs - nowSecs()) / 60)} min)…`);
  while (nowSecs() < endTs) {
    const left = endTs - nowSecs();
    if (left % 60 === 0 || left < 30) console.log(`  ${left}s left`);
    await sleep(10_000);
  }
  console.log("expired. Resolving with Pyth NOW (push-feed guard window is 5 min)…");

  // 5. Resolve with the shared flow (same code the UI button calls).
  //    Retry a few times, 15 s apart — an RPC hiccup must not waste the window.
  let proofDoc: PythProofDoc | null = null;
  let resolveSig = "";
  let lastErr = "";
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const res = await resolveStrikeMarket(client, pda, name, endTs, connection);
      if (!res.ok) {
        lastErr = `guard refused: ${res.decision.reason} — ${res.decision.detail}`;
        console.log(`attempt ${attempt}: ${lastErr}`);
        if (attempt < 6) await sleep(15_000);
        continue;
      }
      proofDoc = res.proofDoc ?? null;
      resolveSig = res.signature ?? "";
      console.log(`RESOLVED ${res.side?.toUpperCase()} — Pyth SOL $${res.proof?.price.toFixed(2)} ` +
        `(strike $${strike.toFixed(2)}) at publish_time ${res.proof?.publishTime} ` +
        `(${iso(res.proof?.publishTime ?? 0)}, source ${res.proof?.source})`);
      console.log("resolve tx:", SOLSCAN + resolveSig);
      break;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
      console.log(`attempt ${attempt} error: ${lastErr}`);
      if (attempt < 6) await sleep(15_000);
    }
  }
  if (!proofDoc) throw new Error(`could not resolve: ${lastErr}`);

  // 6. Verify on-chain state, then claim winnings.
  accounts = await fetchMarkets(client, [pda]);
  market = accounts[0];
  console.log("on-chain after resolve: resolved=", market?.resolved,
    "winningSide=", market?.winningSide, "(1=YES, 2=NO)");
  if (!market?.resolved) throw new Error("market not resolved on-chain");
  const claimSig = await client.send.claimWinnings(pda);
  console.log("claimed winnings. tx:", SOLSCAN + claimSig);

  bal = await getBalances(connection, demo.publicKey);
  console.log("balances after:", bal);

  // 7. Record the proof (goal folder, NOT the repo — no keeper publishing).
  const record = {
    ...proofDoc,
    claimSignature: claimSig,
    createSignature: created.signature,
    marketId: created.marketId,
    demoWallet: demo.publicKey.toBase58(),
    e2eRunAt: new Date().toISOString(),
  };
  fs.writeFileSync(PROOF_OUT, JSON.stringify(record, null, 2));
  console.log("proof saved:", PROOF_OUT);
  console.log("E2E OK — create -> trade -> Pyth resolve -> claim, all on devnet.");
}

main().catch((e) => {
  console.error("E2E FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});

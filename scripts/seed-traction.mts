/**
 * Traction seeding for PerpPredict (devnet) — real on-chain demo activity.
 *
 *   npx tsx scripts/seed-traction.mts
 *
 * (tsx, not plain node: lib/*.ts has extensionless relative imports.)
 *
 * Flow (all with the shared demo wallet 27i9cz3i…WeZj, devnet only):
 *   1. Check balances; top up via the pm-AMM faucet if mUSDC < 300 or
 *      SOL < 0.1 (devnet faucet, never real funds).
 *   2. Fetch live SOL spot from the Pyth push feed; derive 4 strikes.
 *   3. Create 4 SOL price-strike markets, 50 mUSDC seed each:
 *        M1  15m  strike = spot (rounded to $1)
 *        M2  1h   strike = spot + $1
 *        M3  24h  strike = spot - $1
 *        M4  1h   strike = spot + $2
 *   4. Trade BOTH sides on each market (varied amounts, 5–9 mUSDC per
 *      side) so every market has real positions, volume, and fees.
 *   5. LEAVE all 4 live and UNRESOLVED — judges trade them and resolve
 *      them with the "Resolve with Pyth" button themselves. Never resolves
 *      or claims anything.
 *   6. Verify on-chain (both sides have distributed tokens, wallet holds
 *      YES + NO in each market) and write the record to the goal folder.
 *
 * This is legitimate demo usage with the shared demo wallet: the markets
 * and trades are real, on-chain, and left for judges to use. It is NOT a
 * trading bot or market-maker — one manual seeding run, no automation.
 * Exit 0 only if all 4 markets exist with both sides traded.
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
} from "../lib/strike.ts";
import {
  fetchPredictMarketsByPda,
  listPredictMarkets,
  marketBalances,
} from "../lib/predict.ts";

const DEMO_PATH =
  "/home/hatch/workspace/hackathons/solana-perps-terminal-devnet-wallets/devnet-demo-burner.json";
const RECORD_OUT =
  "/home/hatch/workspace/goals/solana-perps-terminal-monitor-and-improve/files/traction-seed-2026-12-05.json";

const nowSecs = () => Math.floor(Date.now() / 1000);
const iso = (ts: number) => new Date(ts * 1000).toISOString();
const SOLSCAN = "https://solscan.io/tx/";

/** Seed plan: duration (s), strike offset from rounded spot ($), YES/NO trade sizes (mUSDC). */
const PLAN = [
  { durationSecs: 900, strikeOffset: 0, yesMusdc: 6, noMusdc: 9 },
  { durationSecs: 3600, strikeOffset: 1, yesMusdc: 8, noMusdc: 5 },
  { durationSecs: 86400, strikeOffset: -1, yesMusdc: 7, noMusdc: 7 },
  { durationSecs: 3600, strikeOffset: 2, yesMusdc: 9, noMusdc: 6 },
] as const;

interface SeededMarket {
  name: string;
  pda: string;
  marketId: string;
  endTs: number;
  durationSecs: number;
  strike: number;
  createSignature: string;
  trades: { side: "YES" | "NO"; musdc: number; tokensOut: number; signature: string }[];
}

async function main() {
  const connection = new Connection(DEVNET.rpc, "confirmed");
  const demo = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(DEMO_PATH, "utf8")) as number[]),
  );
  console.log("demo wallet:", demo.publicKey.toBase58());
  const client = createBurnerClient(connection, demo);

  // 1. Balances (+ faucet top-up only if low).
  let bal = await getBalances(connection, demo.publicKey);
  console.log("balances before:", bal);
  let toppedUp = false;
  if (bal.usdc < 300 || bal.sol < 0.1) {
    console.log("balance low — asking the faucet…");
    const fund = await fundBurner(connection, demo.publicKey);
    console.log("faucet:", JSON.stringify(fund));
    if (!fund.funded) throw new Error(`faucet refused: ${fund.reason}`);
    toppedUp = true;
    bal = await getBalances(connection, demo.publicKey);
    console.log("balances after faucet:", bal);
  }
  const needMusdc = PLAN.length * STRIKE_SEED_USDC +
    PLAN.reduce((s, p) => s + p.yesMusdc + p.noMusdc, 0);
  if (bal.usdc < needMusdc) throw new Error(`not enough mUSDC: ${bal.usdc} < ${needMusdc}`);
  if (bal.sol < 0.05) throw new Error(`not enough SOL for fees: ${bal.sol}`);

  // 2. Live SOL spot -> strikes.
  const spot = await fetchSpotPrice("SOL", connection);
  const baseStrike = roundStrike("SOL", spot);
  console.log(`live SOL spot $${spot.toFixed(2)} -> base strike $${baseStrike.toFixed(2)}`);

  const seeded: SeededMarket[] = [];
  let volumeMusdc = 0;

  for (const [i, p] of PLAN.entries()) {
    const strike = baseStrike + p.strikeOffset;
    const endTs = nowSecs() + p.durationSecs;
    const name = strikeMarketName("SOL", strike, endTs);
    console.log(`\n[M${i + 1}] creating ${name} (${p.durationSecs}s, strike $${strike.toFixed(2)})`);
    const created = await client.send.createMarket({
      name,
      durationSecs: p.durationSecs,
      initialPriceBps: 5000,
      depositUsdc: STRIKE_SEED_USDC,
    });
    const pda = new PublicKey(created.marketPda);
    console.log(`  market created: PDA ${created.marketPda} id ${created.marketId}`);
    console.log(`  create tx: ${SOLSCAN}${created.signature}`);

    // 4. Trade both sides, varied amounts.
    const trades: SeededMarket["trades"] = [];
    let accounts = await fetchMarkets(client, [pda]);
    let market = accounts[0];
    if (!market) throw new Error(`created market M${i + 1} not readable`);
    for (const [dir, musdc, side] of [
      ["usdcToYes", p.yesMusdc, "YES"],
      ["usdcToNo", p.noMusdc, "NO"],
    ] as const) {
      const amount = musdc * 1_000_000;
      const q = quoteSwap(market, dir, amount);
      const sig = await client.send.swap(pda, dir, amount, minOutput(q));
      const tokensOut = q.out / 1e6;
      console.log(`  bought ${side} ${musdc} mUSDC -> ~${tokensOut.toFixed(2)} tokens, tx ${SOLSCAN}${sig}`);
      trades.push({ side, musdc, tokensOut, signature: sig });
      volumeMusdc += musdc;
      accounts = await fetchMarkets(client, [pda]);
      market = accounts[0] ?? market;
    }
    seeded.push({
      name,
      pda: created.marketPda,
      marketId: String(created.marketId),
      endTs,
      durationSecs: p.durationSecs,
      strike,
      createSignature: created.signature,
      trades,
    });
  }

  // 6. Verify on-chain: all 4 live, unresolved, both sides traded, wallet holds YES+NO.
  console.log("\nverifying on-chain…");
  const pdas = seeded.map((s) => new PublicKey(s.pda));
  const fetched = await fetchPredictMarketsByPda(client, pdas, { includeExpired: true });
  if (fetched.length !== 4) throw new Error(`expected 4 markets, fetched ${fetched.length}`);
  for (const [i, m] of fetched.entries()) {
    const yesDist = Number(m.raw.totalYesDistributed.toString()) / 1e6;
    const noDist = Number(m.raw.totalNoDistributed.toString()) / 1e6;
    const bals = await marketBalances(connection, client, m.pda, demo.publicKey);
    console.log(
      `  [M${i + 1}] ${m.name}: resolved=${m.resolved} expired=${m.expired} ` +
        `yesDist=${yesDist.toFixed(2)} noDist=${noDist.toFixed(2)} ` +
        `wallet YES=${bals.yes.toFixed(2)} NO=${bals.no.toFixed(2)}`,
    );
    if (m.resolved) throw new Error(`M${i + 1} unexpectedly resolved`);
    if (m.expired) throw new Error(`M${i + 1} unexpectedly expired`);
    if (yesDist <= 0 || noDist <= 0) throw new Error(`M${i + 1} missing trades on a side`);
    if (bals.yes <= 0 || bals.no <= 0) throw new Error(`M${i + 1} wallet holds no tokens on a side`);
  }
  const live = await listPredictMarkets(client);
  const liveIds = new Set(live.markets.map((m) => m.pda.toBase58()));
  const visible = seeded.filter((s) => liveIds.has(s.pda)).length;
  console.log(`live list: ${live.totalLive} live markets, ${visible}/4 seeded visible in top-100`);

  bal = await getBalances(connection, demo.publicKey);
  console.log("balances after:", bal);

  const record = {
    seededAt: new Date().toISOString(),
    demoWallet: demo.publicKey.toBase58(),
    spotAtSeed: spot,
    baseStrike,
    markets: seeded,
    totals: {
      marketsCreated: seeded.length,
      seedMusdc: PLAN.length * STRIKE_SEED_USDC,
      tradeVolumeMusdc: volumeMusdc,
      totalMusdcCommitted: PLAN.length * STRIKE_SEED_USDC + volumeMusdc,
    },
    toppedUp,
    balancesAfter: bal,
    note: "Left live and UNRESOLVED for judges to trade and resolve with 'Resolve with Pyth'.",
  };
  fs.writeFileSync(RECORD_OUT, JSON.stringify(record, null, 2));
  console.log("record saved:", RECORD_OUT);
  console.log(
    `SEED OK — ${seeded.length} markets, ${volumeMusdc} mUSDC traded, ` +
      `${PLAN.length * STRIKE_SEED_USDC} mUSDC seeded. All live, unresolved, both sides traded.`,
  );
}

main().catch((e) => {
  console.error("SEED FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});

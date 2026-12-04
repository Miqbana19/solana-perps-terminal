/**
 * Dec 6 milestone verification (devnet, run from the repo root):
 *   ./node_modules/.bin/tsc scripts/verify-devnet.ts --outDir /tmp/verify-out \
 *     --module commonjs --target es2022 --esModuleInterop --skipLibCheck \
 *     --moduleResolution node
 *   node /tmp/verify-out/verify-devnet.js
 *
 * 1. Checks wallet2 (6fYkpp...) SOL + mUSDC.
 * 2. Buys 5 mUSDC of YES on a live market, confirms on-chain, checks YES balance.
 * 3. Sells all YES back, confirms on-chain.
 * 4. Creates a test market (50 mUSDC deposit), confirms it on-chain + in the list.
 * Writes a JSON summary to /tmp/verify-devnet-result.json.
 */
import * as fs from "fs";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { createBurnerClient, DEVNET, getBalances } from "../lib/pm-amm/burner";
import { listPredictMarkets, marketBalances, readOnlyClient } from "../lib/predict";
import { quoteSwap, minOutput } from "../lib/pm-amm/pm-amm-helpers";

const WALLET_PATH =
  "/home/hatch/workspace/hackathons/solana-perps-terminal-devnet-wallets/devnet-wallet2.json";
const OUT = "/tmp/verify-devnet-result.json";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const secret = JSON.parse(fs.readFileSync(WALLET_PATH, "utf8")) as number[];
  const kp = Keypair.fromSecretKey(Uint8Array.from(secret));
  const connection = new Connection(DEVNET.rpc, "confirmed");
  const result: Record<string, unknown> = {
    wallet: kp.publicKey.toBase58(),
    steps: [] as Record<string, unknown>[],
  };
  const step = (name: string, data: Record<string, unknown>) => {
    console.log(`\n=== ${name} ===`);
    console.log(JSON.stringify(data, null, 2));
    (result.steps as Record<string, unknown>[]).push({ name, ...data });
  };

  // 0. Balances
  const bal0 = await getBalances(connection, kp.publicKey);
  step("balances-before", { ...bal0 });
  if (bal0.sol < 0.1) throw new Error("not enough SOL for fees");
  if (bal0.usdc < 100) throw new Error("not enough mUSDC");

  const client = createBurnerClient(connection, kp);

  // 1. Pick a live market: soonest-expiring with a sane price and some liquidity.
  const ro = readOnlyClient();
  const { markets, totalLive } = await listPredictMarkets(ro);
  console.log(`\nlive markets: ${totalLive} (showing ${markets.length})`);
  const candidates = markets
    .filter((m) => m.price > 0.05 && m.price < 0.95 && m.lEff > 1e6)
    .slice(0, 5)
    .map((m) => ({
      name: m.name,
      pda: m.pda.toBase58(),
      yesPct: +(m.price * 100).toFixed(1),
      secondsLeft: m.secondsLeft,
      lEff: Math.round(m.lEff),
    }));
  console.log("candidates:", JSON.stringify(candidates, null, 2));
  const picked = markets.find((m) => m.price > 0.05 && m.price < 0.95 && m.lEff > 1e6);
  if (!picked) throw new Error("no suitable live market found");
  step("market-picked", {
    name: picked.name,
    pda: picked.pda.toBase58(),
    yesPct: +(picked.price * 100).toFixed(1),
  });

  // 2. Buy 5 mUSDC of YES.
  const buyAmt = 5_000_000;
  const qBuy = quoteSwap(picked.raw, "usdcToYes", buyAmt);
  const sigBuy = await client.send.swap(picked.pda, "usdcToYes", buyAmt, minOutput(qBuy));
  await connection.confirmTransaction(sigBuy, "confirmed");
  await sleep(2000);
  const balAfterBuy = await marketBalances(connection, ro, picked.pda, kp.publicKey);
  step("buy-yes", {
    amountMusdc: 5,
    quotedYesOut: qBuy.out / 1e6,
    feeMusdc: qBuy.fee / 1e6,
    signature: sigBuy,
    explorer: `https://explorer.solana.com/tx/${sigBuy}?cluster=devnet`,
    yesBalance: balAfterBuy.yes,
    noBalance: balAfterBuy.no,
  });
  if (balAfterBuy.yes <= 0) throw new Error("YES balance is 0 after buy — swap did not land");

  // 3. Sell all YES back.
  const rawYes = Math.floor(balAfterBuy.yes * 1e6);
  const qSell = quoteSwap(picked.raw, "yesToUsdc", rawYes);
  const sigSell = await client.send.swap(picked.pda, "yesToUsdc", rawYes, minOutput(qSell));
  await connection.confirmTransaction(sigSell, "confirmed");
  await sleep(2000);
  const balAfterSell = await marketBalances(connection, ro, picked.pda, kp.publicKey);
  const bal1 = await getBalances(connection, kp.publicKey);
  step("sell-yes", {
    soldYes: balAfterBuy.yes,
    quotedMusdcOut: qSell.out / 1e6,
    signature: sigSell,
    explorer: `https://explorer.solana.com/tx/${sigSell}?cluster=devnet`,
    yesBalance: balAfterSell.yes,
    balancesAfter: bal1,
  });

  // 4. Create a test market.
  const { marketPda } = await client.send.createMarket({
    name: "PerpPredict E2E: SOL above $70 on Dec 31, 2026?",
    durationSecs: 7 * 86400,
    initialPriceBps: 5000,
    depositUsdc: 50,
  });
  await sleep(3000);
  const created = await ro.program.account.market.fetch(new PublicKey(marketPda));
  const relist = await listPredictMarkets(ro);
  const found = relist.markets.find((m) => m.pda.toBase58() === marketPda);
  step("create-market", {
    marketPda,
    explorer: `https://explorer.solana.com/address/${marketPda}?cluster=devnet`,
    fetchedOnChain: !!created,
    appearsInList: !!found,
    listName: found?.name ?? null,
  });

  result.ok = true;
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(`\nALL STEPS PASSED — summary written to ${OUT}`);
}

main().catch((e) => {
  console.error("\nFAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});

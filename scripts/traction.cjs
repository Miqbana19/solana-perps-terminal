/**
 * Traction snapshot — REAL on-chain devnet numbers for PerpPredict.
 * Run:  node scripts/traction.cjs
 *
 * Counts, for the two wallets this app uses (shared demo burner +
 * test/funding wallet): pm-AMM swaps (trades), mUSDC volume (sum of
 * |mUSDC balance delta| per swap tx), markets created, and the distinct
 * wallets. Also counts all live devnet markets and samples the
 * totalYesDistributed/totalNoDistributed distribution (the on-chain
 * activity proxy used for the risk badge thresholds).
 * Writes JSON to /tmp/traction-result.json. Never prints a secret key.
 */
const fs = require("fs");
const { Connection, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient, i80f48ToNumber } = require("@pm-amm/sdk");

const RPC = "https://api.devnet.solana.com";
const PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
const WALLETS = [
  { label: "demo", addr: "27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj" },
  { label: "test", addr: "6fYkppWXo9eevaupfNLwxdKHauTTxAkdpeieLi8EZj1r" },
];
const OUT = "/tmp/traction-result.json";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const result = { program: PROGRAM.toBase58(), wallets: [] };
  let totalTrades = 0;
  let totalVolumeMusdc = 0;
  const createdMarkets = [];
  const traders = new Set();

  for (const w of WALLETS) {
    const owner = new PublicKey(w.addr);
    const sigs = await conn.getSignaturesForAddress(owner, { limit: 100 });
    console.log(`\n=== ${w.label} ${w.addr}: ${sigs.length} signatures ===`);
    const per = { label: w.label, address: w.addr, sigCount: sigs.length, swaps: 0, volumeMusdc: 0, creates: 0, txs: [] };
    for (const s of sigs) {
      const tx = await conn.getParsedTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      await sleep(120); // devnet RPC rate limit
      if (!tx || tx.meta?.err) continue;
      const progIds = new Set();
      for (const ix of tx.transaction.message.instructions) {
        if (ix.programId) progIds.add(ix.programId.toBase58());
      }
      for (const inner of tx.meta?.innerInstructions ?? []) {
        for (const ix of inner.instructions) {
          if (ix.programId) progIds.add(ix.programId.toBase58());
        }
      }
      if (!progIds.has(PROGRAM.toBase58())) continue;
      // mUSDC delta for this wallet (token balance change on its mUSDC ATA)
      let delta = 0;
      const pre = tx.meta?.preTokenBalances ?? [];
      const post = tx.meta?.postTokenBalances ?? [];
      const byKey = new Map();
      for (const b of pre) if (b.mint === USDC_MINT && b.owner === w.addr) byKey.set(String(b.accountIndex), Number(b.uiTokenAmount.uiAmount ?? 0));
      for (const b of post) {
        if (b.mint === USDC_MINT && b.owner === w.addr) {
          const before = byKey.get(String(b.accountIndex)) ?? 0;
          delta += Number(b.uiTokenAmount.uiAmount ?? 0) - before;
        }
      }
      const logs = (tx.meta?.logMessages ?? []).join(" ");
      // Market creation logs "Instruction: InitializeMarket" (+DepositLiquidity);
      // a swap logs "Instruction: Swap". The 50 mUSDC seed deposit is the
      // create's collateral, NOT trading volume.
      const isCreate = /Instruction: InitializeMarket/i.test(logs);
      const entry = { sig: s.signature, kind: isCreate ? "create" : "swap", usdcDelta: +delta.toFixed(3) };
      if (isCreate) {
        per.creates++;
        createdMarkets.push({ wallet: w.label, sig: s.signature });
      } else {
        per.swaps++;
        totalTrades++;
        totalVolumeMusdc += Math.abs(delta);
        per.volumeMusdc += Math.abs(delta);
        traders.add(w.addr);
      }
      per.txs.push(entry);
      console.log(`  ${entry.kind} ${s.signature.slice(0, 16)}… usdcDelta=${delta.toFixed(3)}`);
    }
    result.wallets.push(per);
  }

  // Live markets on devnet (all, incl. expired) + activity distribution.
  const dummy = new Wallet({ publicKey: PublicKey.default });
  const provider = new AnchorProvider(conn, dummy, { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM, new PublicKey(USDC_MINT));
  const accounts = await client.fetchAllMarkets(443);
  const now = Math.floor(Date.now() / 1000);
  const all = [];
  for (const acc of accounts) {
    if (!acc) continue;
    const m = acc.account;
    const endTs = m.endTs.toNumber();
    const secondsLeft = Math.max(endTs - now, 0);
    all.push({
      pda: acc.publicKey.toBase58(),
      name: m.name ? String.fromCharCode(...m.name).replace(/\0/g, "") : "",
      distributed: Number(m.totalYesDistributed.toString()) + Number(m.totalNoDistributed.toString()),
      secondsLeft,
      expired: secondsLeft === 0,
      resolved: m.resolved,
    });
  }
  const live = all.filter((m) => !m.resolved && !m.expired);
  const distVals = live.map((d) => d.distributed / 1e6).sort((a, b) => a - b);
  const quant = (q) => (distVals.length ? distVals[Math.min(distVals.length - 1, Math.floor(q * distVals.length))] : 0);
  result.totals = {
    trades: totalTrades,
    volumeMusdc: +totalVolumeMusdc.toFixed(3),
    uniqueWallets: traders.size,
    marketsCreated: createdMarkets.length,
    createdMarkets,
    liveMarketsOnDevnet: live.length,
    allMarketsOnDevnet: all.length,
  };
  result.distribution = {
    marketsSampled: live.length,
    distributedTokensP10: +quant(0.1).toFixed(2),
    distributedTokensP50: +quant(0.5).toFixed(2),
    distributedTokensP90: +quant(0.9).toFixed(2),
    zeroDistributed: live.filter((d) => d.distributed === 0).length,
    sampleLow: live.slice().sort((a, b) => a.distributed - b.distributed).slice(0, 5),
    sampleHigh: live.slice().sort((a, b) => b.distributed - a.distributed).slice(0, 5),
  };
  console.log("\n=== TOTALS ===");
  console.log(JSON.stringify(result.totals, null, 2));
  console.log("\n=== DISTRIBUTION ===");
  console.log(JSON.stringify(result.distribution, null, 2));
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(`\nWrote ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

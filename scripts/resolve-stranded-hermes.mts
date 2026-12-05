/**
 * Resolve the STRANDED first test market via the Hermes path (devnet).
 *
 *   npx tsx scripts/resolve-stranded-hermes.mts
 *
 * Market: "SOL > 57.00 @ 2026-12-05T04:55:24Z", PDA
 * vihGbLPoniN1UzEerigi9kdxzz4PXMDVLHGekhDn9jc, ID 3104274297096.
 * It expired 11:55:24 WIB and is stuck past the on-chain push-feed 5-min
 * guard window — only an exact-at-expiry Hermes proof can resolve it now.
 *
 * Flow (all with the shared demo wallet 27i9cz3i…WeZj, authority of the
 * market):
 *   1. Fetch the market on-chain and use ITS endTs (authoritative — do
 *      not hardcode the timestamp).
 *   2. Fetch the Hermes proof from the DEPLOYED /api/pyth-price route
 *      (this is the live route verification: the Pyth key lives in Vercel,
 *      never locally). Verify source "hermes" + VAA + publishTime inside
 *      the Hermes guard window [endTs, endTs+120s].
 *   3. Resolve with the shared `resolveStrikeMarket` flow, passing the
 *      route-fetched proof (same guard, same proof doc as the UI button).
 *   4. Verify on-chain resolved state, then claim winnings IF the demo
 *      wallet holds winning-side tokens (skip otherwise — the market was
 *      created from the browser test and may hold no tokens).
 *   5. Write the proof JSON to the goal folder (NOT the repo) and print
 *      every tx + the verification summary to stdout.
 *
 * No secrets are printed or stored. Exit 0 only if the market resolves
 * on-chain with a Hermes proof.
 */
import * as fs from "fs";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddress } from "@solana/spl-token";
import { decodeName } from "@pm-amm/sdk";
import {
  DEVNET,
  createBurnerClient,
  getBalances,
} from "../lib/pm-amm/burner.ts";
import { fetchMarkets } from "../lib/pm-amm/pm-amm-helpers.ts";
import { resolveStrikeMarket, type PythProofDoc } from "../lib/strike.ts";
import type { PythPriceProof } from "../lib/pyth.ts";

const DEMO_PATH =
  "/home/hatch/workspace/hackathons/solana-perps-terminal-devnet-wallets/devnet-demo-burner.json";
const PROOF_OUT =
  "/home/hatch/workspace/goals/solana-perps-terminal-monitor-and-improve/files/pyth-hermes-resolve-proof.json";
const ROUTE_BASE =
  process.env.PYTH_PRICE_ROUTE_BASE ?? "https://solana-perps-terminal.vercel.app";
const STRANDED_PDA = new PublicKey("vihGbLPoniN1UzEerigi9kdxzz4PXMDVLHGekhDn9jc");
const EXPECTED_NAME = "SOL > 57.00 @ 2026-12-05T04:55:24Z";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iso = (ts: number) => new Date(ts * 1000).toISOString();
const SOLSCAN = "https://solscan.io/tx/";

/** Token balance of `owner` for `mint` (0 when no token account exists). */
async function tokenBalance(
  connection: Connection,
  owner: PublicKey,
  mint: PublicKey,
): Promise<number> {
  try {
    const ata = await getAssociatedTokenAddress(mint, owner);
    const bal = await connection.getTokenAccountBalance(ata);
    return Number(bal.value.amount) / Math.pow(10, bal.value.decimals);
  } catch {
    return 0;
  }
}

async function main() {
  const connection = new Connection(DEVNET.rpc, "confirmed");
  const demo = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(DEMO_PATH, "utf8")) as number[]),
  );
  console.log("demo wallet:", demo.publicKey.toBase58());
  const client = createBurnerClient(connection, demo);

  // 1. Market on-chain (authoritative endTs).
  const accounts = await fetchMarkets(client, [STRANDED_PDA]);
  const market = accounts[0];
  if (!market) throw new Error("stranded market not readable on-chain");
  const marketName = decodeName(market.name);
  const endTs = market.endTs.toNumber();
  console.log(
    `market: ${marketName} endTs=${endTs} (${iso(endTs)}) resolved=${market.resolved} authority=${market.authority.toBase58()}`,
  );
  if (marketName !== EXPECTED_NAME) throw new Error(`name mismatch: ${marketName}`);
  if (market.resolved) throw new Error("market already resolved — nothing to do");
  if (!market.authority.equals(demo.publicKey)) {
    throw new Error("demo wallet is not the market authority — cannot resolve");
  }
  const bal = await getBalances(connection, demo.publicKey);
  console.log("balances before:", bal);
  if (bal.sol < 0.05) throw new Error(`not enough SOL for fees: ${bal.sol}`);

  // 2. Hermes proof from the DEPLOYED route (live route verification).
  const routeUrl = `${ROUTE_BASE}/api/pyth-price?asset=SOL&publishTime=${endTs}`;
  console.log("fetching Hermes proof from:", routeUrl);
  let proof: PythPriceProof | null = null;
  let lastRouteErr = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(routeUrl);
      const body = (await res.json()) as Record<string, unknown>;
      if (!res.ok) throw new Error(`route ${res.status}: ${String(body.error ?? "unknown")}`);
      const p = body as unknown as PythPriceProof;
      if (p.source !== "hermes") throw new Error(`route returned source ${p.source}, not hermes`);
      if (typeof p.price !== "number" || !p.vaa || !p.hermesUrl) {
        throw new Error("route proof missing price/vaa/hermesUrl");
      }
      proof = p;
      break;
    } catch (e) {
      lastRouteErr = e instanceof Error ? e.message : String(e);
      console.log(`route attempt ${attempt} failed: ${lastRouteErr}`);
      if (attempt < 3) await sleep(10_000);
    }
  }
  if (!proof) throw new Error(`Hermes route failed: ${lastRouteErr}`);
  if (!proof.vaa || !proof.hermesUrl) throw new Error("route proof missing vaa/hermesUrl");
  console.log(
    `HERMES PROOF OK — SOL $${proof.price.toFixed(2)} (conf ${proof.conf}) ` +
      `publish_time ${proof.publishTime} (${iso(proof.publishTime)}) vaa ${proof.vaa.slice(0, 24)}…`,
  );
  console.log("hermesUrl:", proof.hermesUrl);
  if (proof.publishTime < endTs || proof.publishTime > endTs + 120) {
    throw new Error(`Hermes publish_time ${proof.publishTime} outside guard window [${endTs}, ${endTs + 120}]`);
  }

  // 3. Resolve with the shared flow, passing the route-fetched proof.
  let proofDoc: PythProofDoc | null = null;
  let resolveSig = "";
  let lastErr = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await resolveStrikeMarket(client, STRANDED_PDA, marketName, endTs, connection, proof);
      if (!res.ok) {
        lastErr = `guard refused: ${res.decision.reason} — ${res.decision.detail}`;
        console.log(`resolve attempt ${attempt}: ${lastErr}`);
        break; // guard refusal is final — the proof is what it is, retrying changes nothing.
      }
      proofDoc = res.proofDoc ?? null;
      resolveSig = res.signature ?? "";
      console.log(
        `RESOLVED ${res.side?.toUpperCase()} — Pyth SOL $${res.proof?.price.toFixed(2)} ` +
          `(strike $57.00) at publish_time ${res.proof?.publishTime} (${iso(res.proof?.publishTime ?? 0)}, source ${res.proof?.source})`,
      );
      console.log("resolve tx:", SOLSCAN + resolveSig);
      break;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
      console.log(`resolve attempt ${attempt} error: ${lastErr}`);
      if (attempt < 3) await sleep(15_000);
    }
  }
  if (!proofDoc) throw new Error(`could not resolve: ${lastErr}`);
  if (proofDoc.pyth.source !== "hermes") throw new Error(`proof source is ${proofDoc.pyth.source}, not hermes`);

  // 4. Verify on-chain state, then claim IF the wallet holds winning tokens.
  const after = await fetchMarkets(client, [STRANDED_PDA]);
  const m2 = after[0];
  console.log("on-chain after resolve: resolved=", m2?.resolved, "winningSide=", m2?.winningSide, "(1=YES, 2=NO)");
  if (!m2?.resolved) throw new Error("market not resolved on-chain");
  const winningSide = proofDoc.side;
  const winningMint = winningSide === "yes" ? m2.yesMint : m2.noMint;
  const winningBal = await tokenBalance(connection, demo.publicKey, winningMint);
  console.log(`demo wallet holds ${winningBal} ${winningSide.toUpperCase()} tokens`);
  let claimSig = "";
  if (winningBal > 0) {
    claimSig = await client.send.claimWinnings(STRANDED_PDA);
    console.log("claimed winnings. tx:", SOLSCAN + claimSig);
  } else {
    console.log("no winning tokens held — skipping claim");
  }
  const balAfter = await getBalances(connection, demo.publicKey);
  console.log("balances after:", balAfter);

  // 5. Record the proof (goal folder, NOT the repo).
  const record = {
    ...proofDoc,
    claimSignature: claimSig || null,
    marketId: "3104274297096",
    demoWallet: demo.publicKey.toBase58(),
    routeUrl,
    hermesRunAt: new Date().toISOString(),
  };
  fs.writeFileSync(PROOF_OUT, JSON.stringify(record, null, 2));
  console.log("proof saved:", PROOF_OUT);
  console.log("HERMES RESOLVE OK — stranded market resolved with an exact-at-expiry Hermes proof.");
}

main().catch((e) => {
  console.error("HERMES RESOLVE FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});

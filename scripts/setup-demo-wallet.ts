/**
 * Create + fund the shared demo burner wallet (devnet):
 *   - new keypair -> ~/workspace/hackathons/solana-perps-terminal-devnet-wallets/devnet-demo-burner.json (mode 600)
 *   - 1,000 mUSDC from the pm-AMM faucet
 *   - 0.5 SOL transferred from wallet2 (6fYkpp...)
 * Prints the address (report it) — NEVER print the secret key.
 */
import * as fs from "fs";
import { Connection, Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { DEVNET, getBalances } from "../lib/pm-amm/burner";

const WALLETS_DIR =
  "/home/hatch/workspace/hackathons/solana-perps-terminal-devnet-wallets";
const FUNDER_PATH = `${WALLETS_DIR}/devnet-wallet2.json`;
const DEMO_PATH = `${WALLETS_DIR}/devnet-demo-burner.json`;

async function main() {
  const connection = new Connection(DEVNET.rpc, "confirmed");
  const funder = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(FUNDER_PATH, "utf8")) as number[]),
  );

  let demo: Keypair;
  if (fs.existsSync(DEMO_PATH)) {
    demo = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(DEMO_PATH, "utf8")) as number[]));
    console.log("reusing existing demo wallet:", demo.publicKey.toBase58());
  } else {
    demo = Keypair.generate();
    fs.writeFileSync(DEMO_PATH, JSON.stringify(Array.from(demo.secretKey)));
    fs.chmodSync(DEMO_PATH, 0o600);
    console.log("created demo wallet:", demo.publicKey.toBase58());
  }

  const before = await getBalances(connection, demo.publicKey);
  console.log("balances before:", before);

  // 1. mUSDC from the faucet (fresh wallet => should succeed).
  if (before.usdc < 100) {
    const res = await fetch(DEVNET.faucetUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: demo.publicKey.toBase58(), role: "player" }),
    });
    const body = await res.json();
    console.log("faucet:", res.status, JSON.stringify(body));
    if (res.ok) await connection.confirmTransaction(body.signature, "confirmed");
  } else {
    console.log("mUSDC already funded, skipping faucet");
  }

  // 2. SOL from wallet2 (faucet SOL reserve is empty).
  const afterFaucet = await getBalances(connection, demo.publicKey);
  if (afterFaucet.sol < 0.1) {
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: funder.publicKey,
        toPubkey: demo.publicKey,
        lamports: 500_000_000, // 0.5 SOL
      }),
    );
    const sig = await connection.sendTransaction(tx, [funder]);
    await connection.confirmTransaction(sig, "confirmed");
    console.log("SOL transfer sig:", sig);
  } else {
    console.log("SOL already funded, skipping transfer");
  }

  const after = await getBalances(connection, demo.publicKey);
  console.log("balances after:", after);
  console.log("DEMO_WALLET_ADDRESS=" + demo.publicKey.toBase58());
  console.log("NOTE: secret key is ONLY in " + DEMO_PATH + " (mode 600). Never commit it.");
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});

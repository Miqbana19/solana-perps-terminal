/**
 * Claim winnings for one PDA (or any) market with the demo wallet.
 * Standalone recovery helper — the E2E (scripts/pda-e2e.mts) claims inline;
 * use this when a resolve finished but the claim step was interrupted.
 *
 * Usage: npx tsx scripts/pda-claim.mts <marketPda>
 * Env: DEMO_KEYPAIR_PATH (default: devnet-demo-burner.json).
 * Devnet only.
 */
import * as fs from "fs";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";

const marketPda = process.argv[2];
if (!marketPda) {
  console.error("usage: npx tsx scripts/pda-claim.mts <marketPda>");
  process.exit(1);
}
const conn = new Connection(process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com", "confirmed");
const trader = Keypair.fromSecretKey(
  Uint8Array.from(
    JSON.parse(
      fs.readFileSync(
        process.env.DEMO_KEYPAIR_PATH ||
          "/home/hatch/workspace/hackathons/solana-perps-terminal-devnet-wallets/devnet-demo-burner.json",
        "utf8",
      ),
    ),
  ),
);
const provider = new AnchorProvider(conn, new Wallet(trader), {
  commitment: "confirmed",
});
const client = PmAmmClient.fromProvider(
  provider,
  new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
  new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
);
const sig = await client.send.claimWinnings(new PublicKey(marketPda));
console.log("CLAIM_SIG", sig);

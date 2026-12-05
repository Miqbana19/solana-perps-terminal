/**
 * Verify Track-by-PDA numeric-ID lookup (read-only, devnet).
 *
 *   npx tsx scripts/verify-track-numeric.mts [marketId]
 *
 * (tsx, not plain node: lib/predict.ts has extensionless relative imports
 * that Node's ESM loader cannot resolve.)
 *
 * Default marketId: 3104274297096 — the stranded test market
 * "SOL > 57.00 @ 2026-12-05T04:55:24Z" from the Dec 5 button test, which
 * dropped off the 100-live list after expiry and could not be re-found in
 * the UI. Uses the exact path the UI uses (fetchPredictMarketById: derive
 * the PDA from the numeric ID, fetch it directly, include expired).
 * Also checks a bogus ID returns null. Never resolves anything.
 * Exit 0 only if the stranded market is found with the expected name.
 */
import { readOnlyClient, fetchPredictMarketById } from "../lib/predict.ts";

const STRANDED_ID = process.argv[2] ? BigInt(process.argv[2]) : BigInt("3104274297096");
const EXPECTED_NAME = "SOL > 57.00 @ 2026-12-05T04:55:24Z";
const BOGUS_ID = BigInt("99999999999999");

async function main() {
  const client = readOnlyClient();
  const m = await fetchPredictMarketById(client, STRANDED_ID);
  if (!m) {
    console.log(`FAIL: no market found for ID ${STRANDED_ID}`);
    process.exit(1);
  }
  console.log(
    JSON.stringify(
      {
        name: m.name,
        marketId: m.marketId,
        pda: m.pda.toBase58(),
        endTs: m.endTs,
        expired: m.expired,
        resolved: m.resolved,
        authority: m.authority,
      },
      null,
      2,
    ),
  );
  if (m.name !== EXPECTED_NAME) {
    console.log(`FAIL: name mismatch — expected ${EXPECTED_NAME}`);
    process.exit(1);
  }
  if (!m.expired || m.resolved) {
    console.log("FAIL: expected the stranded market expired + unresolved");
    process.exit(1);
  }
  const bogus = await fetchPredictMarketById(client, BOGUS_ID);
  if (bogus) {
    console.log(`FAIL: bogus ID ${BOGUS_ID} unexpectedly found ${bogus.name}`);
    process.exit(1);
  }
  console.log(`bogus ID ${BOGUS_ID} correctly returned null`);
  console.log("PASS: numeric-ID lookup finds the stranded market");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * PerpPredict PDA keeper — on-chain auto-resolve for PDA-authority markets.
 *
 * Ported from StrikePulse worker/pda.cjs (HasanAsgap/strikepulse, MIT) and
 * adapted for PerpPredict: program id + config/authority PDAs are derived
 * from this repo's `perppredict_pda` program (see
 * programs/perppredict-pda/target/idl/perppredict_pda.json after build).
 *
 * How it works: markets created through the PDA program carry the program's
 * authority PDA as their pm-AMM authority. Resolution is permissionless:
 * anyone calls `resolve_via_pda` with an on-chain Pyth PriceUpdateV2 whose
 * publish_time is inside [endTs, endTs+120s]; the program checks the price
 * against the strike stored in its MarketConfig and CPIs into pm-AMM
 * `resolve_market` as the PDA signer.
 *
 * This keeper uses the PUSH fallback only (no Pyth API key needed): it
 * polls the sponsored push-feed PriceUpdateV2 accounts and resolves as
 * soon as an in-window update appears. The VAA path (Hermes + receiver
 * SDK) is a future upgrade — see programs/perppredict-pda/src/lib.rs docs.
 *
 * Usage (from the repo root, devnet only):
 *   node scripts/pda-keeper.cjs status [marketId]   — show PDA markets + state
 *   node scripts/pda-keeper.cjs create SOL 600     — create a 600s SOL strike market (spot-rounded)
 *   node scripts/pda-keeper.cjs resolve <marketId> — resolve one expired market now
 *   node scripts/pda-keeper.cjs watch               — poll every 20s, resolve expired PDA markets
 *
 * Env: KEEPER_KEYPAIR_PATH (default: test wallet devnet-wallet2.json),
 *      PDA_PROGRAM_ID (default: read from the built IDL),
 *      SOLANA_RPC_URL (default: https://api.devnet.solana.com).
 * Never prints a keypair. Devnet only — no mainnet, no real money.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const anchor = require("@anchor-lang/core");
const bs58 = require("bs58").default || require("bs58"); // bs58 v6+ is ESM-only
const {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
} = require("@solana/web3.js");
const { PmAmmClient } = require("@pm-amm/sdk");

const PM_AMM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const PYTH_RECEIVER_PROGRAM = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
const TOKEN_METADATA_PROGRAM = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const PRICE_UPDATE_V2_DISCRIMINATOR = "22f123639d7ef4cd";
const MARKET_CONFIG_DISCRIMINATOR = crypto
  .createHash("sha256")
  .update("account:MarketConfig")
  .digest()
  .subarray(0, 8);

const PDA_ALLOWED_FEEDS = new Set([
  "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", // SOL/USD
  "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43", // BTC/USD
]);
const FEED_ACCOUNTS = {
  "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d":
    "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE", // SOL sponsored push
  "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43":
    "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo", // BTC sponsored push
};
const PDA_RESOLVE_WINDOW_SECS = 120;
const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const KEEPER_KEYPAIR_PATH =
  process.env.KEEPER_KEYPAIR_PATH ||
  "/home/hatch/workspace/hackathons/solana-perps-terminal-devnet-wallets/devnet-wallet2.json";
const IDL_PATH = path.join(__dirname, "..", "programs", "perppredict-pda", "target", "idl", "perppredict_pda.json");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadProgramId() {
  if (process.env.PDA_PROGRAM_ID) return new PublicKey(process.env.PDA_PROGRAM_ID);
  const idl = JSON.parse(fs.readFileSync(IDL_PATH, "utf8"));
  return new PublicKey(idl.address || idl.metadata.address);
}

function pda(seeds, programId) {
  return PublicKey.findProgramAddressSync(seeds, programId)[0];
}

function marketIdBuffer(marketId) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(marketId));
  return b;
}

/** All PDAs for one market id. Mirrors the IDL seeds exactly. */
function deriveMarketPdas(programId, marketId) {
  const mid = marketIdBuffer(marketId);
  const market = pda([Buffer.from("market"), mid], PM_AMM_ID);
  const authority = pda([Buffer.from("authority")], programId);
  const config = pda([Buffer.from("config")], programId);
  const yesMint = pda([Buffer.from("yes_mint"), market.toBuffer()], PM_AMM_ID);
  const noMint = pda([Buffer.from("no_mint"), market.toBuffer()], PM_AMM_ID);
  return {
    authority,
    config,
    marketConfig: pda([Buffer.from("market-config"), mid], programId),
    market,
    yesMint,
    noMint,
    vault: pda([Buffer.from("vault"), market.toBuffer()], PM_AMM_ID),
    yesMetadata: pda(
      [Buffer.from("metadata"), TOKEN_METADATA_PROGRAM.toBuffer(), yesMint.toBuffer()],
      TOKEN_METADATA_PROGRAM,
    ),
    noMetadata: pda(
      [Buffer.from("metadata"), TOKEN_METADATA_PROGRAM.toBuffer(), noMint.toBuffer()],
      TOKEN_METADATA_PROGRAM,
    ),
  };
}

/** The single authority check: is this market PDA-owned (resolvable via the PDA program)? */
function isPdaAuthority(programId, authorityPubkey) {
  return new PublicKey(authorityPubkey).equals(pda([Buffer.from("authority")], programId));
}

function randomMarketId() {
  const b = crypto.randomBytes(6);
  return Number(BigInt("0x" + b.toString("hex")));
}

async function isMarketIdFree(conn, marketId) {
  const { market } = deriveMarketPdas(loadProgramId(), marketId);
  return (await conn.getAccountInfo(market)) === null;
}

async function freshMarketId(conn, attempts = 10) {
  for (let i = 0; i < attempts; i++) {
    const id = randomMarketId();
    if (await isMarketIdFree(conn, id)) return id;
  }
  throw new Error(`no free market id after ${attempts} attempts`);
}

function isInResolveWindow(publishTime, endTs) {
  return publishTime >= endTs && publishTime <= endTs + PDA_RESOLVE_WINDOW_SECS;
}

/** Decode a PriceUpdateV2 account buffer (same layout as lib/pyth.ts). */
function decodePriceUpdateV2(data) {
  const buf = Buffer.from(data);
  if (buf.length < 101) throw new Error(`PriceUpdateV2 too short: ${buf.length} bytes`);
  if (buf.subarray(0, 8).toString("hex") !== PRICE_UPDATE_V2_DISCRIMINATOR) {
    throw new Error("not a PriceUpdateV2 account");
  }
  if (buf[40] !== 1) throw new Error("price update is only partly verified");
  return {
    feedId: buf.subarray(41, 73).toString("hex"),
    price: buf.readBigInt64LE(73),
    conf: buf.readBigUInt64LE(81),
    expo: buf.readInt32LE(89),
    publishTime: buf.readBigInt64LE(93),
  };
}

/** Decode a pm-AMM market account: authority + end_ts + resolved + side. */
function decodeMarketAccount(data) {
  const d = Buffer.from(data);
  return {
    authority: new PublicKey(d.subarray(8, 40)).toBase58(),
    endTs: Number(d.readBigInt64LE(184)),
    resolved: d[312],
    winningSide: d[313],
    bump: d[314],
  };
}

/** Decode a MarketConfig account written by the PDA program. */
function decodeMarketConfig(data) {
  const d = Buffer.from(data);
  return {
    market: new PublicKey(d.subarray(8, 40)).toBase58(),
    marketId: Number(d.readBigUInt64LE(40)),
    feedId: d.subarray(48, 80).toString("hex"),
    strikePrice: d.readBigInt64LE(80),
    strikeExponent: d.readInt32LE(88),
    endTs: Number(d.readBigInt64LE(92)),
    bump: d[100],
  };
}

/** Anchor program instance for perppredict_pda (IDL built by `anchor build`). */
function loadPdaProgram(conn, walletKeypair) {
  const idl = JSON.parse(fs.readFileSync(IDL_PATH, "utf8"));
  const wallet = new anchor.Wallet(walletKeypair);
  const provider = new anchor.AnchorProvider(conn, wallet, { commitment: "confirmed" });
  return new anchor.Program(idl, provider);
}

function loadKeypair() {
  return Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(KEEPER_KEYPAIR_PATH, "utf8"))),
  );
}

// Anchor .rpc() hangs here (wss broken via this VM's proxy); send + HTTP-confirm.
async function confirmHttp(conn, sig, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await conn.getSignatureStatuses([sig]);
    const st = res.value[0];
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
      if (st.err) throw new Error(`tx failed on-chain: ${JSON.stringify(st.err)} sig ${sig}`);
      return st.confirmationStatus;
    }
    if (st && st.err) throw new Error(`tx failed on-chain: ${JSON.stringify(st.err)} sig ${sig}`);
    await sleep(1000);
  }
  throw new Error(`confirm timeout for sig ${sig}`);
}

async function sendMethod(conn, walletKeypair, method) {
  const tx = await method.transaction();
  tx.feePayer = walletKeypair.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  const signed = await new anchor.Wallet(walletKeypair).signTransaction(tx);
  const sig = await conn.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  await confirmHttp(conn, sig);
  return sig;
}

/**
 * Create a new market under the PDA authority (CPI to pm-AMM
 * initialize_market) and record its strike/feed/end_ts in MarketConfig.
 * `strike` is the human price (e.g. 61.00); scaled by 10^-expo.
 */
async function createPdaMarket({ conn, payer, program, programId, marketId, endTs, name, initialPriceBps = 5000, feedIdHex, strike, strikeExponent }) {
  if (!PDA_ALLOWED_FEEDS.has(feedIdHex.toLowerCase())) {
    throw new Error(`feed ${feedIdHex} is not in the PDA program allowlist (SOL/BTC only)`);
  }
  const pdas = deriveMarketPdas(programId, marketId);
  const feedId = Array.from(Buffer.from(feedIdHex, "hex"));
  const strikeScaled = BigInt(Math.round(strike * Math.pow(10, -strikeExponent)));
  const sig = await sendMethod(
    conn,
    payer,
    program.methods
      .createMarket(
        new anchor.BN(marketId.toString()),
        new anchor.BN(endTs),
        name,
        initialPriceBps,
        feedId,
        new anchor.BN(strikeScaled.toString()),
        strikeExponent,
      )
      .accountsStrict({
        payer: payer.publicKey,
        authority: pdas.authority,
        marketConfig: pdas.marketConfig,
        market: pdas.market,
        collateralMint: USDC_MINT,
        yesMint: pdas.yesMint,
        noMint: pdas.noMint,
        vault: pdas.vault,
        yesMetadata: pdas.yesMetadata,
        noMetadata: pdas.noMetadata,
        tokenMetadataProgram: TOKEN_METADATA_PROGRAM,
        tokenProgram: TOKEN_PROGRAM,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
        pmAmmProgram: PM_AMM_ID,
      }),
  );
  return { marketId, marketPda: pdas.market.toBase58(), signature: sig };
}

/** Read + validate one PriceUpdateV2 account live; null when unusable. */
async function readPriceUpdateAccount(conn, pubkey, feedIdHex) {
  try {
    const info = await conn.getAccountInfo(new PublicKey(pubkey));
    if (!info) return null;
    if (!info.owner.equals(PYTH_RECEIVER_PROGRAM)) return null;
    const d = decodePriceUpdateV2(info.data);
    if (d.feedId !== feedIdHex.toLowerCase()) return null;
    return {
      key: new PublicKey(pubkey).toBase58(),
      publishTime: Number(d.publishTime),
      price: d.price.toString(),
      conf: d.conf.toString(),
      exponent: d.expo,
    };
  } catch {
    return null;
  }
}

/**
 * Pick the best in-window PriceUpdateV2 for a PDA push resolve.
 * The stable sponsored push account (updated in place, never closed) is
 * tried first; then the freshest few fully-verified accounts for the feed.
 */
async function pickPushCandidate(conn, feedIdHex, stableAccountPubkey, endTs) {
  const seen = new Set();
  const candidates = [];
  if (stableAccountPubkey) {
    const stable = await readPriceUpdateAccount(conn, stableAccountPubkey, feedIdHex);
    if (stable && isInResolveWindow(stable.publishTime, endTs)) {
      seen.add(stable.key);
      candidates.push(stable);
    }
  }
  const disc = bs58.encode(Buffer.from([34, 241, 35, 99, 157, 126, 244, 205]));
  const feed = bs58.encode(Buffer.from(feedIdHex, "hex"));
  const accs = await conn.getProgramAccounts(PYTH_RECEIVER_PROGRAM, {
    filters: [
      { memcmp: { offset: 0, bytes: disc } },
      { memcmp: { offset: 41, bytes: feed } },
    ],
  });
  const list = [];
  for (const a of accs) {
    const d = a.account.data;
    if (d[40] !== 1) continue; // Full only
    list.push({ key: a.pubkey.toBase58(), publishTime: Number(d.readBigInt64LE(93)) });
  }
  list.sort((a, b) => b.publishTime - a.publishTime);
  for (const c of list.slice(0, 5)) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    if (isInResolveWindow(c.publishTime, endTs)) candidates.push(c);
  }
  return candidates[0] ?? null;
}

/** Resolve one PDA market from an existing in-window PriceUpdateV2. */
async function resolvePdaMarketWithPushAccount({ conn, caller, program, programId, marketId, priceUpdatePubkey }) {
  const pdas = deriveMarketPdas(programId, marketId);
  const sig = await sendMethod(
    conn,
    caller,
    program.methods
      .resolveViaPda(new anchor.BN(marketId.toString()))
      .accountsStrict({
        caller: caller.publicKey,
        authority: pdas.authority,
        config: pdas.config,
        marketConfig: pdas.marketConfig,
        market: pdas.market,
        priceUpdate: new PublicKey(priceUpdatePubkey),
        pmAmmProgram: PM_AMM_ID,
      }),
  );
  return { signature: sig, priceUpdateAccount: priceUpdatePubkey };
}

/** Seed a PDA market with liquidity through the pm-AMM SDK, confirming over HTTP. */
async function depositLiquidityHttp({ conn, client, marketPda, amountUsdc }) {
  try {
    return await client.send.depositLiquidity(new PublicKey(marketPda), amountUsdc);
  } catch (e) {
    const m = /Check signature (\w+)/.exec(e.message || "");
    if (!m) throw e;
    await confirmHttp(conn, m[1]);
    return m[1];
  }
}

/** All MarketConfig accounts (i.e. all PDA markets) + their on-chain market state. */
async function listPdaMarkets(conn, programId) {
  const accs = await conn.getProgramAccounts(programId, {
    filters: [{ memcmp: { offset: 0, bytes: bs58.encode(MARKET_CONFIG_DISCRIMINATOR) } }],
  });
  const out = [];
  for (const a of accs) {
    const cfg = decodeMarketConfig(a.account.data);
    let market = null;
    try {
      const info = await conn.getAccountInfo(new PublicKey(cfg.market));
      if (info) market = decodeMarketAccount(info.data);
    } catch { /* market account may not exist yet */ }
    out.push({ ...cfg, marketPda: cfg.market, market, configPda: a.pubkey.toBase58() });
  }
  out.sort((x, y) => y.endTs - x.endTs);
  return out;
}

module.exports = {
  PM_AMM_ID,
  USDC_MINT,
  PYTH_RECEIVER_PROGRAM,
  PDA_ALLOWED_FEEDS,
  FEED_ACCOUNTS,
  PDA_RESOLVE_WINDOW_SECS,
  deriveMarketPdas,
  isPdaAuthority,
  randomMarketId,
  freshMarketId,
  isInResolveWindow,
  decodePriceUpdateV2,
  decodeMarketAccount,
  decodeMarketConfig,
  loadPdaProgram,
  loadProgramId,
  loadKeypair,
  confirmHttp,
  sendMethod,
  createPdaMarket,
  depositLiquidityHttp,
  pickPushCandidate,
  resolvePdaMarketWithPushAccount,
  listPdaMarkets,
};

// ------------------------------- CLI -------------------------------------
const FEEDS = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
};

async function readPushPrice(conn, asset) {
  const feedId = FEEDS[asset];
  const info = await conn.getAccountInfo(new PublicKey(FEED_ACCOUNTS[feedId]));
  if (!info) throw new Error(`no push account for ${asset}`);
  const d = decodePriceUpdateV2(info.data);
  return { price: Number(d.price) * Math.pow(10, d.expo), expo: d.expo, publishTime: Number(d.publishTime) };
}

async function cmdStatus(marketId) {
  const conn = new Connection(RPC, "confirmed");
  const programId = loadProgramId();
  console.log("program:", programId.toBase58());
  console.log("authority PDA:", pda([Buffer.from("authority")], programId).toBase58());
  console.log("config PDA:", pda([Buffer.from("config")], programId).toBase58());
  const markets = await listPdaMarkets(conn, programId);
  const rows = marketId ? markets.filter((m) => String(m.marketId) === String(marketId)) : markets;
  if (rows.length === 0) { console.log(marketId ? `no PDA market ${marketId}` : "no PDA markets yet"); return; }
  const now = Math.floor(Date.now() / 1000);
  for (const m of rows) {
    const st = m.market
      ? m.market.resolved
        ? `RESOLVED ${m.market.winningSide === 1 ? "YES" : "NO"}`
        : m.market.endTs <= now
          ? "EXPIRED-UNRESOLVED"
          : `live, ${m.market.endTs - now}s left`
      : "market account missing";
    console.log(`#${m.marketId} ${m.marketPda} strike ${m.strikePrice} exp ${m.strikeExponent} endTs ${m.endTs} (${new Date(m.endTs * 1000).toISOString()}) feed ${m.feedId.slice(0, 8)}… ${st}`);
  }
}

async function cmdCreate(asset, durationSecs) {
  const conn = new Connection(RPC, "confirmed");
  const programId = loadProgramId();
  const kp = loadKeypair();
  const program = loadPdaProgram(conn, kp);
  const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PM_AMM_ID, USDC_MINT);
  const spot = await readPushPrice(conn, asset);
  const strike = Math.round(spot.price);
  const now = Math.floor(Date.now() / 1000);
  const endTs = now + durationSecs;
  const iso = new Date(endTs * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const name = `${asset} > ${strike.toFixed(2)} @ ${iso}`;
  const marketId = await freshMarketId(conn);
  console.log(`creating PDA market #${marketId} ${name} (spot ${spot.price}, expo ${spot.expo}, endTs ${endTs})`);
  const { marketPda, signature } = await createPdaMarket({
    conn, payer: kp, program, programId, marketId, endTs, name,
    initialPriceBps: 5000, feedIdHex: FEEDS[asset], strike, strikeExponent: spot.expo,
  });
  console.log("CREATE_SIG", signature);
  const seedSig = await depositLiquidityHttp({ conn, client, marketPda, amountUsdc: 20 });
  console.log("SEED_SIG", seedSig);
  const mInfo = await conn.getAccountInfo(new PublicKey(marketPda));
  const m = decodeMarketAccount(mInfo.data);
  console.log("MARKET authority==PDA:", m.authority === pda([Buffer.from("authority")], programId).toBase58(), "| endTs:", m.endTs, "| resolved:", m.resolved);
  if (m.authority !== pda([Buffer.from("authority")], programId).toBase58()) {
    throw new Error("market authority is not the PDA");
  }
  console.log(JSON.stringify({ marketId, marketPda, name, strike, endTs, expo: spot.expo, createSig: signature, seedSig }));
}

async function tryResolveOne(conn, caller, program, programId, marketId, cfg) {
  const now = Math.floor(Date.now() / 1000);
  if (now > cfg.endTs + PDA_RESOLVE_WINDOW_SECS) {
    console.log(`#${marketId}: resolve window closed (now ${now} > endTs+120 ${cfg.endTs + 120}) — stuck, needs VAA path`);
    return null;
  }
  const stable = FEED_ACCOUNTS[cfg.feedId];
  const best = await pickPushCandidate(conn, cfg.feedId, stable, cfg.endTs);
  if (!best) { console.log(`#${marketId}: no in-window price update yet`); return null; }
  console.log(`#${marketId}: push candidate ${best.key} publishTime ${best.publishTime} price ${best.price} exp ${best.exponent}`);
  const r = await resolvePdaMarketWithPushAccount({
    conn, caller, program, programId, marketId, priceUpdatePubkey: best.key,
  });
  console.log(`#${marketId}: RESOLVE_SIG ${r.signature}`);
  return r.signature;
}

async function cmdResolve(marketId) {
  const conn = new Connection(RPC, "confirmed");
  const programId = loadProgramId();
  const kp = loadKeypair();
  const program = loadPdaProgram(conn, kp);
  const markets = await listPdaMarkets(conn, programId);
  const cfg = markets.find((m) => String(m.marketId) === String(marketId));
  if (!cfg) throw new Error(`no PDA market ${marketId}`);
  if (cfg.market?.resolved) { console.log(`#${marketId} already resolved (${cfg.market.winningSide === 1 ? "YES" : "NO"})`); return; }
  const now = Math.floor(Date.now() / 1000);
  if (now < cfg.endTs) console.log(`#${marketId} not expired yet (${cfg.endTs - now}s left) — polling until the window…`);
  const deadline = cfg.endTs + PDA_RESOLVE_WINDOW_SECS - 5;
  let sig = null;
  while (!sig && Math.floor(Date.now() / 1000) < deadline) {
    sig = await tryResolveOne(conn, kp, program, programId, Number(marketId), cfg).catch((e) => {
      console.log(`resolve attempt failed: ${e.message}`);
      return null;
    });
    if (!sig) await sleep(10000);
  }
  if (!sig) throw new Error(`could not resolve #${marketId} inside the window`);
  const mInfo = await conn.getAccountInfo(new PublicKey(cfg.marketPda));
  const m = decodeMarketAccount(mInfo.data);
  console.log(`MARKET resolved: ${m.resolved} winning_side (1=Yes,2=No): ${m.winningSide}`);
  if (m.resolved !== 1) throw new Error("market not resolved on-chain");
}

async function cmdWatch() {
  const conn = new Connection(RPC, "confirmed");
  const programId = loadProgramId();
  const kp = loadKeypair();
  const program = loadPdaProgram(conn, kp);
  console.log(`watching PDA markets (program ${programId.toBase58()}) — poll every 20s, Ctrl-C to stop`);
  for (;;) {
    try {
      const markets = await listPdaMarkets(conn, programId);
      const now = Math.floor(Date.now() / 1000);
      for (const m of markets) {
        if (!m.market || m.market.resolved) continue;
        if (m.market.endTs > now) continue; // not expired yet
        if (now > m.endTs + PDA_RESOLVE_WINDOW_SECS) {
          console.log(`#${m.marketId}: window closed, stuck (needs VAA path)`);
          continue;
        }
        console.log(`#${m.marketId} expired, attempting resolve…`);
        await tryResolveOne(conn, kp, program, programId, m.marketId, m).catch((e) => {
          console.log(`#${m.marketId} resolve failed: ${e.message}`);
        });
      }
    } catch (e) {
      console.log(`watch cycle error: ${e.message}`);
    }
    await sleep(20000);
  }
}

async function cmdInit() {
  const conn = new Connection(RPC, "confirmed");
  const programId = loadProgramId();
  const kp = loadKeypair();
  const program = loadPdaProgram(conn, kp);
  const config = pda([Buffer.from("config")], programId);
  const existing = await conn.getAccountInfo(config);
  if (existing) {
    console.log("config PDA already initialized:", config.toBase58());
    return;
  }
  const sig = await sendMethod(
    conn,
    kp,
    program.methods.initializeConfig(PYTH_RECEIVER_PROGRAM).accountsStrict({
      admin: kp.publicKey,
      config,
      systemProgram: SystemProgram.programId,
    }),
  );
  console.log("INIT_SIG", sig);
  console.log("config PDA:", config.toBase58());
  console.log("authority PDA:", pda([Buffer.from("authority")], programId).toBase58());
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "init") return cmdInit();
  if (cmd === "status") return cmdStatus(a);
  if (cmd === "create") {
    const asset = (a || "SOL").toUpperCase();
    const dur = Number(b || 600);
    if (!FEEDS[asset]) throw new Error(`unknown asset ${asset} (SOL/BTC)`);
    if (dur < 300) throw new Error("duration must be >= 300s (pm-AMM floor)");
    return cmdCreate(asset, dur);
  }
  if (cmd === "resolve") {
    if (!a) throw new Error("usage: resolve <marketId>");
    return cmdResolve(a);
  }
  if (cmd === "watch") return cmdWatch();
  console.log("usage: node scripts/pda-keeper.cjs <init | status [marketId] | create [SOL|BTC] [durationSecs] | resolve <marketId> | watch>");
  process.exit(1);
}

if (require.main === module) {
  main().catch((e) => { console.error("FATAL", e instanceof Error ? e.message : e); process.exit(1); });
}

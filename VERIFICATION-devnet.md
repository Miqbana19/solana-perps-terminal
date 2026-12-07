# Devnet end-to-end verification — Dec 6, 2026

All transactions on Solana devnet, program
`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (PREDICT pm-AMM), mock USDC
`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (6 dp).

## Funding

Test wallet `6fYkppWXo9eevaupfNLwxdKHauTTxAkdpeieLi8EZj1r`:
- 2.5 SOL claimed by the user from https://faucet.solana.com (GitHub sign-in).
- 1,000 mUSDC from the pm-AMM faucet
  (`POST https://pm-amm-devnet.vercel.app/api/faucet`, role `player`).
- The faucet's SOL reserve is empty: every response carries
  `"sol": 0, "solSkipped": "reserve"`. The public devnet RPC faucet is closed
  (`410 Gone`). This is why the user-funded SOL mattered.

## Scripted swap + create (scripts/verify-devnet.ts)

Balances before: 2.5 SOL, 1,000 mUSDC.

1. **Buy YES** — 5 mUSDC → 9.008193 YES on “SOL up or down? 15m round”
   (`FWmLuouRb7HqWVkJCsM7MCqbd5jUxWZYZrgHBhSjBxnA`, quoted 9.011687, fee 0.10).
   Tx `2S8jaMuP9TkGCFyHkyYpXBW3g1pZVasVhxfaNdDyehJZnZybLJxKvp9nmQTgExxFHUzuf3AzpVX5dytbP8pk1iR4`
   — https://explorer.solana.com/tx/2S8jaMuP9TkGCFyHkyYpXBW3g1pZVasVhxfaNdDyehJZnZybLJxKvp9nmQTgExxFHUzuf3AzpVX5dytbP8pk1iR4?cluster=devnet
   YES token balance read back on-chain: 9.008193.
2. **Sell YES** — 9.008193 YES → ~4.018 mUSDC (the 15m round's price moved
   against YES while the round ran out; the round-trip cost is price movement
   + the 2% USDC-leg fee, not a bug).
   Tx `3ZWe3YtncGwo7cfSMhwqufGzo9xUdtkLUFqpSFAevLm5uXLn7g8XhRf24TDDtH1sX1ChKv1UHQrJitmqqD8GPJ9J`
   — https://explorer.solana.com/tx/3ZWe3YtncGwo7cfSMhwqufGzo9xUdtkLUFqpSFAevLm5uXLn7g8XhRf24TDDtH1sX1ChKv1UHQrJitmqqD8GPJ9J?cluster=devnet
   YES balance after: 0. Wallet after: 2.498 SOL, 999.789 mUSDC.
3. **Create market** — “PerpPredict E2E: SOL above $70 on Dec 31, 2026?”,
   7 days, 50% initial price, 50 mUSDC deposit.
   Market `8dJ9uhCx1HfZbQFUNPBcSyHmKvBw7E7cq8vUJitgLjER`
   — https://explorer.solana.com/address/8dJ9uhCx1HfZbQFUNPBcSyHmKvBw7E7cq8vUJitgLjER?cluster=devnet
   Fetched back on-chain. It does not appear in the UI list because the UI
   caps at the 100 soonest-expiring markets and a 7-day market sorts last
   (known UX gap, noted for polish).

## Shared demo wallet (scripts/setup-demo-wallet.ts)

New keypair `27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj`, funded:
- 1,000 mUSDC from the faucet —
  tx `5oNJpNTA9dYCMi3osRuiSACikjPFjx11mnxDemqj55oyScinzEcrAsL8AjitQACu9thqJPh543b92k4HABaUuomo`
- 0.5 SOL transferred from the test wallet —
  tx `3fEJKK3xHaQSS4wZpbUDGrJj4WkGecz4qt2aRc8uA8wvosU476SpEdTF3ySQNtuzgx71MFuFxumS1vNsVZtEenvy`
- Balances verified: 0.5 SOL, 1,000 mUSDC.
- Secret key: only in `~/workspace/hackathons/solana-perps-terminal-devnet-wallets/devnet-demo-burner.json`
  (mode 600, outside the repo, never committed). The app loads it from
  `NEXT_PUBLIC_DEMO_BURNER_SECRET` (`.env.local`, gitignored) for the one-tap
  “Use the shared demo wallet” button. Devnet funds only.

## UI one-tap demo trade (scripts/verify-ui.py, headless Chromium)

- WalletBar with no extension installed correctly reports
  “No wallet found — install Phantom or Solflare” (Wallet Standard connect
  via `@solana/kit-plugin-wallet` is wired; a real extension connect could not
  be tested in headless Chromium, which has no wallet extension).
- Clicked “Use the shared demo wallet” → burner card showed
  `27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj`, “1000 mUSDC · 0.500 SOL”.
- Clicked **Buy YES** (5 mUSDC) in the browser → “Bought 8.73 YES for 5 mUSDC
  (fee 0.10). Tx 76fmG3u9Ky8z…”, confirmed on-chain:
  tx `76fmG3u9Ky8zVig2wcNeBJKdo2WYrS39e2hjAykxhTbEBtwWnrJTEy2N6kNUXeBvxoV84gcBJBpkrn8fpucQKx7`
  — https://explorer.solana.com/tx/76fmG3u9Ky8zVig2wcNeBJKdo2WYrS39e2hjAykxhTbEBtwWnrJTEy2N6kNUXeBvxoV84gcBJBpkrn8fpucQKx7?cluster=devnet
- Zero console errors, zero failed requests in the final run.
- Note: the browser needs the egress proxy for devnet RPC
  (`--proxy-server http://127.0.0.1:18081`, bypass localhost); without it the
  devnet calls fail with `ERR_TUNNEL_CONNECTION_FAILED`. Screenshots:
  `/tmp/perppredict-shots/` (ephemeral; re-run `scripts/verify-ui.py`).

## Paper trading (perps)

Verified Dec 5: LONG SOL $100 @ 5x opened, virtual balance $9,980, equity
$10,000, position visible in Portfolio. Phoenix data is mainnet read-only;
perps trading is paper-only in this build.

## Strengthening — Dec 4, 2026 (post-review fixes)

The Dec 4 review rated four areas weak. Each was addressed:

### 1. Wallet connect — TESTED (was 5/10, now verified)
- A real Phantom/Solflare extension could **not** be installed in this VM:
  the egress proxy refuses the Chrome Web Store update endpoint
  (`CONNECT clients2.google.com:443` → 403), and chrome-stats is unreachable.
- Instead the WalletBar flow was tested end-to-end in headless Chromium with
  an injected Wallet Standard wallet (throwaway keypair
  `4rLamNE9X9si25MCy52wdf1HTC2MaYcZoNjuXp5tC9X4`, no funds): discovery →
  “Connect Test Wallet” button → connect → address badge `4rLa…C9X4` →
  Disconnect → back to connect. **PASS**, zero app errors.
  Script: `/tmp/test-wallet-connect.py` (ephemeral); screenshot
  `/tmp/wallet-connected.png` (ephemeral).
- The injection follows the Wallet Standard spec exactly (register event
  detail is a callback `(api) => api.register(wallet)`, plus the
  `app-ready` handshake). Phantom registers through the same handshake, so a
  judge with Phantom installed will see “Connect Phantom” and the same flow.
  The one gap: Phantom's own approval popup UI was not exercised (it is
  Phantom's code, not the app's).

### 2. Real perps trading — NOT ACHIEVABLE on devnet (was 3/10, now documented)
- Phoenix perps is **mainnet-only**: there is no devnet deployment of the
  Phoenix perps program or markets. Verified Dec 4: zero mentions of devnet
  in the official docs index (`docs.phoenix.trade/llms.txt`), the on-chain
  programs docs, and the Rise SDK `@ellipsis-labs/rise` 0.12.1 (no devnet
  references in the package at all). The `phoenix` integration skill
  (sendaifun, installed Dec 4 at `~/workspace/custom-skills/phoenix/`) also
  targets mainnet only.
- Mainnet orders would need real USDC plus Phoenix Flight activation — out of
  scope for this hackathon build. So the perps panel is now explicitly labeled
  “paper trading only” with the reason shown in the UI, and the README
  documents the finding. Nothing is faked: the panel simulates against live
  Phoenix marks and says so.

### 3. Demo wallet top-up — DONE (was ~725 mUSDC, now exactly 1,000)
- The pm-AMM faucet refused a fresh claim (1 claim/hour/wallet; “try again
  in 33 min”), so the top-up was done as an on-chain SPL transfer instead:
  275 mUSDC from the test wallet to the demo wallet.
  Tx `4bU5BUmi3cadRYzGruu6KbHLFyabXeCWFQEEcmpEqjGjrcmp5cCHZCtQgMQecybacs6BHMbytVwiLKrnGBwFPo3F`
  — https://explorer.solana.com/tx/4bU5BUmi3cadRYzGruu6KbHLFyabXeCWFQEEcmpEqjGjrcmp5cCHZCtQgMQecybacs6BHMbytVwiLKrnGBwFPo3F?cluster=devnet
- Demo wallet after: **1,000 mUSDC**, 0.505 SOL. Test wallet after: 674.79 mUSDC.

### 4. Public demo URL (Vercel) — BLOCKED on account authorization (was 0/10)
- The Vercel connector in this environment is **not connected**
  (`vercel status` → `not_connected`, “no vercel config found”). Deploying
  needs the Vercel account authorized first (run `vercel authorize-url` and
  approve in the browser), then a deploy from this repo. The repo is
  deploy-ready: production build passes (`next build`, Dec 4) and the app
  serves HTTP 200 on port 3102. This step is for the parent agent / user.

### 5. On-chain PDA auto-resolve — DONE (Dec 7, 2026)
- Program `perppredict_pda` `CMzkDkb5yS7Siwig9YWeBNyMqYE7JGzXMKc5UPses8Kk`
  deployed to devnet (Anchor 0.31.1, 246,992-byte .so, upgrade authority =
  test wallet). Deploy tx
  `5xyPmweeCXoB6JYsPnxQMBgftcc2G4eKHNHCqNcpZ1HmPyVJpG74EJP7M6peV5eTgQ7ZmWqwdUa6TstR7Y4z3WBw`.
  First deploy attempt failed mid-upload ("Max retries exceeded") because
  the Solana CLI sent write txs to validator TPUs over UDP, which the VM's
  HTTP-only egress proxy cannot do — retried with `--use-rpc` (all txs via
  the RPC) and it landed; the stuck buffer was closed first to recover its
  0.6364 SOL. An egress outage (03:24–03:29 UTC) hit mid-deploy; the deploy
  survived it and finished once the proxy recovered.
- Config PDA `89HsKBSbjRLAWFS5PLEPgiHAC72L9rj1foY9bmyQGjJc` initialized
  (admin = test wallet, pyth_receiver = `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`),
  tx `3TTJuKA2h9dvPCtgJ4mRxcRgZmGRcTGRKhrDQtRLAjb2vTPWBNY7yk7pX46tV75p4Zg2diNm94jdGDPbyTB9jnkn`.
  Authority PDA `7MS8rRxSQ4B3e3U4LbpD2fpoPaVMBsVxbSVLShZoWAT1`.
- E2E on market #43820305552836 ("SOL > 61.00 @ 2026-12-07T03:46:10Z",
  `AeukRWCgXhLscHeYbpMgPYHqgm4eFE4BTKUNz3V5AHom`): create via PDA tx
  `1nZL8fmAHgZ4BKgysLmJDcPAESa8T7NCWjCRBqu1YQ4J6ePwdv6hMvWaDv7g5gK14n8Ug7nT5mpScXJEdwMW3pB`,
  seed 20 mUSDC tx `4aL3whHmChtt7Xmj7ne2y17fhKu4S3qQsHiBkt3eu9TVpBpsQLzfg98LLLvoh4FMRRx9Knei8Et9qJjpc299u5Tr`,
  buy YES tx `3GRQ1AC6XpRW69D7iZDDsaZJCoiVWxJc2tDxyy2cXZY51tuipmP3UiZkoxMeThTjCzZTXPU1EkEykU2KgvsSGvSA`,
  buy NO tx `5Hj2FMZBXtPRqKf3D6fo53ibhEJjEruBza94JpPZ1xKn6QMEgLhPg7kv1eKZ4sbH9Kc4NtmEs1FqcCu6UCimEzs5`,
  resolve via PDA tx `51vubDscnyhaxU8B7Wsd25bs74drrQUok4jNEKur7nmmsBJ867cDndErxdKj5ZALSec5SKZS5XL2tUfmYV9D1kb7`
  (push price $61.36 at endTs+7s, YES wins, `resolved=1, winningSide=1`
  verified by re-reading the market account), claim tx
  `4s3FbZdp3EYAYFPHCdSBfwpBppcEL4u4YB55XV6487bsuWDMqYURDKz7V7pjh3kP8msQXX94EEoWrgHdSeZh6hnr`
  (demo wallet 606.925128 → 606.061097 mUSDC). Full proof JSON in the goal
  folder (`pda-resolve-proof.json`).
- Honest note: the E2E driver (`scripts/pda-e2e.mts`) was killed at 03:37 UTC
  by a VM service restart that wiped /tmp mid-wait; the market it had
  already created/seeded/traded was resolved by the keeper
  (`node scripts/pda-keeper.cjs resolve 43820305552836`) and claimed via
  `scripts/pda-claim.mts` — the same code paths, just driven by hand after
  the restart. The keeper + claim scripts are the durable artifacts.
- Toolchain fixes that were needed to build at all (VM-specific, recorded
  here so the next build doesn't rediscover them): `~/.cargo/bin/cargo` and
  `~/.cargo/bin/rustc` were direct symlinks to the stable toolchain, not
  rustup shims — `cargo +toolchain` failed; re-linked both to `rustup` and
  set `rustup default stable`. `anchor idl build` needs a nightly toolchain
  (not installed), so the IDL (`lib/pda-idl.json`) was adapted from
  StrikePulse's IDL with only the program name + address changed (all
  instruction/account/error names verified identical). The Anchor TS client
  (`@anchor-lang/core` 1.2.2) normalizes IDL names to camelCase and
  `initialize_config` takes `pythReceiver` as an ARGUMENT — `.accounts()`
  alone fails with a misleading "Account `admin` not provided" when the arg
  is missing; use `.accountsStrict()` with camelCase keys.

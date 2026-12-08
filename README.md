# PerpPredict — Solana Perps + Prediction Markets Terminal

One dashboard for Solana perps and prediction markets. Built for the **Solana
Perps + Prediction Markets Hackathon** (Dec 1–8, 2026; submissions close Dec 8,
4:00pm ET). Prize pool $51,000 ($50,000 main track).

## What it is

- **Perps (Phoenix, live mainnet data):** browse 115 perp markets (crypto +
  equities/commodities), mark prices, 24h change, funding rates, open interest,
  volume, live order books. **Paper trade** them risk-free with $10,000 virtual
  money — Phoenix perps are mainnet-only (real USDC), so the terminal prices
  paper positions off live Phoenix marks.
- **Prediction markets (PREDICT pm-AMM, devnet, real on-chain trading):**
  browse live pm-AMM markets, see YES/NO odds, and trade in **one tap with a
  burner wallet** — the wallet is created in your browser and funded
  automatically (1,000 test mUSDC). You can also **create your own market**
  (seeded with 50 mUSDC) and resolve it after it ends.
- **Portfolio:** unified view — paper perps equity + prediction-market positions.
- **Signals:** rule-based, explainable insights (funding extremes, 24h movers,
  volume concentration, coin-flip odds, markets expiring soon, and
  **crowded-trade combos** — extreme funding plus a big 24h move in the same
  direction, the classic squeeze setup). Every signal cites the number that
  triggered it.
- **Your markets:** markets you create are pinned to the top of the list with
  a YOURS badge (a created market has a 7-day duration, so without pinning it
  would be cut by the 100 soonest-expiring cap).
- **Long Tail Screener (new — Superteam Long Tail hackathon, Trading track):**
  a first-class tab that screens the newest Solana pools from CoinGecko's
  onchain API and scores each token's risk (mint/freeze authority, honeypot
  status, holder concentration, pool age, liquidity, sell pressure), with a
  full per-token breakdown, recent trades, a perps-vs-spot SOL basis strip,
  and a decision log. See
  [Long Tail Screener](#long-tail-screener--new--superteam-long-tail-hackathon)
  below.

## Long Tail Screener — NEW — Superteam Long Tail hackathon

Built Dec 4, 2026 for the **Superteam + CoinGecko Long Tail Hackathon**
(Trading & Financial Markets track, build window Dec 1–15, 2026). It is the
entry's new feature: a first-class **Screener** tab, not a side panel.

![Newest Solana pools with risk scores](public/screenshots/screener-pools.png)

**What it does:**

- **Discovery:** the newest Solana pools (from CoinGecko's
  `onchain/networks/solana/new_pools`), refreshed every 60s, with price,
  liquidity, 24h volume/change, pool age and 24h buy/sell counts.
- **Risk score (0–100, higher = riskier) + verdict** — Low <30, Medium
  30–59, High ≥60. Every factor is computed from CoinGecko data and shown
  with its points, so the score is auditable, not a black box:
  mint authority active +25, freeze authority active +20, honeypot yes +40
  (unknown +10), top-10 holders ≥50% +15 (≥30% +8), developer holding ≥10%
  +10 (≥5% +5), pool age <1h +10 (<6h +5, <24h +2), liquidity <$1k +10
  (<$10k +5, <$50k +2), 24h sells > buys×1.5 +8 (> buys +4), CoinGecko
  verified −10, launchpad graduation <10% +3, holder data unavailable +5.
- **Token detail:** click any pool for the full breakdown — security flags
  (mint/freeze authority, honeypot, verified), top holders, 30-day OHLCV
  sparkline, recent trades (buy/sell + size + time), and the mint address.
  The same risk engine also feeds the **Signals** tab (a "Risk" signal type
  for thin/expiring/high-risk markets) and the per-market risk badges on the
  Prediction Markets tab.

![Token detail — risk breakdown, security flags, trades](public/screenshots/screener-token-detail.png)

- **Search:** by name/symbol (CoinGecko onchain pool search, Solana only) or
  paste a Solana mint address for a direct lookup.

![Search results](public/screenshots/screener-search.png)

- **SOL basis strip:** CoinGecko SOL spot vs Phoenix SOL-PERP mark price —
  the basis in bps plus the 8h funding rate — so a perp trader sees whether
  perps are paying longs or shorts, in the same screen as the screener.
- **Decision log:** every token you open is logged (verdict, score,
  liquidity, timestamp) in localStorage, so you can see what you checked
  and what you decided — click an entry to reopen it.

## How CoinGecko API is used

CoinGecko is **core** to the Screener — every number on the tab comes from
the CoinGecko Pro API (Analyst plan), via server-side routes only
(`lib/coingecko.ts` + `app/api/screener/*`); the API key never reaches the
browser. Endpoints used (all `networks/solana` onchain):

- `GET /onchain/networks/solana/new_pools` — newest pools for the table.
- `GET /onchain/networks/solana/tokens/{address}/info` — token metadata +
  security flags (mint/freeze authority, honeypot, verified, holders,
  developer holding, launchpad graduation).
- `GET /onchain/networks/solana/tokens/{address}/top_holders` — holder
  concentration for the risk score.
- `GET /onchain/networks/solana/tokens/{address}/pools` — the token's pools
  (best pool = highest 24h volume).
- `GET /onchain/networks/solana/pools/{address}/ohlcv/day` — 30-day price
  history for the sparkline.
- `GET /onchain/networks/solana/pools/{address}/trades` — recent trades.
- `GET /onchain/search/pools` — search by name/symbol (Solana only).
- `GET /simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true`
  — SOL spot for the basis strip.

CoinGecko data is shown with attribution ("Data by CoinGecko" + link)
wherever it appears, per the attribution guide. The Screener is the only
place CoinGecko is used — perps data still comes from Phoenix, prediction
markets from the PREDICT program on devnet.

## How Solana is used

The Screener's universe is **Solana pools and tokens only** (network id
`solana` in every CoinGecko call; the search route filters to `solana_*`
pool ids). It sits inside a terminal whose Solana integration is:

- **Perps:** Phoenix perps program on mainnet (live market data via the
  Phoenix REST API; paper trading priced off live marks).
- **Prediction markets:** PREDICT pm-AMM program on devnet — real on-chain
  swaps with a burner wallet (see "Verified end-to-end on devnet").
- **Wallet:** the existing Wallet Standard connect (Phantom/Solflare)
  still works from the WalletBar on every tab, including Screener.
- The Screener itself is read-only market data — it never moves funds and
  needs no wallet.

## What was built from Dec 1

Everything under the Screener tab, built Dec 4, 2026 (the rest of the app
was built Dec 1–4 for the Solana Perps hackathon):

- `lib/coingecko.ts` — server-only CoinGecko Pro API client (8s default
  timeout, 5s for token info; 30s response cache; 404 vs unreachable
  distinguished so a down API reports "unreachable" instead of "not found").
- `lib/screener.ts` — the risk engine (0–100 score, Low/Medium/High
  verdict, per-factor points + explanations).
- `app/api/screener/{pools,token,search,basis}/route.ts` — four server
  routes; `pools` caches 60s in-memory.
- `components/ScreenerPanel.tsx` — the Screener tab UI (table, search,
  token detail, basis strip, decision log in localStorage).
- `scripts/verify-screener.py` — headless-browser verification of the tab.
- README sections: this Screener section, "How CoinGecko API is used",
  "How Solana is used", and this section; `.env.example`; 3 screenshots
  under `public/screenshots/`.

## Demo video (1:31, no audio)

`perppredict-demo.mp4` (in `~/workspace/hackathons/`, not in the repo):
perps live data → paper trade LONG SOL $100 @ 5x → prediction markets →
one-tap demo wallet → real devnet Buy YES (on-chain) → create a market
(pinned YOURS) → Portfolio → Signals. Recorded with Playwright
([`scripts/record-demo.py`](scripts/record-demo.py)).

## How to run

```bash
pnpm install
cp .env.example .env.local   # add your CoinGecko API key (Screener tab)
pnpm dev        # http://localhost:3000
# or
pnpm build && pnpm start
```

No API keys needed for the Perps / Prediction Markets tabs. Phoenix data
comes from the public `perp-api.phoenix.trade` REST API; prediction markets
run on Solana devnet (program
`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, mock USDC
`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`).

**Screener tab:** needs a CoinGecko API key in `.env.local` as
`COINGECKO_API_KEY` (see `.env.example`). Without it the Screener routes
return 503 and the tab shows a setup message; everything else still works.
Get a free key via the Superteam Long Tail access form
(`https://gcko.io/cxmon0n`, Analyst plan, free until Dec 31, 2026) or any
CoinGecko Pro key. The key is read server-side only — never put it in a
`NEXT_PUBLIC_*` variable.

## Stack

- Next.js 16 (App Router) + React 19 + TypeScript + Tailwind 4
- `@solana/kit` 8 (wallet connection via `@solana/kit-plugin-wallet` +
  `@solana/react`, transaction v1)
- `@pm-amm/sdk` 0.2.0 (PREDICT pm-AMM) + `@solana/web3.js` v1 + `@anchor-lang/core`
- Phoenix perps via REST (`@ellipsis-labs/rise` installed for future order
  building; reads use the public REST API)

## Why this product

Perps and prediction markets already trade on Solana, but they live in
separate apps. PerpPredict puts them in one terminal: practice perps
risk-free against live prices, trade prediction markets for real on devnet
with one tap, and see both in one portfolio with signals that explain
themselves. The wedge: **one dashboard, two markets, zero setup** — a judge
opens the URL and trades in one tap, no wallet install, no devnet setup.

## Why the pm-AMM (not an order book)

The pm-AMM prices with a Gaussian curve, so the price IS the odds — a 70%
YES price means the market believes a 70% chance, with no spread to cross.
Its liquidity decays as sqrt(T-t), which keeps LP losses uniform over the
market's life, so short markets can run back-to-back without repricing. A
market is live the moment it opens: no market maker is needed, while an
order book needs a maker quoting every strike before anyone can trade. That
is why a terminal where any user can create a market in one click only works
on a pm-AMM — the market exists and is tradable from the first second, with
the price already set by the curve.

## Try it (judges — one tap, no setup)

On the **Prediction Markets** tab, click **“Use the shared demo wallet”**.
It is pre-funded with 0.5 devnet SOL + 1,000 test mUSDC, so you can buy YES/NO
and create a market immediately — no wallet install, no faucet run. Address:

```
27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj
```

(Devnet only. The key lives in your browser's localStorage once imported, and
a fresh per-browser burner + faucet is the fallback if the shared wallet ever
runs dry.)

## Traction — devnet, verified on-chain (Dec 8, 2026)

Real pm-AMM activity from PerpPredict's own two wallets (shared demo burner
`27i9cz3i…` + test wallet `6fYkpp…`), counted from devnet RPC by
[`scripts/traction.cjs`](scripts/traction.cjs) — every program transaction
classified by its log (`InitializeMarket` = market created, `Swap` = trade;
the 50 mUSDC seed is creation collateral, not volume):

- **26 trades** · **153.72 mUSDC volume** · **2 wallets** ·
  **13 markets created**
- **1,863 live markets** on the devnet pm-AMM program at the same check
  (14,389 markets total, incl. expired/resolved).

Devnet only — these are testnet numbers, shown as testnet numbers. The app
also shows the live market count on the Prediction Markets tab. Note for the
PREDICT bounty: the pm-AMM program publishes no per-market volume, so the
app's risk badge uses total outcome tokens ever minted as its on-chain
activity proxy (a market with 0 minted tokens has never traded — 1,214 of 1,863
live markets, 65%, are thin by that measure).

## Verified end-to-end on devnet (Dec 6, 2026)

Real transactions, wallet `6fYkppWXo9eevaupfNLwxdKHauTTxAkdpeieLi8EZj1r`
(2.5 SOL from the Solana faucet + 1,000 mUSDC from the pm-AMM faucet):

- **Buy YES:** 5 mUSDC → 9.008 YES on “SOL up or down? 15m round”
  ([tx](https://explorer.solana.com/tx/2S8jaMuP9TkGCFyHkyYpXBW3g1pZVasVhxfaNdDyehJZnZybLJxKvp9nmQTgExxFHUzuf3AzpVX5dytbP8pk1iR4?cluster=devnet)),
  YES balance confirmed on-chain.
- **Sell YES:** 9.008 YES → ~4.018 mUSDC
  ([tx](https://explorer.solana.com/tx/3ZWe3YtncGwo7cfSMhwqufGzo9xUdtkLUFqpSFAevLm5uXLn7g8XhRf24TDDtH1sX1ChKv1UHQrJitmqqD8GPJ9J?cluster=devnet)),
  YES balance back to 0.
- **Create market:** “PerpPredict E2E: SOL above $70 on Dec 31, 2026?”
  ([market](https://explorer.solana.com/address/8dJ9uhCx1HfZbQFUNPBcSyHmKvBw7E7cq8vUJitgLjER?cluster=devnet)),
  fetched on-chain; it sits beyond the UI's 100 soonest-expiring list cap.
- **UI one-tap demo trade:** the shared demo wallet bought 8.73 YES for
  5 mUSDC in the browser
  ([tx](https://explorer.solana.com/tx/76fmG3u9Ky8zVig2wcNeBJKdo2WYrS39e2hjAykxhTbEBtwWnrJTEy2N6kNUXeBvxoV84gcBJBpkrn8fpucQKx7?cluster=devnet)),
  zero console errors. Full log: [`VERIFICATION-devnet.md`](VERIFICATION-devnet.md).
  Verification scripts: [`scripts/verify-devnet.ts`](scripts/verify-devnet.ts),
  [`scripts/verify-ui.py`](scripts/verify-ui.py).
- **Wallet connect (Dec 4):** the WalletBar connect → address badge →
  disconnect flow was verified in headless Chromium with an injected Wallet
  Standard wallet (discovery, connect, truncated address display, disconnect
  all pass). A real Phantom/Solflare extension could not be installed in this
  VM — the egress proxy refuses the Chrome Web Store update endpoint
  (`clients2.google.com:443` → 403) — but the app follows the Wallet
  Standard spec exactly, and Phantom registers through the same
  `wallet-standard:register-wallet` / `app-ready` handshake, so a judge with
  Phantom installed will see a “Connect Phantom” button and the same flow.

## On-chain PDA auto-resolve (Dec 7, 2026)

Resolve no longer depends on the creator's browser. A second program,
`perppredict_pda`
([`CMzkDkb5yS7Siwig9YWeBNyMqYE7JGzXMKc5UPses8Kk`](https://explorer.solana.com/address/CMzkDkb5yS7Siwig9YWeBNyMqYE7JGzXMKc5UPses8Kk?cluster=devnet),
devnet, Anchor 0.31.1, source in [`programs/perppredict-pda`](programs/perppredict-pda)),
is the authority of new PDA markets and resolves them on-chain from a Pyth
push price: `resolve_via_pda` is permissionless — anyone may call it with a
`PriceUpdateV2` whose publish time is inside `[endTs, endTs+120s]`; the
program checks the price against the strike stored in its `MarketConfig`
and CPIs into pm-AMM `resolve_market` as the PDA signer. A keeper
([`scripts/pda-keeper.cjs`](scripts/pda-keeper.cjs), `watch`) polls every
20s and resolves expired PDA markets automatically; the UI routes PDA
markets to the same program (`lib/pda-resolver.ts`, "Resolve via PDA
program" button, `PDA AUTO-RESOLVE` badge) while legacy markets keep the
client-side resolve as fallback. Ported from StrikePulse's
`strikepulse_pda` (MIT, with attribution in the source) and adapted for
PerpPredict.

Proven end-to-end on devnet, market #43820305552836
("SOL > 61.00 @ 2026-12-07T03:46:10Z",
[market](https://explorer.solana.com/address/AeukRWCgXhLscHeYbpMgPYHqgm4eFE4BTKUNz3V5AHom?cluster=devnet)):

- **Deploy:** program `CMzkDkb5…ses8Kk`
  ([tx](https://explorer.solana.com/tx/5xyPmweeCXoB6JYsPnxQMBgftcc2G4eKHNHCqNcpZ1HmPyVJpG74EJP7M6peV5eTgQ7ZmWqwdUa6TstR7Y4z3WBw?cluster=devnet)),
  config init
  ([tx](https://explorer.solana.com/tx/3TTJuKA2h9dvPCtgJ4mRxcRgZmGRcTGRKhrDQtRLAjb2vTPWBNY7yk7pX46tV75p4Zg2diNm94jdGDPbyTB9jnkn?cluster=devnet)).
- **Create via PDA** (authority PDA `7MS8rRxSQ4B3e3U4LbpD2fpoPaVMBsVxbSVLShZoWAT1`):
  [tx](https://explorer.solana.com/tx/1nZL8fmAHgZ4BKgysLmJDcPAESa8T7NCWjCRBqu1YQ4J6ePwdv6hMvWaDv7g5gK14n8Ug7nT5mpScXJEdwMW3pB?cluster=devnet).
  Seed 20 mUSDC
  ([tx](https://explorer.solana.com/tx/4aL3whHmChtt7Xmj7ne2y17fhKu4S3qQsHiBkt3eu9TVpBpsQLzfg98LLLvoh4FMRRx9Knei8Et9qJjpc299u5Tr?cluster=devnet)),
  trade both sides (YES
  [tx](https://explorer.solana.com/tx/3GRQ1AC6XpRW69D7iZDDsaZJCoiVWxJc2tDxyy2cXZY51tuipmP3UiZkoxMeThTjCzZTXPU1EkEykU2KgvsSGvSA?cluster=devnet),
  NO
  [tx](https://explorer.solana.com/tx/5Hj2FMZBXtPRqKf3D6fo53ibhEJjEruBza94JpPZ1xKn6QMEgLhPg7kv1eKZ4sbH9Kc4NtmEs1FqcCu6UCimEzs5?cluster=devnet)).
- **Resolve via PDA:** Pyth push price $61.36 at endTs+7s (inside the 120s
  window) vs strike $61.00 → YES.
  [tx](https://explorer.solana.com/tx/51vubDscnyhaxU8B7Wsd25bs74drrQUok4jNEKur7nmmsBJ867cDndErxdKj5ZALSec5SKZS5XL2tUfmYV9D1kb7?cluster=devnet),
  market `resolved=1, winningSide=1` verified on-chain.
- **Claim winnings:** demo wallet 606.925128 → 606.061097 mUSDC
  (−10 trades + YES payout).
  [tx](https://explorer.solana.com/tx/4s3FbZdp3EYAYFPHCdSBfwpBppcEL4u4YB55XV6487bsuWDMqYURDKz7V7pjh3kP8msQXX94EEoWrgHdSeZh6hnr?cluster=devnet).

Limits, stated plainly: the program resolves only markets it created
(existing markets can never move their authority to the PDA — pm-AMM has
no authority-transfer instruction); the push path needs an in-window
update (a VAA path via Hermes exists in the program's design but the
keeper runs push-only — no Pyth API key is needed); a caller could pick
the most favourable in-window update, so a TWAP is future work, not
claimed here. E2E driver: [`scripts/pda-e2e.mts`](scripts/pda-e2e.mts);
keeper: `node scripts/pda-keeper.cjs watch`.

## Known limitations

- **Devnet SOL:** the pm-AMM faucet currently drips test mUSDC but no SOL
  (`solSkipped: "reserve"`), and the public devnet RPC faucet is closed, so a
  fresh burner wallet cannot pay transaction fees until it holds devnet SOL.
  The shared demo wallet above is the workaround until the faucet reserve
  refills.
- Phoenix trading is paper-only in this build — and that is a deliberate,
  verified limit, not a TODO: Phoenix perps is **mainnet-only**. There is no
  devnet deployment of the Phoenix perps program or markets (verified Dec 4
  against the official docs at docs.phoenix.trade, the Rise SDK
  `@ellipsis-labs/rise` 0.12.1, and the `phoenix` integration skill: zero
  mentions of devnet anywhere; the SDK and docs target mainnet only). Real
  perps orders therefore cannot be placed on devnet at all, and mainnet
  orders would need real USDC plus Phoenix Flight activation. So the perps
  panel is honestly labeled “paper trading only” and prices simulated
  positions off live Phoenix marks.
- Prediction-market resolution is manual for free-text markets (the market
  creator resolves it). Price-strike markets (`SOL > 212.00 @ <ISO>`) can be
  resolved client-side by their creator wallet with a Pyth price proof
  ("Resolve with Pyth" button + proof box in the UI; `lib/pyth.ts`,
  `lib/resolve-guard.ts`, `lib/strike.ts`). The proof is the on-chain Pyth
  push feed (latest price near expiry, key-free) — or exact-at-expiry via
  Hermes when a Pyth API key is set. There is no on-chain oracle for legacy
  markets: the creator wallet still signs the resolve transaction, and the
  guard refuses to resolve on a stale or low-confidence price. See
  `scripts/pyth-e2e.mts` for the proven end-to-end run (create → trade →
  Pyth resolve → claim on devnet). **PDA markets are the exception:** the
  `perppredict_pda` program resolves them on-chain, permissionless, from
  the Pyth push feed (see "On-chain PDA auto-resolve" above) — the keeper
  does it automatically and any visitor can also click "Resolve via PDA
  program".

## License

MIT

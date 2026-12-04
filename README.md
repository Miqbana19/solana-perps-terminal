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

## Demo video (1:31, no audio)

`perppredict-demo.mp4` (in `~/workspace/hackathons/`, not in the repo):
perps live data → paper trade LONG SOL $100 @ 5x → prediction markets →
one-tap demo wallet → real devnet Buy YES (on-chain) → create a market
(pinned YOURS) → Portfolio → Signals. Recorded with Playwright
([`scripts/record-demo.py`](scripts/record-demo.py)).

## How to run

```bash
pnpm install
pnpm dev        # http://localhost:3000
# or
pnpm build && pnpm start
```

No API keys needed. Phoenix data comes from the public
`perp-api.phoenix.trade` REST API; prediction markets run on Solana devnet
(program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, mock USDC
`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`).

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

## Traction — devnet, verified on-chain (Dec 4, 2026)

Real pm-AMM activity from PerpPredict's own two wallets (shared demo burner
`27i9cz3i…` + test wallet `6fYkpp…`), counted from devnet RPC by
[`scripts/traction.cjs`](scripts/traction.cjs) — every program transaction
classified by its log (`InitializeMarket` = market created, `Swap` = trade;
the 50 mUSDC seed is creation collateral, not volume):

- **7 trades** (6 buys + 1 sell) · **34.79 mUSDC volume** · **2 wallets** ·
  **6 markets created**
- **954 live markets** on the devnet pm-AMM program at the same check
  (6,152 markets total, incl. expired/resolved).

Devnet only — these are testnet numbers, shown as testnet numbers. The app
also shows the live market count on the Prediction Markets tab. Note for the
PREDICT bounty: the pm-AMM program publishes no per-market volume, so the
app's risk badge uses total outcome tokens ever minted as its on-chain
activity proxy (a market with 0 minted tokens has never traded — 698 of 954
live markets, 73%, are thin by that measure).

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
- Prediction-market resolution is manual (the market creator resolves it);
  there is no oracle yet.

## License

MIT

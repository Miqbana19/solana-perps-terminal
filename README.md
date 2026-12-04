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
  volume concentration, coin-flip odds, markets expiring soon). Every signal
  cites the number that triggered it.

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

## Known limitations

- **Devnet SOL:** the pm-AMM faucet currently drips test mUSDC but no SOL
  (`solSkipped: "reserve"`), and the public devnet RPC faucet is closed, so a
  fresh burner wallet cannot pay transaction fees until it holds devnet SOL.
  The terminal shows the faucet status; a pre-funded demo wallet is the
  workaround until the faucet reserve refills.
- Phoenix trading is paper-only in this build (mainnet program, real USDC
  required). On-chain Phoenix orders via the Rise SDK are the natural next
  step.
- Prediction-market resolution is manual (the market creator resolves it);
  there is no oracle yet.

## License

MIT

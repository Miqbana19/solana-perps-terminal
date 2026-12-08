# Submission package — Solana Perps + Prediction Markets Hackathon

**Status: SUBMITTED Dec 4, 2026, 18:10 WIB.** Submitted by the user from
Phantom's in-app browser (Google sign-in as muhammadiqbalmaulana588@gmail.com
+ Phantom wallet 6CAPPpT7kDbBmykB8waSfgDgg2dHv5KqxJ6i9tZQY6c7 linked).
Bounty track selected: "Best use of the pm-AMM by PREDICT". Judging through
Dec 15. Edits allowed until submissions close **Dec 9, 2026, 04:00 WIB**
(Dec 8, 4:00pm ET). Note: hackathons.solana.com has NO GitHub sign-in —
only wallet / Google / email magic link — and submitting requires linking a
Solana wallet (a wallet extension in the browser, or Phantom's in-app
browser); the standalone Phantom phone app is NOT detected by the Muse
in-app/cloud browsers.

## Project

**PerpPredict — Solana Perps + Prediction Markets Terminal**
One dashboard for Solana perps and prediction markets.

## Description (paste into the submit form)

PerpPredict puts Solana perps and prediction markets in one terminal.
Practice perps risk-free against live Phoenix prices (115 markets: crypto +
equities/commodities, funding, open interest, order books) with $10,000 of
virtual money. Trade prediction markets for real on devnet through the
PREDICT pm-AMM — one tap, no wallet install: a burner wallet is created in
your browser and funded automatically, and a pre-funded shared demo wallet
lets a judge trade immediately. Create your own prediction market in one
click (seeded with 50 mUSDC) and resolve it after it ends. One portfolio
shows both halves, and rule-based signals explain themselves — funding
extremes, 24h movers, volume concentration, coin-flip odds, expiring
markets, and crowded-trade combos (extreme funding + a big move in the same
direction, the classic squeeze setup). Every signal cites the number that
triggered it.

Why it belongs on Solana: perps and prediction markets already trade here,
but they live in separate apps. PerpPredict is the one dashboard where a
trader watches both, practices one, and trades the other for real — with
zero setup.

Why the pm-AMM, and not an order book? The pm-AMM prices with a Gaussian
curve, so the price IS the odds — a 70% YES price means the market believes
a 70% chance, with no spread to cross. Its liquidity decays as sqrt(T-t),
which keeps LP losses uniform over the market's life, so short markets can
run back-to-back without repricing. A market is live the moment it opens: no
market maker is needed, while an order book needs a maker quoting every
strike before anyone can trade. That is why a terminal where any user can
create a market in one click only works on a pm-AMM — the market exists and
is tradable from the first second, with the price already set by the curve.

Built Dec 1–8, 2026, during the hackathon. Solo builder (Miqbana19).

## Links

- GitHub (public): https://github.com/Miqbana19/solana-perps-terminal
- Demo video (1:31, 1280x720, no audio, UNLISTED, channel miqbana): https://www.youtube.com/watch?v=aJongEfiJaI (uploaded Dec 4, 2026).
- Live demo (production, Vercel): https://solana-perps-terminal.vercel.app/
  (deployed Dec 7, 2026 from commit 986cbf3 — PDA auto-resolve merged,
  Vercel check success, HTTP 200 verified with the PDA code in the live
  bundle). GitHub Miqbana19/solana-perps-terminal, main.
- Demo wallet (devnet, pre-funded 0.5 SOL + **1,000 mUSDC** — topped up to
  exactly 1,000 on Dec 4 via on-chain transfer from the test wallet, tx
  `4bU5BUmi3cadRYzGruu6KbHLFyabXeCWFQEEcmpEqjGjrcmp5cCHZCtQgMQecybacs6BHMbytVwiLKrnGBwFPo3F`): `27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj`
  — judges click “Use the shared demo wallet” on the Prediction Markets tab.

## Verification (all on devnet, see VERIFICATION-devnet.md)

- Buy 5 mUSDC YES → 9.008 YES (tx `2S8jaMuP…`), sell back (tx `3ZWe3Ytn…`),
  create market `8dJ9uhCx…` — all confirmed on-chain.
- UI one-tap demo trade: Buy YES in the browser (tx `76fmG3u9…`), zero
  console errors.
- “Your markets” pinning verified in the UI (created market first with a
  YOURS badge).
- Traction (devnet, verified on-chain Dec 8, 2026, scripts/traction.cjs):
  **26 trades, 153.72 mUSDC volume, 2 wallets, 13 markets created** via
  PerpPredict's own wallets; 1,863 live markets on the devnet pm-AMM program.
  Devnet only, shown as devnet numbers.
- **On-chain PDA auto-resolve (Dec 7, 2026):** program `perppredict_pda`
  `CMzkDkb5yS7Siwig9YWeBNyMqYE7JGzXMKc5UPses8Kk` (devnet) resolves PDA
  markets permissionless from the Pyth push feed; keeper
  `scripts/pda-keeper.cjs watch` polls every 20s. Proven E2E on market
  #43820305552836 ("SOL > 61.00"): create via PDA (tx `1nZL8fmA…`), seed 20
  mUSDC, trade both sides, resolve via PDA (tx `51vubDsc…`, YES at $61.36 vs
  strike $61.00, `resolved=1`), claim (tx `4s3FbZdp…`, demo wallet
  606.925128 → 606.061097 mUSDC). UI shows a `PDA AUTO-RESOLVE` badge and a
  "Resolve via PDA program" button for PDA markets; legacy markets keep the
  client-side resolve. Limits: only PDA-created markets resolve on-chain;
  push path only (no VAA yet); in-window update selection is caller's
  choice (no TWAP yet).

## Submission checklist

- [x] Upload `perppredict-demo.mp4` to YouTube (unlisted) — DONE Dec 4: https://www.youtube.com/watch?v=aJongEfiJaI (channel miqbana, unlisted).
- [x] Deploy to Vercel for a public demo URL — DONE Dec 4: https://solana-perps-terminal.vercel.app/ (READY, HTTP 200).
- [x] Register on hackathons.solana.com (Google sign-in as muhammadiqbalmaulana588@gmail.com) — DONE Dec 4.
- [x] Submit Project: GitHub link + video link + live demo link,
      description above, solo team — DONE Dec 4, 18:10 WIB, from Phantom's
      in-app browser. Bounty track: "Best use of the pm-AMM by PREDICT".
- [x] Confirm the submission shows on the hackathon page before the deadline — DONE: "Project submitted" confirmation shown Dec 4, 18:10 WIB.

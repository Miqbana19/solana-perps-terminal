# Submission package — Solana Perps + Prediction Markets Hackathon

**Status: READY TO SUBMIT.** Register + Submit Project on
https://hackathons.solana.com/hackathons/perps-and-prediction-markets
before **Dec 9, 2026, 04:00 WIB** (Dec 8, 4:00pm ET). Submission needs a
live browser (GitHub OAuth on the hackathon site) — it cannot be done by a
background agent.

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

Built Dec 1–8, 2026, during the hackathon. Solo builder (Miqbana19).

## Links

- GitHub (public): https://github.com/Miqbana19/solana-perps-terminal
- Demo video (1:31, 1280x720, no audio): `perppredict-demo.mp4`
  (in `~/workspace/hackathons/` — **upload to YouTube unlisted first, then
  paste that link**; the mp4 itself is not a submittable link)
- Live demo: the app runs on `pnpm build && pnpm start` (port 3102 on the
  dev VM, not publicly reachable). **Vercel deploy is NOT done yet** — the
  Vercel connector is not authorized in this environment, so it needs the
  Vercel account connected first (run `vercel authorize-url`, approve, then
  deploy from this repo). Once deployed, paste the public URL here.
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

## Submission checklist

- [ ] Upload `perppredict-demo.mp4` to YouTube (unlisted) — needs the
      user's Google account in a browser.
- [ ] (Optional but recommended) Deploy to Vercel for a public demo URL.
- [ ] Register on hackathons.solana.com (GitHub sign-in).
- [ ] Submit Project: GitHub link + video link (+ live demo link if deployed),
      description above, solo team.
- [ ] Confirm the submission shows on the hackathon page before the deadline.

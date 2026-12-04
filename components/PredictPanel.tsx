"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import { useBurnerWallet } from "@/lib/pm-amm/useBurnerWallet";
import { DEVNET } from "@/lib/pm-amm/burner";
import { quoteSwap, minOutput } from "@/lib/pm-amm/pm-amm-helpers";
import type { SwapDirection } from "@pm-amm/sdk";
import {
  listPredictMarkets,
  fetchPredictMarketsByPda,
  marketBalances,
  formatCountdown,
  readOnlyClient,
  riskBadge,
  distributedTokens,
  TRACTION_SNAPSHOT,
  type PredictMarket,
} from "@/lib/predict";

/** PDAs of markets this browser created (localStorage) — shown first. */
const MY_MARKETS_KEY = "perp-terminal-my-markets";
function loadMyMarketPdas(): string[] {
  try {
    const raw = localStorage.getItem(MY_MARKETS_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function saveMyMarketPda(pda: string) {
  try {
    const list = loadMyMarketPdas();
    if (!list.includes(pda)) localStorage.setItem(MY_MARKETS_KEY, JSON.stringify([pda, ...list].slice(0, 20)));
  } catch {
    // storage unavailable — the market just won't be pinned.
  }
}

function fmtPct(p: number): string {
  return `${(p * 100).toFixed(1)}%`;
}

const BADGE_STYLE: Record<string, string> = {
  thin: "bg-zinc-700/60 text-zinc-300",
  soon: "bg-amber-400/20 text-amber-300",
  deep: "bg-emerald-500/15 text-emerald-300",
};

function RiskBadgeChip({ m }: { m: PredictMarket }) {
  const b = riskBadge(m);
  if (!b) return null;
  return (
    <span
      title={
        b.tone === "thin"
          ? "No real trading behind this price yet — under 1 outcome token ever minted on-chain, so a single trade can move it a lot."
          : b.tone === "soon"
            ? "Under 1 hour left — the pm-AMM pulls liquidity near expiry, so prices swing hard on small trades."
            : "Meaningful trading behind this price — 50+ outcome tokens minted on-chain."
      }
      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${BADGE_STYLE[b.tone]}`}
    >
      {b.label}
    </span>
  );
}

export default function PredictPanel({ onMarkets }: { onMarkets: (m: PredictMarket[]) => void }) {
  const burner = useBurnerWallet({ storageKey: "perp-terminal-burner" });
  const [markets, setMarkets] = useState<PredictMarket[]>([]);
  const [totalLive, setTotalLive] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [amount, setAmount] = useState("5");
  const [tradeBusy, setTradeBusy] = useState(false);
  const [tradeMsg, setTradeMsg] = useState<string | null>(null);
  const [tradeErr, setTradeErr] = useState<string | null>(null);
  const [balances, setBalances] = useState<{ yes: number; no: number } | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDuration, setNewDuration] = useState("7");
  const [createMsg, setCreateMsg] = useState<string | null>(null);
  const [importKey, setImportKey] = useState("");
  const [importMsg, setImportMsg] = useState<string | null>(null);

  // Shared demo burner (devnet only, pre-funded 0.5 SOL + 1,000 mUSDC) so a
  // judge can trade in one tap with no setup. The secret is baked in at build
  // time from NEXT_PUBLIC_DEMO_BURNER_SECRET (.env.local, never committed).
  // Devnet funds are worthless; the per-browser burner + faucet is the
  // fallback if this shared wallet ever runs dry.
  const DEMO_SECRET = process.env.NEXT_PUBLIC_DEMO_BURNER_SECRET ?? "";
  const DEMO_ADDRESS = "27i9cz3iPFakoAgUTeMipe38kEzTz7HeST5LigbYWeZj";
  const usingDemo = burner.publicKey?.toBase58() === DEMO_ADDRESS;

  const useDemoWallet = () => {
    if (!DEMO_SECRET) return;
    try {
      burner.importKey(DEMO_SECRET);
      setImportMsg("Switched to the shared demo wallet (0.5 SOL + 1,000 mUSDC).");
    } catch {
      setImportMsg("Could not load the demo wallet.");
    }
  };

  const doImportKey = () => {
    if (!importKey.trim()) return;
    try {
      burner.importKey(importKey.trim());
      setImportMsg("Imported that burner wallet.");
      setImportKey("");
    } catch {
      setImportMsg("That key did not parse — paste the base58 secret key.");
    }
  };

  const selected = useMemo(
    () => markets.find((m) => m.marketId === selectedId) ?? markets[0] ?? null,
    [markets, selectedId],
  );

  const refreshMarkets = useCallback(async () => {
    try {
      const client = readOnlyClient();
      const { markets: list, totalLive } = await listPredictMarkets(client);
      setTotalLive(totalLive);
      // Pin this browser's own markets first: a created market has a 7-day
      // duration, so it sorts last and is cut by the 100-cap otherwise.
      let mine: PredictMarket[] = [];
      try {
        const pdas = loadMyMarketPdas().map((s) => new PublicKey(s));
        mine = await fetchPredictMarketsByPda(client, pdas);
      } catch {
        mine = [];
      }
      const seen = new Set(mine.map((m) => m.pda.toBase58()));
      const merged = [...mine, ...list.filter((m) => !seen.has(m.pda.toBase58()))];
      setMarkets(merged);
      onMarkets(merged);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "failed to load markets");
    } finally {
      setLoading(false);
    }
  }, [onMarkets]);

  useEffect(() => {
    refreshMarkets();
    const t = setInterval(refreshMarkets, 20000);
    return () => clearInterval(t);
  }, [refreshMarkets]);

  // Load YES/NO balances for the selected market.
  useEffect(() => {
    if (!selected || !burner.publicKey) {
      setBalances(null);
      return;
    }
    let cancelled = false;
    const conn = new Connection(DEVNET.rpc, "confirmed");
    const client = readOnlyClient();
    marketBalances(conn, client, selected.pda, burner.publicKey).then((b) => {
      if (!cancelled) setBalances(b);
    });
    return () => {
      cancelled = true;
    };
  }, [selected?.pda, burner.publicKey, burner.balances]);

  const quote = useMemo(() => {
    if (!selected) return null;
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) return null;
    try {
      const yes = quoteSwap(selected.raw, "usdcToYes", Math.floor(amt * 1e6));
      const no = quoteSwap(selected.raw, "usdcToNo", Math.floor(amt * 1e6));
      return { yes, no };
    } catch {
      return null;
    }
  }, [selected, amount]);

  const doSwap = async (dir: SwapDirection) => {
    if (!selected || !burner.client) return;
    setTradeBusy(true);
    setTradeErr(null);
    setTradeMsg(null);
    try {
      const amt = Number(amount);
      if (!Number.isFinite(amt) || amt <= 0) throw new Error("Enter an amount in mUSDC");
      const q = quoteSwap(selected.raw, dir, Math.floor(amt * 1e6));
      const sig = await burner.client.send.swap(selected.pda, dir, Math.floor(amt * 1e6), minOutput(q));
      await burner.refresh();
      await refreshMarkets();
      setTradeMsg(
        `Bought ${(q.out / 1e6).toFixed(2)} ${dir === "usdcToYes" ? "YES" : dir === "usdcToNo" ? "NO" : ""} for ${amt} mUSDC (fee ${(q.fee / 1e6).toFixed(2)}). Tx ${sig.slice(0, 12)}…`,
      );
    } catch (e) {
      setTradeErr(e instanceof Error ? e.message : "swap failed");
    } finally {
      setTradeBusy(false);
    }
  };

  const doSell = async (dir: "yesToUsdc" | "noToUsdc") => {
    if (!selected || !burner.client || !balances) return;
    setTradeBusy(true);
    setTradeErr(null);
    setTradeMsg(null);
    try {
      const held = dir === "yesToUsdc" ? balances.yes : balances.no;
      if (held <= 0) throw new Error("Nothing to sell");
      const raw = Math.floor(held * 1e6);
      const q = quoteSwap(selected.raw, dir, raw);
      const sig = await burner.client.send.swap(selected.pda, dir, raw, minOutput(q));
      await burner.refresh();
      await refreshMarkets();
      setTradeMsg(`Sold ${held.toFixed(2)} ${dir === "yesToUsdc" ? "YES" : "NO"} for ~${(q.out / 1e6).toFixed(2)} mUSDC. Tx ${sig.slice(0, 12)}…`);
    } catch (e) {
      setTradeErr(e instanceof Error ? e.message : "sell failed");
    } finally {
      setTradeBusy(false);
    }
  };

  const doCreate = async () => {
    if (!burner.client || !newName.trim()) return;
    setCreating(true);
    setCreateMsg(null);
    setTradeErr(null);
    try {
      const days = Math.max(1, Math.min(30, Number(newDuration) || 7));
      const { marketPda } = await burner.client.send.createMarket({
        name: newName.trim().slice(0, 64),
        durationSecs: days * 86400,
        initialPriceBps: 5000,
        depositUsdc: 50,
      });
      saveMyMarketPda(marketPda);
      await burner.refresh();
      await refreshMarkets();
      setCreateMsg(`Market created: ${marketPda.slice(0, 12)}… — you are its authority and can resolve it after it ends.`);
      setNewName("");
    } catch (e) {
      setTradeErr(e instanceof Error ? e.message : "create failed");
    } finally {
      setCreating(false);
    }
  };

  const doClaim = async () => {
    if (!selected || !burner.client || !selected.resolved || !selected.winner) return;
    setTradeBusy(true);
    setTradeErr(null);
    try {
      const sig = await burner.client.send.claimWinnings(selected.pda);
      await burner.refresh();
      setTradeMsg(`Claimed winnings. Tx ${sig.slice(0, 12)}…`);
    } catch (e) {
      setTradeErr(e instanceof Error ? e.message : "claim failed");
    } finally {
      setTradeBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Traction — REAL devnet numbers, verified on-chain (scripts/traction.cjs).
          Trades/volume/wallets/markets-created are PerpPredict's own activity
          via its two wallets; live-market count is read live from devnet. */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3">
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
          <span className="font-semibold">PerpPredict on devnet</span>
          <span>
            <span className="font-mono font-semibold text-emerald-300">{TRACTION_SNAPSHOT.trades}</span>{" "}
            <span className="text-zinc-400">trades</span>
          </span>
          <span>
            <span className="font-mono font-semibold text-emerald-300">{TRACTION_SNAPSHOT.volumeMusdc}</span>{" "}
            <span className="text-zinc-400">mUSDC volume</span>
          </span>
          <span>
            <span className="font-mono font-semibold text-emerald-300">{TRACTION_SNAPSHOT.wallets}</span>{" "}
            <span className="text-zinc-400">wallets</span>
          </span>
          <span>
            <span className="font-mono font-semibold text-emerald-300">{TRACTION_SNAPSHOT.marketsCreated}</span>{" "}
            <span className="text-zinc-400">markets created</span>
          </span>
          <span>
            <span className="font-mono font-semibold text-emerald-300">
              {totalLive === null ? "…" : totalLive.toLocaleString()}
            </span>{" "}
            <span className="text-zinc-400">live markets on devnet</span>
          </span>
        </div>
        <p className="mt-1 text-xs text-zinc-500">
          Real on-chain devnet numbers — verified {TRACTION_SNAPSHOT.verifiedAt} from the
          pm-AMM program (see scripts/traction.cjs). Devnet only; no testnet volume is
          shown as mainnet traction.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      {/* Markets list */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
          <h2 className="font-semibold">Prediction markets — pm-AMM (devnet)</h2>
          <span className="text-xs text-zinc-400">
            {markets.length} live · 2% fee on the USDC leg · 1 winning token = 1 mUSDC
          </span>
        </div>
        <div className="max-h-[560px] overflow-auto">
          {loading && <p className="px-4 py-8 text-center text-sm text-zinc-500">Loading devnet markets…</p>}
          {err && <p className="px-4 py-4 text-sm text-rose-400">{err}</p>}
          {!loading && markets.length === 0 && !err && (
            <p className="px-4 py-8 text-center text-sm text-zinc-500">
              No live markets on devnet right now — create the first one below.
            </p>
          )}
          <div className="divide-y divide-zinc-900">
            {markets.map((m) => (
              <button
                key={m.marketId}
                onClick={() => setSelectedId(m.marketId)}
                className={`w-full text-left px-4 py-3 hover:bg-zinc-900 ${selected?.marketId === m.marketId ? "bg-zinc-900" : ""}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="font-medium text-sm leading-snug">
                    {m.mine && (
                      <span className="mr-1.5 rounded-full bg-amber-400/20 text-amber-300 px-1.5 py-0.5 text-[10px] font-semibold align-middle">
                        YOURS
                      </span>
                    )}
                    {m.name}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <RiskBadgeChip m={m} />
                    <span className="rounded-full bg-emerald-500/15 text-emerald-300 px-2 py-0.5 text-xs font-mono">
                      YES {fmtPct(m.price)}
                    </span>
                  </span>
                </div>
                <div className="mt-1 flex gap-3 text-xs text-zinc-500">
                  <span>NO {fmtPct(1 - m.price)}</span>
                  <span>ends in {formatCountdown(m.secondsLeft)}</span>
                  <span>#{m.marketId}</span>
                </div>
                {/* odds bar */}
                <div className="mt-2 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div className="h-full bg-emerald-500" style={{ width: `${m.price * 100}%` }} />
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Trade panel */}
      <div className="space-y-4">
        {/* Burner wallet */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
          <h3 className="font-semibold">Your devnet wallet (burner)</h3>
          {burner.status === "loading" && <p className="text-xs text-zinc-400 mt-1">Creating your burner wallet…</p>}
          {burner.status === "funding" && <p className="text-xs text-zinc-400 mt-1">Funding from the faucet (1,000 mUSDC + SOL)…</p>}
          {burner.status === "error" && (
            <p className="text-xs text-rose-400 mt-1">Faucet: {burner.error} — try again in a bit.</p>
          )}
          {burner.status === "ready" && burner.publicKey && (
            <div className="mt-1 text-xs space-y-1">
              <div className="font-mono break-all text-zinc-300">{burner.publicKey.toBase58()}</div>
              <div className="text-zinc-400">
                <span className="font-mono text-zinc-200">{burner.balances?.usdc.toFixed(0) ?? "—"} mUSDC</span>
                {" · "}
                <span className="font-mono text-zinc-200">{burner.balances?.sol.toFixed(3) ?? "—"} SOL</span>
              </div>
              <p className="text-zinc-500">
                One-tap trading, no wallet install. Devnet only — the key lives in your browser.
              </p>
            </div>
          )}
          {DEMO_SECRET && !usingDemo && burner.status === "ready" && (
            <button
              onClick={useDemoWallet}
              className="mt-3 w-full rounded-lg bg-amber-400 py-2 text-xs font-semibold text-black"
            >
              Use the shared demo wallet — pre-funded 0.5 SOL + 1,000 mUSDC, one tap
            </button>
          )}
          {usingDemo && (
            <p className="mt-2 text-xs text-amber-300">Using the shared demo wallet.</p>
          )}
          {importMsg && <p className="mt-2 text-xs text-zinc-400 break-words">{importMsg}</p>}
          <div className="mt-3 flex gap-2">
            <input
              value={importKey}
              onChange={(e) => setImportKey(e.target.value)}
              placeholder="Import a burner secret key (base58)…"
              className="min-w-0 flex-1 rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-1.5 text-xs text-zinc-100 font-mono"
            />
            <button
              onClick={doImportKey}
              disabled={!importKey.trim()}
              className="shrink-0 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
            >
              Import
            </button>
          </div>
        </div>

        {/* Trade */}
        {selected && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
            <h3 className="font-semibold leading-snug">{selected.name}</h3>
            <div className="mt-2 flex flex-wrap gap-2 text-sm">
              <span className="rounded-lg bg-emerald-500/15 text-emerald-300 px-3 py-1.5 font-mono font-semibold">
                YES {fmtPct(selected.price)}
              </span>
              <span className="rounded-lg bg-rose-500/15 text-rose-300 px-3 py-1.5 font-mono font-semibold">
                NO {fmtPct(1 - selected.price)}
              </span>
              <span className="rounded-lg bg-zinc-800 px-3 py-1.5 text-zinc-300">
                {formatCountdown(selected.secondsLeft)} left
              </span>
              <RiskBadgeChip m={selected} />
            </div>
            {selected && riskBadge(selected)?.tone === "thin" && (
              <p className="mt-2 text-xs text-zinc-400">
                Thin market: under 1 outcome token ever minted on-chain (
                {distributedTokens(selected).toFixed(2)} minted) — this price is still
                the seed, not crowd wisdom. A single trade can move it a lot.
              </p>
            )}
            {balances && (balances.yes > 0 || balances.no > 0) && (
              <p className="mt-2 text-xs text-zinc-400">
                Your position: <span className="font-mono text-emerald-300">{balances.yes.toFixed(2)} YES</span>
                {" · "}
                <span className="font-mono text-rose-300">{balances.no.toFixed(2)} NO</span>
              </p>
            )}
            <label className="mt-3 block text-xs text-zinc-400">
              Amount (mUSDC)
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                inputMode="decimal"
                className="mt-1 w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 font-mono"
              />
            </label>
            {quote && (
              <p className="mt-2 text-xs text-zinc-400">
                {amount} mUSDC → ~{(quote.yes.out / 1e6).toFixed(2)} YES or ~{(quote.no.out / 1e6).toFixed(2)} NO
                (fee ~{(quote.yes.fee / 1e6).toFixed(2)})
              </p>
            )}
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => doSwap("usdcToYes")}
                disabled={tradeBusy || burner.status !== "ready"}
                className="flex-1 rounded-lg bg-emerald-500 py-2.5 font-semibold text-black disabled:opacity-40"
              >
                Buy YES
              </button>
              <button
                onClick={() => doSwap("usdcToNo")}
                disabled={tradeBusy || burner.status !== "ready"}
                className="flex-1 rounded-lg bg-rose-500 py-2.5 font-semibold text-black disabled:opacity-40"
              >
                Buy NO
              </button>
            </div>
            {balances && (balances.yes > 0 || balances.no > 0) && (
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => doSell("yesToUsdc")}
                  disabled={tradeBusy || balances.yes <= 0}
                  className="flex-1 rounded-lg bg-zinc-800 py-2 text-xs font-semibold disabled:opacity-40"
                >
                  Sell all YES
                </button>
                <button
                  onClick={() => doSell("noToUsdc")}
                  disabled={tradeBusy || balances.no <= 0}
                  className="flex-1 rounded-lg bg-zinc-800 py-2 text-xs font-semibold disabled:opacity-40"
                >
                  Sell all NO
                </button>
              </div>
            )}
            {selected.resolved && selected.winner && (
              <button
                onClick={doClaim}
                disabled={tradeBusy}
                className="mt-2 w-full rounded-lg bg-amber-400 py-2 font-semibold text-black disabled:opacity-40"
              >
                Claim winnings ({selected.winner.toUpperCase()} won — 1 token = 1 mUSDC)
              </button>
            )}
            {tradeBusy && <p className="mt-2 text-xs text-zinc-400">Sending transaction…</p>}
            {tradeErr && <p className="mt-2 text-xs text-rose-400">{tradeErr}</p>}
            {tradeMsg && <p className="mt-2 text-xs text-emerald-400 break-words">{tradeMsg}</p>}
          </div>
        )}

        {/* Create market */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
          <h3 className="font-semibold">Create a market</h3>
          <p className="text-xs text-zinc-400 mt-1">
            Seed it with 50 mUSDC. You become its authority and resolve it after it ends.
          </p>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Will SOL top $100 by New Year?"
            className="mt-3 w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100"
          />
          <div className="mt-2 flex gap-2">
            <label className="flex-1 text-xs text-zinc-400">
              Duration (days)
              <input
                value={newDuration}
                onChange={(e) => setNewDuration(e.target.value)}
                inputMode="numeric"
                className="mt-1 w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 font-mono"
              />
            </label>
            <button
              onClick={doCreate}
              disabled={creating || burner.status !== "ready" || !newName.trim()}
              className="mt-4 rounded-lg bg-white px-4 font-semibold text-black disabled:opacity-40"
            >
              {creating ? "Creating…" : "Create"}
            </button>
          </div>
          {createMsg && <p className="mt-2 text-xs text-emerald-400 break-words">{createMsg}</p>}
        </div>
      </div>
      </div>
    </div>
  );
}

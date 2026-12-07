"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { useBurnerWallet } from "@/lib/pm-amm/useBurnerWallet";
import { DEVNET } from "@/lib/pm-amm/burner";
import { isPdaAuthority } from "@/lib/pda-resolver";
import { quoteSwap, minOutput } from "@/lib/pm-amm/pm-amm-helpers";
import type { SwapDirection } from "@pm-amm/sdk";
import {
  listPredictMarkets,
  fetchPredictMarketsByPda,
  fetchPredictMarketById,
  marketBalances,
  formatCountdown,
  readOnlyClient,
  riskBadge,
  distributedTokens,
  TRACTION_SNAPSHOT,
  type PredictMarket,
} from "@/lib/predict";
import { fetchSpotPrice } from "@/lib/pyth";
import {
  STRIKE_ASSETS,
  STRIKE_DURATIONS,
  STRIKE_SEED_USDC,
  roundStrike,
  strikeMarketName,
  parseStrikeMarket,
  resolveStrikeMarket,
  savePythProof,
  loadPythProof,
  loadAllPythProofs,
  type PythProofDoc,
  type StrikeAsset,
} from "@/lib/strike";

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

/** Create tx signatures for markets this browser created (localStorage) — shown in the detail panel when known. */
const MY_CREATE_SIGS_KEY = "perp-terminal-my-create-sigs";
function loadMyCreateSigs(): Record<string, string> {
  try {
    const raw = localStorage.getItem(MY_CREATE_SIGS_KEY);
    const obj = raw ? (JSON.parse(raw) as unknown) : {};
    return obj && typeof obj === "object" && !Array.isArray(obj)
      ? (obj as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}
function saveMyCreateSig(pda: string, sig: string) {
  try {
    const sigs = loadMyCreateSigs();
    if (!sigs[pda]) {
      localStorage.setItem(MY_CREATE_SIGS_KEY, JSON.stringify({ ...sigs, [pda]: sig }));
    }
  } catch {
    // storage unavailable — the signature just won't be shown.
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
  // Pyth price-strike creation.
  const [strikeAsset, setStrikeAsset] = useState<StrikeAsset>("SOL");
  const [strikePrice, setStrikePrice] = useState("");
  const [strikeDuration, setStrikeDuration] = useState(900);
  const [spotPrice, setSpotPrice] = useState<number | null>(null);
  const [spotLoading, setSpotLoading] = useState(true);
  const [strikeCreating, setStrikeCreating] = useState(false);
  const [strikeMsg, setStrikeMsg] = useState<string | null>(null);
  // Pyth resolution.
  const [resolving, setResolving] = useState(false);
  const [resolveMsg, setResolveMsg] = useState<string | null>(null);
  const [resolveErr, setResolveErr] = useState<string | null>(null);
  const [proofPdas, setProofPdas] = useState<Set<string>>(new Set());
  // Track a market by PDA (e.g. one created in another browser).
  const [trackPda, setTrackPda] = useState("");
  const [trackMsg, setTrackMsg] = useState<string | null>(null);
  const [trackBusy, setTrackBusy] = useState(false);
  const [copiedPda, setCopiedPda] = useState(false);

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
      // includeExpired: an expired strike market must stay visible so its
      // creator can resolve it with Pyth; a resolved one shows its proof.
      let mine: PredictMarket[] = [];
      try {
        const pdas = loadMyMarketPdas().map((s) => new PublicKey(s));
        mine = await fetchPredictMarketsByPda(client, pdas, { includeExpired: true });
      } catch {
        mine = [];
      }
      const seen = new Set(mine.map((m) => m.pda.toBase58()));
      const merged = [...mine, ...list.filter((m) => !seen.has(m.pda.toBase58()))];
      setMarkets(merged);
      setProofPdas(new Set(Object.keys(loadAllPythProofs())));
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

  // Live Pyth spot for the strike form (auto-fills the strike, rounded).
  // Loading is set in the asset select's onChange (an event handler), not
  // here — setState synchronously inside an effect is a lint error.
  useEffect(() => {
    let cancelled = false;
    const conn = new Connection(DEVNET.rpc, "confirmed");
    fetchSpotPrice(strikeAsset, conn)
      .then((p) => {
        if (cancelled) return;
        setSpotPrice(p);
        setStrikePrice(String(roundStrike(strikeAsset, p)));
        setSpotLoading(false);
      })
      .catch(() => {
        if (!cancelled) setSpotLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [strikeAsset]);

  // Stored Pyth proof for the selected market (if this browser resolved it).
  // Read during render, not in an effect: the proof only changes when the
  // user selects another market or resolves (both event handlers).
  const proof: PythProofDoc | null = selected
    ? loadPythProof(selected.pda.toBase58())
    : null;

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
      const { marketPda, signature } = await burner.client.send.createMarket({
        name: newName.trim().slice(0, 64),
        durationSecs: days * 86400,
        initialPriceBps: 5000,
        depositUsdc: 50,
      });
      saveMyMarketPda(marketPda);
      saveMyCreateSig(marketPda, signature);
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

  const doCreateStrike = async () => {
    if (!burner.client) return;
    const strike = Number(strikePrice);
    if (!Number.isFinite(strike) || strike <= 0) {
      setTradeErr("Enter a valid strike price");
      return;
    }
    setStrikeCreating(true);
    setStrikeMsg(null);
    setTradeErr(null);
    try {
      const endTs = Math.floor(Date.now() / 1000) + strikeDuration;
      const name = strikeMarketName(strikeAsset, strike, endTs);
      const { marketPda, signature } = await burner.client.send.createMarket({
        name,
        durationSecs: strikeDuration,
        initialPriceBps: 5000,
        depositUsdc: STRIKE_SEED_USDC,
      });
      saveMyMarketPda(marketPda);
      saveMyCreateSig(marketPda, signature);
      await burner.refresh();
      await refreshMarkets();
      setStrikeMsg(
        `Strike market created: ${name} — you are its authority; resolve it with Pyth after it ends.`,
      );
    } catch (e) {
      setTradeErr(e instanceof Error ? e.message : "create failed");
    } finally {
      setStrikeCreating(false);
    }
  };

  const doResolve = async () => {
    if (!selected || !burner.client) return;
    setResolving(true);
    setResolveMsg(null);
    setResolveErr(null);
    try {
      const conn = new Connection(DEVNET.rpc, "confirmed");
      // PDA-authority markets resolve on-chain via the PDA program — any
      // wallet may call it (fee payer only). The provider below signs that
      // call; legacy markets still resolve authority-only as before.
      const provider = burner.keypair
        ? new AnchorProvider(conn, new Wallet(burner.keypair), {
            commitment: "confirmed",
          })
        : undefined;
      const res = await resolveStrikeMarket(
        burner.client,
        selected.pda,
        selected.name,
        selected.endTs,
        conn,
        undefined,
        { provider, authority: selected.authority, marketId: selected.marketId },
      );
      if (!res.ok) {
        // Guard refused: show the reason, never resolve on a stale price.
        setResolveErr(
          `Guard refused — awaiting fresh price, retrying. (${res.decision.reason}: ${res.decision.detail})`,
        );
        return;
      }
      if (res.proofDoc) {
        savePythProof(res.proofDoc);
        setProofPdas((prev) => new Set(prev).add(res.proofDoc!.marketPda));
      }
      setResolveMsg(
        `Resolved ${res.side?.toUpperCase()} — Pyth ${res.proof?.asset} $${res.proof?.price.toFixed(2)} ` +
          `at ${new Date((res.proof?.publishTime ?? 0) * 1000).toISOString()} (${res.proof?.source}). ` +
          `Tx ${res.signature?.slice(0, 12)}…`,
      );
      await burner.refresh();
      await refreshMarkets();
    } catch (e) {
      setResolveErr(e instanceof Error ? e.message : "resolve failed");
    } finally {
      setResolving(false);
    }
  };

  const doTrackPda = async () => {
    const input = trackPda.trim();
    if (!input) return;
    // Numeric market ID (the #ID shown in the market list): derive the PDA
    // from the ID and verify the market exists on-chain before tracking it.
    // A base58 PDA is 32–44 chars, a u64 market ID at most 20 digits, so a
    // short all-digit input is unambiguously an ID, never a PDA.
    if (/^\d+$/.test(input) && input.length <= 20) {
      setTrackBusy(true);
      setTrackMsg(null);
      try {
        const market = await fetchPredictMarketById(readOnlyClient(), BigInt(input));
        if (!market) {
          setTrackMsg(`No market with ID ${input} was found on devnet.`);
          return;
        }
        saveMyMarketPda(market.pda.toBase58());
        setTrackMsg(`Tracking ${market.name} — it will appear in your markets.`);
        setTrackPda("");
        await refreshMarkets();
      } catch (e) {
        setTrackMsg(e instanceof Error ? e.message : "Lookup failed — try again.");
      } finally {
        setTrackBusy(false);
      }
      return;
    }
    // Base58 PDA path (unchanged).
    try {
      const pda = new PublicKey(input);
      saveMyMarketPda(pda.toBase58());
      setTrackMsg(`Tracking ${pda.toBase58().slice(0, 12)}… — it will appear in your markets.`);
      setTrackPda("");
      refreshMarkets();
    } catch {
      setTrackMsg("That PDA did not parse — paste a base58 market address or a numeric market ID.");
    }
  };

  const selectedStrike = selected ? parseStrikeMarket(selected.name) : null;
  const selectedIsAuthority =
    !!selected && !!burner.publicKey && selected.authority === burner.publicKey.toBase58();
  /** PDA-authority market: resolved on-chain by the PDA program, anyone may call it. */
  const selectedIsPda = selected ? isPdaAuthority(new PublicKey(selected.authority)) : false;
  /** Create tx signature for the selected market, if this browser created it. */
  const createSig = selected ? loadMyCreateSigs()[selected.pda.toBase58()] : undefined;

  const copyPda = async () => {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(selected.pda.toBase58());
      setCopiedPda(true);
      setTimeout(() => setCopiedPda(false), 2000);
    } catch {
      // clipboard unavailable — the PDA text stays visible to copy manually.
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
                onClick={() => {
                  setSelectedId(m.marketId);
                  setCopiedPda(false);
                  setResolveMsg(null);
                  setResolveErr(null);
                }}
                className={`w-full text-left px-4 py-3 hover:bg-zinc-900 ${selected?.marketId === m.marketId ? "bg-zinc-900" : ""}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="font-medium text-sm leading-snug">
                    {m.mine && (
                      <span className="mr-1.5 rounded-full bg-amber-400/20 text-amber-300 px-1.5 py-0.5 text-[10px] font-semibold align-middle">
                        YOURS
                      </span>
                    )}
                    {parseStrikeMarket(m.name) && (
                      <span
                        title="Price-strike market — resolvable with a Pyth price proof after expiry (client-side, by the creator wallet; not an on-chain oracle)."
                        className="mr-1.5 rounded-full bg-sky-400/20 text-sky-300 px-1.5 py-0.5 text-[10px] font-semibold align-middle"
                      >
                        PYTH STRIKE
                      </span>
                    )}
                    {isPdaAuthority(new PublicKey(m.authority)) && (
                      <span
                        title="PDA market — the on-chain PDA program is its authority and resolves it automatically from the Pyth push feed after expiry; anyone can also resolve it from here."
                        className="mr-1.5 rounded-full bg-emerald-400/20 text-emerald-300 px-1.5 py-0.5 text-[10px] font-semibold align-middle"
                      >
                        PDA AUTO-RESOLVE
                      </span>
                    )}
                    {proofPdas.has(m.pda.toBase58()) && (
                      <span
                        title="Resolved with a Pyth price proof — open the market to see the proof."
                        className="mr-1.5 rounded-full bg-violet-400/20 text-violet-300 px-1.5 py-0.5 text-[10px] font-semibold align-middle"
                      >
                        AUTO-RESOLVED BY PYTH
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
              {selectedStrike && (
                <span
                  title="Price-strike market — resolvable with a Pyth price proof after expiry."
                  className="rounded-lg bg-sky-400/20 text-sky-300 px-3 py-1.5 text-xs font-semibold"
                >
                  PYTH STRIKE · {selectedStrike.asset} &gt; ${selectedStrike.strike.toFixed(2)}
                </span>
              )}
              {proof && (
                <span
                  title="Resolved with a Pyth price proof — see the proof below."
                  className="rounded-lg bg-violet-400/20 text-violet-300 px-3 py-1.5 text-xs font-semibold"
                >
                  AUTO-RESOLVED BY PYTH
                </span>
              )}
            </div>
            {/* Market address — the PDA is what re-finds a market after it
                drops off the live list, so it is always shown here, copyable. */}
            <div className="mt-2 space-y-0.5 text-xs text-zinc-500">
              <div className="flex items-center gap-2">
                <span className="shrink-0">Market PDA</span>
                <span className="font-mono break-all text-zinc-300">{selected.pda.toBase58()}</span>
                <button
                  onClick={copyPda}
                  className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 font-semibold text-zinc-300"
                >
                  {copiedPda ? "Copied" : "Copy"}
                </button>
              </div>
              <div>
                Market ID <span className="font-mono text-zinc-300">#{selected.marketId}</span>
              </div>
              {createSig && (
                <div>
                  Create tx <span className="font-mono break-all text-zinc-300">{createSig}</span>
                </div>
              )}
            </div>
            {selectedStrike && (
              <p className="mt-2 text-xs text-zinc-400">
                Strike market: YES wins if {selectedStrike.asset} is above $
                {selectedStrike.strike.toFixed(2)} at expiry (
                {new Date(selected.endTs * 1000).toISOString()}). Resolution is
                client-side by the creator wallet using a Pyth price proof —
                not an on-chain oracle.
              </p>
            )}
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
            {!selected.expired && (
              <>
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
                    {amount} mUSDC → ~{(quote.yes.out / 1e6).toFixed(2)} YES or ~
                    {(quote.no.out / 1e6).toFixed(2)} NO (fee ~{(quote.yes.fee / 1e6).toFixed(2)})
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
              </>
            )}
            {selected.expired && !selected.resolved && (
              <div className="mt-3 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
                {selectedStrike && (selectedIsAuthority || selectedIsPda) ? (
                  <>
                    <p className="text-xs font-semibold text-sky-300">
                      This strike market ended — resolve it with Pyth
                    </p>
                    <p className="mt-1 text-xs text-zinc-400">
                      {selectedIsPda
                        ? "PDA market: anyone can resolve it — the on-chain PDA program checks the Pyth push price against the stored strike and settles it (the keeper does this automatically; this button is the manual path)."
                        : "Fetches the Pyth price at expiry, checks the guard (fresh price, confidence ≤ 5%), then resolves on-chain. Resolve within 5 minutes after expiry — the on-chain push price goes stale after that and the guard will refuse. A refused market stays unresolved; retry when a fresh price is available."}
                    </p>
                    <button
                      onClick={doResolve}
                      disabled={resolving || burner.status !== "ready"}
                      className="mt-2 w-full rounded-lg bg-sky-400 py-2 text-xs font-semibold text-black disabled:opacity-40"
                    >
                      {resolving ? "Fetching Pyth price…" : selectedIsPda ? "Resolve via PDA program" : "Resolve with Pyth"}
                    </button>
                    {resolveErr && <p className="mt-2 text-xs text-amber-300 break-words">{resolveErr}</p>}
                  </>
                ) : selectedStrike ? (
                  <p className="text-xs text-zinc-400">
                    This strike market ended — only its creator wallet can
                    resolve it with Pyth.
                  </p>
                ) : (
                  <p className="text-xs text-zinc-400">
                    This market has ended — only its creator can resolve it.
                  </p>
                )}
              </div>
            )}
            {proof && (
              <div className="mt-3 rounded-lg border border-violet-500/30 bg-violet-500/10 p-3">
                <p className="text-xs font-semibold text-violet-300">
                  Pyth proof — {proof.side.toUpperCase()} won
                </p>
                <dl className="mt-1 space-y-0.5 text-xs text-zinc-300">
                  <div className="flex justify-between gap-2">
                    <dt className="text-zinc-500">Price</dt>
                    <dd className="font-mono">
                      {proof.asset} ${proof.pyth.price.toFixed(2)} (strike $
                      {proof.strike.toFixed(2)})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-zinc-500">Published</dt>
                    <dd className="font-mono">
                      {new Date(proof.pyth.publishTime * 1000).toISOString()}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-zinc-500">Source</dt>
                    <dd className="font-mono">
                      {proof.pyth.source === "hermes"
                        ? "Hermes (exact price at expiry + VAA)"
                        : "on-chain push (latest price near expiry)"}
                    </dd>
                  </div>
                  {proof.pyth.vaa && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-zinc-500">VAA</dt>
                      <dd className="font-mono break-all text-right">
                        {proof.pyth.vaa.slice(0, 24)}…
                      </dd>
                    </div>
                  )}
                  {proof.pyth.hermesUrl && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-zinc-500">Hermes URL</dt>
                      <dd className="font-mono break-all text-right">{proof.pyth.hermesUrl}</dd>
                    </div>
                  )}
                  {proof.pyth.account && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-zinc-500">Feed account</dt>
                      <dd className="font-mono break-all text-right">{proof.pyth.account}</dd>
                    </div>
                  )}
                  {proof.pyth.slot !== undefined && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-zinc-500">Slot</dt>
                      <dd className="font-mono">{proof.pyth.slot}</dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <dt className="text-zinc-500">Resolve tx</dt>
                    <dd className="font-mono break-all text-right">{proof.resolveSignature}</dd>
                  </div>
                </dl>
                <p className="mt-2 text-[11px] leading-relaxed text-zinc-500 break-words">
                  {proof.verify}
                </p>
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
            {resolveMsg && <p className="mt-2 text-xs text-emerald-400 break-words">{resolveMsg}</p>}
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
          <div className="mt-3 border-t border-zinc-800 pt-3">
            <label className="text-xs text-zinc-400">
              Track a market by PDA or numeric ID (e.g. one created in another browser)
              <div className="mt-1 flex gap-2">
                <input
                  value={trackPda}
                  onChange={(e) => setTrackPda(e.target.value)}
                  placeholder="Market PDA (base58) or #ID…"
                  className="min-w-0 flex-1 rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-1.5 text-xs text-zinc-100 font-mono"
                />
                <button
                  onClick={doTrackPda}
                  disabled={!trackPda.trim() || trackBusy}
                  className="shrink-0 rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                >
                  {trackBusy ? "Looking up…" : "Track"}
                </button>
              </div>
            </label>
            {trackMsg && <p className="mt-2 text-xs text-zinc-400 break-words">{trackMsg}</p>}
          </div>
        </div>

        {/* Create a Pyth price-strike market */}
        <div className="rounded-xl border border-sky-500/30 bg-zinc-950/60 p-4">
          <h3 className="font-semibold">Create a Pyth price-strike market</h3>
          <p className="text-xs text-zinc-400 mt-1">
            YES wins if the asset is above the strike at expiry. Seeded with{" "}
            {STRIKE_SEED_USDC} mUSDC. You become its authority and resolve it
            after it ends with a Pyth price proof — client-side, by your
            wallet. This is not an on-chain oracle: the proof is shown
            publicly and anyone can re-verify it.
          </p>
          <div className="mt-3 flex gap-2">
            <label className="flex-1 text-xs text-zinc-400">
              Asset
              <select
                value={strikeAsset}
                onChange={(e) => {
                  setStrikeAsset(e.target.value as StrikeAsset);
                  setSpotLoading(true);
                }}
                className="mt-1 w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100"
              >
                {STRIKE_ASSETS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex-1 text-xs text-zinc-400">
              Duration
              <select
                value={strikeDuration}
                onChange={(e) => setStrikeDuration(Number(e.target.value))}
                className="mt-1 w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100"
              >
                {STRIKE_DURATIONS.map((d) => (
                  <option key={d.secs} value={d.secs}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="mt-2 block text-xs text-zinc-400">
            Strike price (USD)
            <input
              value={strikePrice}
              onChange={(e) => setStrikePrice(e.target.value)}
              inputMode="decimal"
              className="mt-1 w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 font-mono"
            />
          </label>
          <p className="mt-1 text-xs text-zinc-500">
            {spotLoading
              ? "Reading live Pyth spot…"
              : spotPrice !== null
                ? `Live Pyth spot: $${spotPrice.toFixed(2)} (auto-filled, rounded to the nearest $${
                    strikeAsset === "SOL" ? "1" : "100"
                  })`
                : "Live Pyth spot unavailable — enter a strike manually."}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Market name format: &quot;SOL &gt; 212.00 @ 2026-12-05T10:00:00Z&quot;
            (asset &gt; strike @ expiry ISO) — set automatically when you
            create it.
          </p>
          <button
            onClick={doCreateStrike}
            disabled={
              strikeCreating ||
              burner.status !== "ready" ||
              !strikePrice ||
              !Number.isFinite(Number(strikePrice)) ||
              Number(strikePrice) <= 0
            }
            className="mt-3 w-full rounded-lg bg-sky-400 py-2 font-semibold text-black disabled:opacity-40"
          >
            {strikeCreating ? "Creating…" : "Create strike market"}
          </button>
          {strikeMsg && <p className="mt-2 text-xs text-emerald-400 break-words">{strikeMsg}</p>}
        </div>
      </div>
      </div>
    </div>
  );
}

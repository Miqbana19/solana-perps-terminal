"use client";

// Wallet Standard connect button (Phantom, Solflare, …) via @solana/kit.
// This is the mainnet-identity wallet: it lets the terminal look up your
// Phoenix trader state. Prediction-market trading uses the one-tap devnet
// burner wallet instead (no install needed).
import { useEffect, useState } from "react";
import {
  useConnect,
  useConnectedWallet,
  useDisconnect,
  useWallets,
  useWalletStatus,
} from "@solana/kit-plugin-wallet/react";
import { client } from "@/lib/solana-client";

export default function WalletBar() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const wallets = useWallets(client);
  const connected = useConnectedWallet(client);
  const status = useWalletStatus(client);
  const { dispatch: connect, isRunning: connecting } = useConnect(client);
  const { dispatch: disconnect } = useDisconnect(client);

  // Wallet discovery runs only in the browser; render a stable placeholder
  // until mounted so server and client HTML match (no hydration error).
  if (!mounted) {
    return <span className="text-xs text-zinc-400">Connect wallet</span>;
  }

  if (connected) {
    const addr = connected.account.address;
    return (
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-emerald-500/15 text-emerald-300 px-3 py-1.5 text-xs font-mono">
          {addr.slice(0, 4)}…{addr.slice(-4)}
        </span>
        <button
          onClick={() => disconnect()}
          className="rounded-full bg-zinc-800 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-700"
        >
          Disconnect
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {status === "pending" ? (
        <span className="text-xs text-zinc-400">Looking for wallets…</span>
      ) : wallets.length === 0 ? (
        <span className="text-xs text-zinc-400">No wallet found — install Phantom or Solflare</span>
      ) : (
        wallets.slice(0, 3).map((w) => (
          <button
            key={w.name}
            disabled={connecting}
            onClick={() => connect(w)}
            className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-40"
          >
            Connect {w.name}
          </button>
        ))
      )}
    </div>
  );
}

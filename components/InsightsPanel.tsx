"use client";

import type { Insight } from "@/lib/insights";

const KIND_LABEL: Record<Insight["kind"], string> = {
  funding: "Funding",
  momentum: "Momentum",
  odds: "Odds",
  expiry: "Expiry",
  volume: "Volume",
  skew: "Order book",
  risk: "Risk",
};

const SEV_STYLE: Record<Insight["severity"], string> = {
  info: "border-zinc-800 bg-zinc-950/60",
  watch: "border-amber-500/40 bg-amber-500/5",
  alert: "border-rose-500/40 bg-rose-500/5",
};

const SEV_DOT: Record<Insight["severity"], string> = {
  info: "bg-zinc-400",
  watch: "bg-amber-400",
  alert: "bg-rose-400",
};

export default function InsightsPanel({ insights }: { insights: Insight[] }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
        <h2 className="font-semibold">Signals — rule-based, every one cites its number</h2>
        <span className="text-xs text-zinc-400">Computed live from Phoenix + pm-AMM data</span>
      </div>
      <div className="divide-y divide-zinc-900">
        {insights.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-zinc-500">No signals right now — markets are quiet.</p>
        )}
        {insights.map((ins) => (
          <div key={ins.id} className={`px-4 py-3 border-l-2 ${SEV_STYLE[ins.severity]}`}>
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${SEV_DOT[ins.severity]}`} />
              <span className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
                {KIND_LABEL[ins.kind]}
              </span>
              {ins.symbol && <span className="text-xs font-mono text-zinc-500">{ins.symbol}</span>}
            </div>
            <p className="mt-1 font-medium text-sm">{ins.title}</p>
            <p className="mt-0.5 text-sm text-zinc-400 leading-relaxed">{ins.detail}</p>
          </div>
        ))}
      </div>
      <p className="px-4 py-3 text-xs text-zinc-500 border-t border-zinc-800">
        Signals are heuristics, not financial advice. Funding extremes, 24h moves, volume
        concentration, coin-flip odds, near-expiry markets and thin-market risk — each rule
        is transparent and checkable against the live data on this page. A market&apos;s
        risk badge (Thin / Expires soon / Deep) comes from on-chain tokens minted, not
        from a volume feed the program doesn&apos;t publish.
      </p>
    </div>
  );
}

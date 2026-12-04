// Paper trading for Phoenix perps.
// Phoenix perps are mainnet-only (real USDC collateral), so the terminal lets
// anyone practice perps risk-free with virtual money, priced off LIVE Phoenix
// mark prices. Positions persist in localStorage. This is the "learn &
// practice" half of the terminal; the prediction-market half trades for real
// on devnet via the pm-AMM burner wallet.

export type PaperSide = "long" | "short";

export interface PaperPosition {
  id: string;
  symbol: string;
  side: PaperSide;
  entryPrice: number;
  sizeUsd: number; // notional
  leverage: number;
  margin: number; // sizeUsd / leverage
  openedAt: number;
  closedAt?: number;
  exitPrice?: number;
  pnl?: number; // realized, USD
  status: "open" | "closed";
}

export interface PaperTrade {
  id: string;
  symbol: string;
  side: PaperSide;
  price: number;
  sizeUsd: number;
  leverage: number;
  pnl: number;
  at: number;
  kind: "open" | "close";
}

export interface PaperState {
  balance: number; // virtual USD (starts 10,000)
  positions: PaperPosition[];
  history: PaperTrade[];
}

const KEY = "perp-terminal-paper-v1";
export const PAPER_START_BALANCE = 10_000;

export function loadPaper(): PaperState {
  if (typeof window === "undefined")
    return { balance: PAPER_START_BALANCE, positions: [], history: [] };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as PaperState;
  } catch {
    // corrupted: reset
  }
  return { balance: PAPER_START_BALANCE, positions: [], history: [] };
}

export function savePaper(s: PaperState) {
  if (typeof window !== "undefined") localStorage.setItem(KEY, JSON.stringify(s));
}

export function resetPaper(): PaperState {
  const s: PaperState = { balance: PAPER_START_BALANCE, positions: [], history: [] };
  savePaper(s);
  return s;
}

/** Unrealized PnL of an open position at the current mark price. */
export function unrealizedPnl(p: PaperPosition, markPrice: number): number {
  const move = (markPrice - p.entryPrice) / p.entryPrice;
  const signed = p.side === "long" ? move : -move;
  return signed * p.sizeUsd;
}

/** Open a paper position. Throws if margin exceeds balance. */
export function openPaperPosition(
  s: PaperState,
  symbol: string,
  side: PaperSide,
  price: number,
  sizeUsd: number,
  leverage: number,
): PaperState {
  const margin = sizeUsd / leverage;
  if (margin > s.balance) throw new Error("Not enough virtual balance for this margin");
  const pos: PaperPosition = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    symbol,
    side,
    entryPrice: price,
    sizeUsd,
    leverage,
    margin,
    openedAt: Date.now(),
    status: "open",
  };
  const next: PaperState = {
    balance: s.balance - margin,
    positions: [...s.positions, pos],
    history: [
      ...s.history,
      { id: pos.id, symbol, side, price, sizeUsd, leverage, pnl: 0, at: Date.now(), kind: "open" },
    ],
  };
  savePaper(next);
  return next;
}

/** Close a paper position at the current mark price. */
export function closePaperPosition(
  s: PaperState,
  id: string,
  markPrice: number,
): PaperState {
  const pos = s.positions.find((p) => p.id === id && p.status === "open");
  if (!pos) return s;
  const pnl = unrealizedPnl(pos, markPrice);
  const closed: PaperPosition = {
    ...pos,
    status: "closed",
    closedAt: Date.now(),
    exitPrice: markPrice,
    pnl,
  };
  const next: PaperState = {
    balance: s.balance + pos.margin + pnl,
    positions: s.positions.map((p) => (p.id === id ? closed : p)),
    history: [
      ...s.history,
      {
        id: pos.id,
        symbol: pos.symbol,
        side: pos.side,
        price: markPrice,
        sizeUsd: pos.sizeUsd,
        leverage: pos.leverage,
        pnl,
        at: Date.now(),
        kind: "close",
      },
    ],
  };
  savePaper(next);
  return next;
}

/** Total equity = balance + locked margin + unrealized PnL. */
export function paperEquity(s: PaperState, marks: Record<string, number>): number {
  const open = s.positions.filter((p) => p.status === "open");
  const unreal = open.reduce((acc, p) => {
    const m = marks[p.symbol];
    return acc + (m ? unrealizedPnl(p, m) : 0);
  }, 0);
  const locked = open.reduce((acc, p) => acc + p.margin, 0);
  return s.balance + locked + unreal;
}

/** Long/short open-interest skew from the order book (top-of-book depth). */
export function bookSkew(bids: [number, number][], asks: [number, number][]): number {
  const bidDepth = bids.slice(0, 10).reduce((a, [, q]) => a + q, 0);
  const askDepth = asks.slice(0, 10).reduce((a, [, q]) => a + q, 0);
  const total = bidDepth + askDepth;
  if (total === 0) return 0;
  return ((bidDepth - askDepth) / total) * 100; // + = bid-heavy (long bias)
}

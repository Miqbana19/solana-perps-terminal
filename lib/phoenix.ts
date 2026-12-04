// Phoenix perps REST client (mainnet, read-only).
// Docs: https://docs.phoenix.trade — REST https://perp-api.phoenix.trade
// No auth needed for public market data. Trading is mainnet-only, so this
// terminal uses Phoenix for LIVE DATA + paper trading (see lib/paper.ts).

const BASE = "https://perp-api.phoenix.trade";

export interface PhoenixMarket {
  symbol: string;
  assetId: number;
  marketStatus: string;
  marketPubkey: string;
  tickSize: number;
  baseLotsDecimals: number;
  takerFee: number;
  makerFee: number;
  leverageTiers?: { maxLeverage: number; maxPositionSize?: number }[];
  metadata?: {
    name?: string;
    description?: string;
    assetClass?: string;
    logoUri?: string;
    displayColor?: string;
  };
}

export interface PhoenixStats {
  symbol: string;
  mark_price: number;
  oracle_price: number;
  prev_day_mark_price: number;
  open_interest: number;
  day_volume_usd: number;
  day_volume_base: number;
  current_funding_rate: number;
  eight_hour_funding_rate: number;
  annualized_funding_rate: number;
  market_cap?: number;
  circulating_supply?: number;
}

export interface PhoenixOrderbook {
  symbol: string;
  bids: [number, number][];
  asks: [number, number][];
}

export interface PhoenixCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { next: { revalidate: 5 } });
  if (!res.ok) throw new Error(`Phoenix ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

export async function fetchMarkets(): Promise<PhoenixMarket[]> {
  const markets = await get<PhoenixMarket[]>("/v1/view/exchange/markets");
  return markets.filter((m) => m.marketStatus === "active");
}

export async function fetchMarkPrice(symbol: string): Promise<number> {
  const d = await get<{ markPrice: { price: number } }>(`/v1/market/${symbol}/mark-price`);
  return d.markPrice.price;
}

export async function fetchStats(symbol: string): Promise<PhoenixStats> {
  return get<PhoenixStats>(`/v1/market/${symbol}/stats/latest`);
}

export async function fetchAllStats(): Promise<PhoenixStats[]> {
  const d = await get<{ markets: PhoenixStats[] }>("/v1/markets/stats/latest");
  return d.markets ?? [];
}

export async function fetchOrderbook(symbol: string): Promise<PhoenixOrderbook> {
  return get<PhoenixOrderbook>(`/v1/view/orderbook/${symbol}`);
}

export async function fetchCandles(
  symbol: string,
  resolution = "60",
  limit = 120,
): Promise<PhoenixCandle[]> {
  const to = Math.floor(Date.now() / 1000);
  const from = to - limit * Number(resolution) * 60;
  const d = await get<{ candles?: PhoenixCandle[] } | PhoenixCandle[]>(
    `/v1/candles/${symbol}?resolution=${resolution}&from=${from}&to=${to}`,
  );
  if (Array.isArray(d)) return d;
  return d.candles ?? [];
}

/** Merge markets + latest stats into one row per market for the table. */
export interface PerpRow {
  symbol: string;
  name: string;
  assetClass: string;
  markPrice: number;
  prevDayPrice: number;
  change24hPct: number;
  openInterest: number;
  volumeUsd24h: number;
  fundingRate8h: number;
  fundingAnnualized: number;
  maxLeverage: number;
  logoUri?: string;
}

export function mergeRows(markets: PhoenixMarket[], stats: PhoenixStats[]): PerpRow[] {
  const bySymbol = new Map(stats.map((s) => [s.symbol, s]));
  const rows: (PerpRow | null)[] = markets.map((m): PerpRow | null => {
    const s = bySymbol.get(m.symbol);
    if (!s || !s.mark_price) return null;
    const change = s.prev_day_mark_price
      ? ((s.mark_price - s.prev_day_mark_price) / s.prev_day_mark_price) * 100
      : 0;
    return {
      symbol: m.symbol,
      name: m.metadata?.name ?? m.symbol,
      assetClass: m.metadata?.assetClass ?? "crypto",
      markPrice: s.mark_price,
      prevDayPrice: s.prev_day_mark_price,
      change24hPct: change,
      openInterest: s.open_interest,
      volumeUsd24h: s.day_volume_usd,
      fundingRate8h: s.eight_hour_funding_rate,
      fundingAnnualized: s.annualized_funding_rate,
      maxLeverage: m.leverageTiers?.[0]?.maxLeverage ?? 20,
      logoUri: m.metadata?.logoUri,
    };
  });
  return rows
    .filter((r): r is PerpRow => r !== null)
    .sort((a, b) => b.volumeUsd24h - a.volumeUsd24h);
}

// CoinGecko Pro API client — SERVER ONLY.
// The API key lives in .env.local as COINGECKO_API_KEY (never committed,
// never NEXT_PUBLIC_). This module must only be imported by server code
// (API routes). It is never imported by a client component, so the key
// never ships to the browser.
// Docs: https://docs.coingecko.com/reference/introduction
// Analyst plan: 500k calls, 500 RPM, free for the Long Tail hackathon
// until Dec 31, 2026.

const BASE = "https://pro-api.coingecko.com/api/v3";
const NETWORK = "solana";

function apiKey(): string {
  const k = process.env.COINGECKO_API_KEY;
  if (!k) throw new Error("COINGECKO_API_KEY is not set (see .env.example)");
  return k;
}

/** Error from the CoinGecko API carrying the HTTP status, so callers can
 * tell "not found" (404) apart from "CoinGecko unreachable" (timeout, 5xx,
 * network). */
export class CgHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "CgHttpError";
    this.status = status;
  }
}

async function cgFetch<T>(path: string, timeoutMs = 8000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { "x-cg-pro-api-key": apiKey() },
      // Cache briefly so a page reload doesn't re-spend quota.
      next: { revalidate: 30 },
      // Bound every call: the VM egress can stall, and one slow call must
      // never hang a whole route (the pools list makes 1 + N calls).
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    // Network failure / timeout / abort — no HTTP status at all.
    throw new CgHttpError(0, `CoinGecko ${path}: ${e instanceof Error ? e.message : "network error"}`);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new CgHttpError(res.status, `CoinGecko ${path}: ${res.status} ${body.slice(0, 200)}`);
  }
  return res.json() as Promise<T>;
}

/** True when the error means "this thing genuinely does not exist". */
function isNotFound(e: unknown): boolean {
  return e instanceof CgHttpError && e.status === 404;
}

// ---------------------------------------------------------------- types

export interface CgPoolAttributes {
  address: string;
  name: string;
  base_token_price_usd: string | null;
  quote_token_price_usd: string | null;
  fdv_usd: string | null;
  market_cap_usd: string | null;
  reserve_in_usd: string | null;
  pool_created_at: string | null;
  price_change_percentage: {
    m5: string | null;
    m15: string | null;
    h1: string | null;
    h6: string | null;
    h24: string | null;
  };
  volume_usd: { m5: string | null; h1: string | null; h6: string | null; h24: string | null };
  transactions: {
    m5: { buys: number; sells: number; buyers: number; sellers: number };
    h1: { buys: number; sells: number; buyers: number; sellers: number };
    h24: { buys: number; sells: number; buyers: number; sellers: number };
  };
}

export interface CgPool {
  id: string;
  type: "pool";
  attributes: CgPoolAttributes;
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

export interface CgTokenInfoAttributes {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  image_url: string | null;
  coingecko_coin_id: string | null;
  websites: string[];
  description: string | null;
  gt_score: number | null;
  gt_verified: boolean;
  holders: {
    count: number | null;
    distribution_percentage: number | null;
    last_updated: string | null;
  };
  /** "yes" | "no" — whether the mint authority is still active. */
  mint_authority: string | null;
  /** "yes" | "no" — whether the freeze authority is still active. */
  freeze_authority: string | null;
  /** "yes" | "no" | "unknown" */
  is_honeypot: string | null;
  developer_address: string | null;
  developer_holding_percentage: string | null;
  launchpad_details: {
    graduation_percentage: number | null;
    completed: boolean | null;
    completed_at: string | null;
    migrated_destination_pool_address: string | null;
  } | null;
}

export interface CgTokenInfo {
  id: string;
  type: "token";
  attributes: CgTokenInfoAttributes;
}

export interface CgTopHolder {
  address: string;
  balance: string | null;
  /** Share of supply. CoinGecko returns this as a STRING (e.g. "96.9051"). */
  percentage: number | string | null;
}

export interface CgTrade {
  id: string;
  attributes: {
    block_timestamp: string;
    tx_hash: string;
    kind: "buy" | "sell";
    from_token_amount: string;
    to_token_amount: string;
    price_from_in_usd: string;
    volume_in_usd: string;
  };
}

export interface CgOhlcvPoint {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

// ---------------------------------------------------------------- calls

/** Newest pools on Solana (GeckoTerminal onchain data). */
export async function getNewPools(limit = 20): Promise<CgPool[]> {
  const d = await cgFetch<{ data: CgPool[] }>(
    `/onchain/networks/${NETWORK}/new_pools?limit=${limit}`,
  );
  return d.data ?? [];
}

/** Single pool by address. */
export async function getPool(poolAddress: string): Promise<CgPool | null> {
  try {
    const d = await cgFetch<{ data: CgPool }>(
      `/onchain/networks/${NETWORK}/pools/${poolAddress}`,
    );
    return d.data ?? null;
  } catch {
    return null;
  }
}

/** All pools for one token (best pool = highest 24h volume).
 * Returns [] when the token genuinely has no pools (404). Re-throws on
 * network/timeout/5xx so the caller can report "CoinGecko unreachable"
 * instead of pretending the token doesn't exist. */
export async function getTokenPools(tokenAddress: string): Promise<CgPool[]> {
  try {
    const d = await cgFetch<{ data: CgPool[] }>(
      `/onchain/networks/${NETWORK}/tokens/${tokenAddress}/pools`,
      5000,
    );
    return d.data ?? [];
  } catch (e) {
    if (isNotFound(e)) return [];
    throw e;
  }
}

/** Token metadata + security flags (mint/freeze authority, honeypot, holders).
 * Returns null when the token genuinely isn't on CoinGecko (404).
 * Re-throws on network/timeout/5xx so the caller can report
 * "CoinGecko unreachable" instead of pretending the token doesn't exist. */
export async function getTokenInfo(tokenAddress: string): Promise<CgTokenInfo | null> {
  try {
    const d = await cgFetch<{ data: CgTokenInfo }>(
      `/onchain/networks/${NETWORK}/tokens/${tokenAddress}/info`,
      5000,
    );
    return d.data ?? null;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/** Top holders for a token (share of supply each).
 * Returns [] on 404; re-throws on network/timeout/5xx. */
export async function getTopHolders(tokenAddress: string): Promise<CgTopHolder[]> {
  try {
    const d = await cgFetch<{
      data: { attributes: { holders: CgTopHolder[] } };
    }>(`/onchain/networks/${NETWORK}/tokens/${tokenAddress}/top_holders`);
    return d.data?.attributes?.holders ?? [];
  } catch (e) {
    if (isNotFound(e)) return [];
    throw e;
  }
}

/** Recent trades for a pool (newest first). */
export async function getPoolTrades(poolAddress: string, limit = 20): Promise<CgTrade[]> {
  try {
    const d = await cgFetch<{ data: CgTrade[] }>(
      `/onchain/networks/${NETWORK}/pools/${poolAddress}/trades?limit=${limit}`,
    );
    return d.data ?? [];
  } catch {
    return [];
  }
}

/** Daily OHLCV candles for a pool (newest first in the list we return). */
export async function getPoolOhlcv(
  poolAddress: string,
  timeframe: "day" | "hour" = "day",
  limit = 30,
): Promise<CgOhlcvPoint[]> {
  try {
    const d = await cgFetch<{
      data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } };
    }>(`/onchain/networks/${NETWORK}/pools/${poolAddress}/ohlcv/${timeframe}?limit=${limit}`);
    const list = d.data?.attributes?.ohlcv_list ?? [];
    return list.map(([time, open, high, low, close, volume]) => ({
      time,
      open,
      high,
      low,
      close,
      volume,
    }));
  } catch {
    return [];
  }
}

/** Search pools by query; filtered to Solana pools only. */
export async function searchPools(query: string, limit = 10): Promise<CgPool[]> {
  const d = await cgFetch<{ data: CgPool[] }>(
    `/onchain/search/pools?query=${encodeURIComponent(query)}`,
  );
  const all = d.data ?? [];
  const sol = all.filter((p) => p.id.startsWith("solana_"));
  return sol.slice(0, limit);
}

/** Spot price for one CoinGecko coin id (e.g. "solana"). */
export async function getSpotPrice(
  coinId: string,
): Promise<{ usd: number; usd24hChange: number | null }> {
  const d = await cgFetch<Record<string, { usd: number; usd_24h_change?: number }>>(
    `/simple/price?ids=${encodeURIComponent(coinId)}&vs_currencies=usd&include_24hr_change=true`,
  );
  const row = d[coinId];
  if (!row) throw new Error(`No spot price for ${coinId}`);
  return { usd: row.usd, usd24hChange: row.usd_24h_change ?? null };
}

/** Extract the base token address from a pool's relationships (solana_<addr>). */
export function baseTokenAddress(pool: CgPool): string | null {
  const id = pool.relationships?.base_token?.data?.id;
  if (!id) return null;
  return id.startsWith("solana_") ? id.slice("solana_".length) : id;
}

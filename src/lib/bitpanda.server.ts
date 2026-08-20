import { readProviderSecret } from "./vault.server";

/**
 * Accès Bitpanda Fusion — exclusivement serveur.
 * La clé API ne quitte jamais cette couche.
 */

export const PROVIDER_NAME = "bitpanda_fusion";
export const QUOTE_CURRENCY = "USD";

export interface BitpandaCallResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
}

async function call<T>(baseUrl: string, path: string, apiKey: string, timeoutMs = 10000): Promise<BitpandaCallResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}${path}`, {
      method: "GET",
      headers: { "x-api-key": apiKey, Accept: "application/json" },
      signal: controller.signal,
    });
    const status = response.status;
    if (!response.ok) {
      return { ok: false, status, data: null, error: `HTTP ${status} sur ${path}` };
    }
    const data = (await response.json()) as T;
    return { ok: true, status, data, error: null };
  } catch (error) {
    const message = error instanceof Error && error.name === "AbortError" ? `Délai dépassé sur ${path}` : `Appel impossible sur ${path}`;
    return { ok: false, status: 0, data: null, error: message };
  } finally {
    clearTimeout(timer);
  }
}

export async function getApiKeyOrThrow(): Promise<string> {
  const key = await readProviderSecret(PROVIDER_NAME);
  if (!key) throw new Error("Aucune clé API Bitpanda Fusion enregistrée.");
  return key;
}

export interface ProbeSummary {
  accountReachable: boolean;
  balancesReachable: boolean;
  pairsReachable: boolean;
  errors: string[];
  account: unknown;
  balances: unknown;
  pairs: unknown;
}

export async function probeBitpanda(baseUrl: string, apiKey: string): Promise<ProbeSummary> {
  const [account, balances, pairs] = await Promise.all([
    call<unknown>(baseUrl, "/v1/account", apiKey),
    call<unknown>(baseUrl, "/v1/account/balances", apiKey),
    call<unknown>(baseUrl, "/v1/pairs", apiKey),
  ]);
  return {
    accountReachable: account.ok,
    balancesReachable: balances.ok,
    pairsReachable: pairs.ok,
    errors: [account.error, balances.error, pairs.error].filter((e): e is string => Boolean(e)),
    account: account.data,
    balances: balances.data,
    pairs: pairs.data,
  };
}

/** Normalise tout symbole provider vers BASE-USDC. */
export function toProviderSymbol(input: string): string {
  const raw = String(input).trim().toUpperCase().replace(/\s+/g, "");
  const base = raw.split(/[/\-_:]/).filter(Boolean)[0] ?? raw;
  const cleaned = base.replace(/(USDT|USDC|BUSD|EUR|USD)$/, "") || base;
  return `${cleaned}-${QUOTE_CURRENCY}`;
}

/**
 * Découpe un symbole provider en base/quote SANS réécrire la devise.
 * Indispensable : `ETH-USDC` ne doit jamais être confondu avec `ETH-USDC`.
 */
export function parseProviderPair(input: string): { pair: string; base: string; quote: string } {
  const raw = String(input).trim().toUpperCase().replace(/\s+/g, "").replace(/[/_:]/g, "-");
  const parts = raw.split("-").filter(Boolean);
  if (parts.length >= 2) {
    const quote = parts[parts.length - 1]!;
    const base = parts.slice(0, -1).join("-");
    return { pair: `${base}-${quote}`, base, quote };
  }
  return { pair: raw, base: raw, quote: "" };
}

function num(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export interface CanonicalPair {
  providerSymbol: string;
  base: string;
  quote: string;
  active: boolean;
  minNotionalUsd: number;
  tickSize: number;
  lastPrice: number;
}

export interface CanonicalState {
  providerName: string;
  quoteCurrency: string;
  grossBalanceUsd: number;
  lockedBalanceUsd: number;
  freeTradableBalanceUsd: number;
  openExposureUsd: number;
  selectedCapitalUsd: number;
  usableCapitalUsd: number;
  pairs: CanonicalPair[];
  syncStatus: "synced" | "error";
  lastSyncAt: string;
}

interface NormalizeOptions {
  capitalPercent: number;
  minCapitalUsd: number;
}

/** Construit l'état canonique : la seule vérité financière de l'application. */
export function buildCanonicalState(probe: ProbeSummary, options: NormalizeOptions): CanonicalState {
  const balancesPayload = probe.balances as
    | { balances?: unknown[]; data?: unknown[]; result?: unknown[] }
    | unknown[]
    | null;
  const balancesRaw = Array.isArray(balancesPayload)
    ? balancesPayload
    : (balancesPayload?.balances ?? balancesPayload?.data ?? balancesPayload?.result ?? []);

  // USD reste la référence : les stablecoins 1:1 comptent, les autres actifs
  // ne sont pris en compte que si le provider fournit une valorisation USD.
  const QUOTE_LIKE = ["USD", "USDT", "USDC", "BUSD"];
  let gross = 0;
  let locked = 0;
  for (const entry of balancesRaw as Record<string, unknown>[]) {
    const symbol = String(entry["symbol"] ?? entry["currency"] ?? entry["asset"] ?? entry["currency_code"] ?? "").toUpperCase();
    const available = num(entry["available"] ?? entry["free"] ?? entry["balance"] ?? entry["amount"]);
    const reserved = num(entry["locked"] ?? entry["reserved"] ?? entry["in_orders"] ?? entry["hold"]);
    if (QUOTE_LIKE.includes(symbol)) {
      gross += available + reserved;
      locked += reserved;
      continue;
    }
    const valuation = num(entry["value_usd"] ?? entry["valuation_usd"] ?? entry["usd_value"] ?? entry["fiat_value"]);
    if (valuation > 0) {
      gross += valuation;
      const total = available + reserved;
      locked += total > 0 ? (reserved / total) * valuation : 0;
    }
  }

  const pairsRaw = Array.isArray(probe.pairs)
    ? probe.pairs
    : ((probe.pairs as { pairs?: unknown[] } | null)?.pairs ?? []);

  const pairs: CanonicalPair[] = (pairsRaw as Record<string, unknown>[])
    .map((p) => {
      const symbol = String(p["pair"] ?? p["symbol"] ?? p["instrument_code"] ?? p["code"] ?? "");
      if (!symbol) return null;
      const parsed = parseProviderPair(symbol);
      if (parsed.quote !== QUOTE_CURRENCY) return null;
      const providerSymbol = parsed.pair;
      return {
        providerSymbol,
        base: providerSymbol.split("-")[0] ?? "",
        quote: QUOTE_CURRENCY,
        active: p["state"] ? String(p["state"]).toUpperCase() === "ACTIVE" : true,
        minNotionalUsd: num(p["minOrderAmount"] ?? p["min_size"] ?? p["min_notional"] ?? 10),
        tickSize: num(p["tickSize"] ?? p["tick_size"] ?? p["price_increment"] ?? 0.01),
        lastPrice: num(p["last_price"] ?? p["price"]),
      } satisfies CanonicalPair;
    })
    .filter((p): p is CanonicalPair => p !== null);

  const free = Math.max(gross - locked, 0);
  const selected = Math.max((free * options.capitalPercent) / 100, 0);
  const usable = selected < options.minCapitalUsd ? 0 : selected;

  return {
    providerName: PROVIDER_NAME,
    quoteCurrency: QUOTE_CURRENCY,
    grossBalanceUsd: Number(gross.toFixed(2)),
    lockedBalanceUsd: Number(locked.toFixed(2)),
    freeTradableBalanceUsd: Number(free.toFixed(2)),
    openExposureUsd: Number(locked.toFixed(2)),
    selectedCapitalUsd: Number(selected.toFixed(2)),
    usableCapitalUsd: Number(usable.toFixed(2)),
    pairs,
    syncStatus: "synced",
    lastSyncAt: new Date().toISOString(),
  };
}
/* ------------------------------------------------------------ market data */

import type { Candle, OrderbookSnapshot, PairConstraints, TickerSnapshot, Timeframe } from "./domain/indicators";
export interface ProviderContext {
  baseUrl: string;
  apiKey: string;
}

/** Appel GET brut avec repli sur plusieurs chemins connus de Fusion. */
async function callFirst<T>(ctx: ProviderContext, paths: string[]): Promise<BitpandaCallResult<T>> {
  let last: BitpandaCallResult<T> = { ok: false, status: 0, data: null, error: "Aucun chemin testé" };
  for (const path of paths) {
    last = await call<T>(ctx.baseUrl, path, ctx.apiKey);
    if (last.ok) return last;
  }
  return last;
}

function pickArray(payload: unknown, keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload as Record<string, unknown>[];
  const obj = (payload ?? {}) as Record<string, unknown>;
  for (const key of keys) {
    const value = obj[key];
    if (Array.isArray(value)) return value as Record<string, unknown>[];
  }
  return [];
}

function toNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toMillis(value: unknown): number {
  if (typeof value === "number") return value > 1e12 ? value : value * 1000;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** GET /v1/pairs → contraintes normalisées, USD uniquement. */
export async function fetchPairs(ctx: ProviderContext): Promise<{ pairs: PairConstraints[]; error: string | null }> {
  const res = await callFirst<unknown>(ctx, ["/v1/pairs"]);
  if (!res.ok) return { pairs: [], error: res.error };
  const rows = pickArray(res.data, ["pairs", "data", "instruments", "markets"]);
  const pairs = rows
    .map((row) => {
      const symbol = String(row["pair"] ?? row["symbol"] ?? row["instrument_code"] ?? row["code"] ?? "");
      if (!symbol) return null;
      const parsed = parseProviderPair(symbol);
      const quote = String(row["quoteAsset"] ?? row["quote_asset"] ?? row["quote"] ?? parsed.quote).toUpperCase();
      return {
        pair: parsed.pair,
        baseAsset: String(row["baseAsset"] ?? row["base_asset"] ?? row["base"] ?? parsed.base).toUpperCase(),
        quoteAsset: quote,
        active: row["state"] ? String(row["state"]).toUpperCase() === "ACTIVE" : row["active"] !== false,
        tickSize: toNumber(row["tickSize"] ?? row["tick_size"] ?? row["price_increment"], 0.01),
        sizeIncrement: toNumber(row["sizeIncrement"] ?? row["size_increment"] ?? row["base_increment"], 0.0001),
        amountIncrement: toNumber(row["amountIncrement"] ?? row["amount_increment"] ?? row["quote_increment"], 0.0001),
        minOrderAmount: toNumber(row["minOrderAmount"] ?? row["min_order_amount"] ?? row["min_size"], 10),
        maxOrderAmount: toNumber(row["maxOrderAmount"] ?? row["max_order_amount"] ?? row["max_size"], 1_000_000),
      } satisfies PairConstraints;
    })
    .filter((p): p is PairConstraints => p !== null && p.quoteAsset === QUOTE_CURRENCY);
  return { pairs, error: null };
}

/** GET tickers → dernier prix + statistiques 24h. */
export async function fetchTickers(ctx: ProviderContext, pairs?: readonly string[]): Promise<{ tickers: TickerSnapshot[]; error: string | null }> {
  const filter = pairs && pairs.length > 0 ? `?pair=${encodeURIComponent(pairs.join(","))}` : "";
  const res = await callFirst<unknown>(ctx, [`/v1/tickers${filter}`, "/v1/tickers"]);
  if (!res.ok) return { tickers: [], error: res.error };
  const rows = pickArray(res.data, ["tickers", "data", "results"]);
  const fetchedAt = new Date().toISOString();
  const tickers = rows
    .map((row) => {
      const symbol = String(row["pair"] ?? row["symbol"] ?? row["instrument_code"] ?? "");
      if (!symbol) return null;
      const parsed = parseProviderPair(symbol);
      if (parsed.quote !== QUOTE_CURRENCY) return null;
      const price = toNumber(row["price"] ?? row["last_price"] ?? row["last"] ?? row["close"]);
      const high = toNumber(row["high_24h"] ?? row["high"]);
      const low = toNumber(row["low_24h"] ?? row["low"]);
      return {
        pair: parsed.pair,
        lastPrice: price,
        priceChange24h: toNumber(
          row["price_change_24h"] ?? row["change_24h"] ?? row["price_change_percentage"],
          low > 0 && price > 0 ? Number((((price - (high + low) / 2) / ((high + low) / 2)) * 100).toFixed(3)) : 0,
        ),
        volume24h: toNumber(row["volume_24h"] ?? row["volume"] ?? row["base_volume"]),
        high24h: high,
        low24h: low,
        fetchedAt,
      } satisfies TickerSnapshot;
    })
    .filter((t): t is TickerSnapshot => t !== null && t.lastPrice > 0);
  return { tickers, error: null };
}

/** GET /v1/orderbook/{pair} → meilleures limites, spread, profondeur, déséquilibre. */
export async function fetchOrderbook(ctx: ProviderContext, pair: string, topN = 10): Promise<{ orderbook: OrderbookSnapshot | null; error: string | null }> {
  const encoded = encodeURIComponent(pair);
  const res = await callFirst<unknown>(ctx, [
    `/v1/orderbook/${encoded}?depth=${topN}`,
    `/v1/orderbook/${encoded}`,
  ]);
  if (!res.ok) return { orderbook: null, error: res.error };
  const payload = (res.data ?? {}) as Record<string, unknown>;
  const book = (payload["orderbook"] ?? payload["data"] ?? payload) as Record<string, unknown>;

  const parseSide = (side: unknown): { price: number; size: number }[] =>
    (Array.isArray(side) ? side : []).slice(0, topN).map((level) => {
      if (Array.isArray(level)) return { price: toNumber(level[0]), size: toNumber(level[1]) };
      const obj = level as Record<string, unknown>;
      return { price: toNumber(obj["price"]), size: toNumber(obj["amount"] ?? obj["size"] ?? obj["quantity"]) };
    });

  // Fusion peut renvoyer un carnet agrégé légèrement croisé : on retrie et on borne le spread.
  const bids = parseSide(book["bids"] ?? book["buy"]).sort((a, b) => b.price - a.price);
  const asks = parseSide(book["asks"] ?? book["sell"]).sort((a, b) => a.price - b.price);
  const bestBid = bids[0]?.price ?? 0;
  const bestAsk = asks[0]?.price ?? 0;
  if (bestBid <= 0 || bestAsk <= 0) return { orderbook: null, error: "Carnet d'ordres illisible" };

  const bidDepth = bids.reduce((a, l) => a + l.size, 0);
  const askDepth = asks.reduce((a, l) => a + l.size, 0);
  const mid = (bestBid + bestAsk) / 2;
  const spreadAbsolute = Math.max(bestAsk - bestBid, 0);

  return {
    orderbook: {
      pair,
      bestBid,
      bestAsk,
      spreadAbsolute: Number(spreadAbsolute.toFixed(8)),
      spreadPercent: mid > 0 ? Number(((spreadAbsolute / mid) * 100).toFixed(5)) : 0,
      bidDepthTopN: Number(bidDepth.toFixed(6)),
      askDepthTopN: Number(askDepth.toFixed(6)),
      imbalanceRatio: askDepth > 0 ? Number((bidDepth / askDepth).toFixed(4)) : 0,
      fetchedAt: new Date().toISOString(),
    },
    error: null,
  };
}

/** GET candles → OHLCV normalisé. */
export async function fetchCandles(
  ctx: ProviderContext,
  pair: string,
  timeframe: Timeframe,
  limit: number,
): Promise<{ candles: Candle[]; error: string | null }> {
  // Fusion : GET /v1/candles/{pair}?interval=<1m|5m|15m|1h>&limit=<1..1440>
  const bars = Math.max(1, Math.min(1440, Math.round(limit)));
  const encoded = encodeURIComponent(pair);
  const res = await callFirst<unknown>(ctx, [
    `/v1/candles/${encoded}?interval=${timeframe}&limit=${bars}`,
    `/v1/candles/${encoded}?interval=${timeframe}&to=${Math.floor(Date.now() / 1000)}&limit=${bars}`,
  ]);
  if (!res.ok) return { candles: [], error: res.error };
  const rows = pickArray(res.data, ["candles", "data", "results", "candlesticks"]);
  const candles = rows
    .map((row) => {
      if (Array.isArray(row)) {
        const arr = row as unknown[];
        return { t: toMillis(arr[0]), o: toNumber(arr[1]), h: toNumber(arr[2]), l: toNumber(arr[3]), c: toNumber(arr[4]), v: toNumber(arr[5]) };
      }
      return {
        t: toMillis(row["timestamp"] ?? row["time"] ?? row["open_time"] ?? row["t"]),
        o: toNumber(row["open"] ?? row["o"]),
        h: toNumber(row["high"] ?? row["h"]),
        l: toNumber(row["low"] ?? row["l"]),
        c: toNumber(row["close"] ?? row["c"]),
        v: toNumber(row["volume"] ?? row["v"]),
      };
    })
    .filter((c) => c.t > 0 && c.c > 0)
    .sort((a, b) => a.t - b.t)
    .slice(-bars);
  return { candles, error: null };
}

/** GET /v1/account → informations utiles au modèle de frais. */
export async function fetchAccountFeeModel(ctx: ProviderContext): Promise<{ feeRate: number | null; tier: string | null; error: string | null }> {
  const res = await callFirst<unknown>(ctx, ["/v1/account"]);
  if (!res.ok) return { feeRate: null, tier: null, error: res.error };
  const payload = (res.data ?? {}) as Record<string, unknown>;
  const tierObj = (payload["currentTier"] ?? payload["current_tier"] ?? {}) as Record<string, unknown>;
  const fees = (payload["fees"] ?? payload["fee"] ?? payload["trading_fees"] ?? payload) as Record<string, unknown>;
  const raw = tierObj["fee"] ?? fees["taker_fee"] ?? fees["taker"] ?? fees["maker_taker_fee"] ?? fees["fee_rate"];
  const parsed = toNumber(raw, NaN);
  const feeRate = Number.isFinite(parsed) ? (parsed > 1 ? parsed / 100 : parsed) : null;
  return { feeRate, tier: tierObj["name"] ? String(tierObj["name"]) : fees["tier"] ? String(fees["tier"]) : null, error: null };
}

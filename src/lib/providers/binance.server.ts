/**
 * Implémentation Binance de TradingProvider — strictement serveur.
 * Les clés ne quittent jamais cette couche (coffre chiffré AES-GCM).
 */

import type { Candle, OrderbookSnapshot, PairConstraints, TickerSnapshot, Timeframe } from "../domain/indicators";
import { normalizeBinanceOrder, ORDER_REJECT_LABELS } from "../domain/binance-rules";
import { readProviderSecret } from "../vault.server";
import {
  CASH_ASSETS,
  DEFAULT_SETTLEMENT_QUOTE,
  fromBinanceSymbol,
  precisionOf,
  resolveSettlementQuote,
  toBinanceSymbol,
  QUOTE_CURRENCY,
  type SettlementQuote,
  type ExchangeRule,
  type PlaceOrderInput,
  type PlaceOrderResult,
  type ProviderBalance,
  type ProviderConnectionState,
  type ProviderOrder,
  type ProviderPosition,
  type TradingProvider,
} from "./types";

export const BINANCE_CODE = "binance" as const;
export const BINANCE_DEFAULT_BASE_URL = "https://api.binance.com";

/**
 * Binance refuse (HTTP 403/451) les appels venant de certaines régions
 * d'hébergement. On tente donc plusieurs hôtes miroirs officiels.
 */
const PUBLIC_HOST_FALLBACKS = [
  "https://data-api.binance.vision",
  "https://api-gcp.binance.com",
  "https://api1.binance.com",
  "https://api2.binance.com",
  "https://api3.binance.com",
  "https://api4.binance.com",
];

const SIGNED_HOST_FALLBACKS = [
  "https://api-gcp.binance.com",
  "https://api1.binance.com",
  "https://api2.binance.com",
  "https://api3.binance.com",
  "https://api4.binance.com",
];

function isGeoBlocked(status: number): boolean {
  return status === 403 || status === 451;
}

function humanHttpError(status: number, path: string, body: string): string {
  if (isGeoBlocked(status)) {
    return `Binance refuse la connexion depuis la région du serveur (HTTP ${status}). Aucun hôte miroir accessible.`;
  }
  if (status === 401) return "Clés API Binance invalides (HTTP 401).";
  return `Binance HTTP ${status} sur ${path} — ${body.slice(0, 160)}`;
}

export interface BinanceCredentials {
  apiKey: string;
  apiSecret: string;
}

/** Le coffre stocke un JSON {apiKey, apiSecret} sous le nom de provider `binance`. */
export async function readBinanceCredentials(): Promise<BinanceCredentials | null> {
  const raw = await readProviderSecret(BINANCE_CODE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<BinanceCredentials>;
    if (!parsed.apiKey || !parsed.apiSecret) return null;
    return { apiKey: parsed.apiKey, apiSecret: parsed.apiSecret };
  } catch {
    return null;
  }
}

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

async function sign(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export class BinanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BinanceError";
  }
}

export class BinanceProvider implements TradingProvider {
  readonly code = BINANCE_CODE;
  readonly label = "Binance";
  readonly capabilities = { trade: true, candles: true };

  private readonly baseUrl: string;
  private credentials: BinanceCredentials | null;
  private rulesCache: { rules: ExchangeRule[]; at: number } | null = null;
  /** Devise de règlement déduite du wallet Spot (USDC par défaut). */
  private quote: SettlementQuote = DEFAULT_SETTLEMENT_QUOTE;
  private quoteResolvedAt = 0;

  constructor(options: { baseUrl?: string; credentials?: BinanceCredentials | null } = {}) {
    this.baseUrl = (options.baseUrl ?? BINANCE_DEFAULT_BASE_URL).replace(/\/$/, "");
    this.credentials = options.credentials ?? null;
  }

  static async create(baseUrl?: string): Promise<BinanceProvider> {
    return new BinanceProvider({ ...(baseUrl ? { baseUrl } : {}), credentials: await readBinanceCredentials() });
  }

  /* ----------------------------------------------------------- transport */

  private hosts(kind: "public" | "signed"): string[] {
    const fallbacks = kind === "public" ? PUBLIC_HOST_FALLBACKS : SIGNED_HOST_FALLBACKS;
    return [this.baseUrl, ...fallbacks.filter((h) => h !== this.baseUrl)];
  }

  private async publicGet<T>(path: string, params: Record<string, string | number> = {}, timeoutMs = 10_000): Promise<T> {
    const query = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const suffix = `${path}${query ? `?${query}` : ""}`;
    let last: BinanceError = new BinanceError(`Appel Binance impossible sur ${path}`);
    for (const host of this.hosts("public")) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(`${host}${suffix}`, { headers: { Accept: "application/json" }, signal: controller.signal });
        const body = await response.text();
        if (response.ok) return JSON.parse(body) as T;
        last = new BinanceError(humanHttpError(response.status, path, body));
        if (!isGeoBlocked(response.status) && response.status < 500) throw last;
      } catch (error) {
        if (error instanceof BinanceError) {
          if (!/HTTP (403|451|5\d\d)/.test(error.message)) throw error;
          last = error;
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw last;
  }

  private requireCredentials(): BinanceCredentials {
    if (!this.credentials) throw new BinanceError("Aucune clé API Binance enregistrée.");
    return this.credentials;
  }

  private async signedRequest<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    params: Record<string, string | number> = {},
    timeoutMs = 10_000,
  ): Promise<T> {
    const creds = this.requireCredentials();
    const search = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    search.set("timestamp", String(Date.now()));
    search.set("recvWindow", "10000");
    const query = search.toString();
    const signature = await sign(creds.apiSecret, query);
    const suffix = `${path}?${query}&signature=${signature}`;
    let last: BinanceError = new BinanceError(`Appel Binance signé impossible sur ${path}`);
    for (const host of this.hosts("signed")) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(`${host}${suffix}`, {
          method,
          headers: { "X-MBX-APIKEY": creds.apiKey, Accept: "application/json" },
          signal: controller.signal,
        });
        const body = await response.text();
        if (response.ok) return JSON.parse(body) as T;
        last = new BinanceError(humanHttpError(response.status, path, body));
        if (!isGeoBlocked(response.status) && response.status < 500) throw last;
      } catch (error) {
        if (error instanceof BinanceError) {
          if (!/HTTP (403|451|5\d\d)/.test(error.message) && !error.message.startsWith("Binance refuse")) throw error;
          last = error;
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw last;
  }

  /* -------------------------------------------------- TradingProvider API */

  async connect(): Promise<ProviderConnectionState> {
    const started = Date.now();
    try {
      await this.publicGet<unknown>("/api/v3/ping");
      if (!this.credentials) {
        return { connected: false, mode: "read", latencyMs: Date.now() - started, error: "Clés API Binance absentes." };
      }
      const account = await this.signedRequest<Record<string, unknown>>("GET", "/api/v3/account");
      const canTrade = account["canTrade"] === true;
      return { connected: true, mode: canTrade ? "read_trade" : "read", latencyMs: Date.now() - started, error: null };
    } catch (error) {
      return {
        connected: false,
        mode: "read",
        latencyMs: Date.now() - started,
        error: error instanceof Error ? error.message : "Connexion Binance impossible.",
      };
    }
  }

  async disconnect(): Promise<void> {
    this.credentials = null;
    this.rulesCache = null;
  }

  /** Lecture brute des soldes Spot (sans valorisation). */
  private async rawBalances(): Promise<{ asset: string; free: number; locked: number; total: number }[]> {
    const account = await this.signedRequest<{ balances?: Record<string, unknown>[] }>("GET", "/api/v3/account");
    return (account.balances ?? [])
      .map((row) => {
        const asset = String(row["asset"] ?? "").toUpperCase();
        const free = num(row["free"]);
        const locked = num(row["locked"]);
        return { asset, free, locked, total: free + locked };
      })
      .filter((b) => b.total > 0);
  }

  /** Devise de règlement canonique : dictée par la liquidité réellement disponible. */
  async settlementQuote(): Promise<SettlementQuote> {
    if (Date.now() - this.quoteResolvedAt < 60_000) return this.quote;
    try {
      this.quote = resolveSettlementQuote(await this.rawBalances());
    } catch {
      this.quote = DEFAULT_SETTLEMENT_QUOTE;
    }
    this.quoteResolvedAt = Date.now();
    return this.quote;
  }

  /** Valorisation via les tickers spot cotés dans la devise de règlement (USDC ≈ USD). */
  private async priceMap(): Promise<Map<string, number>> {
    const quote = await this.settlementQuote();
    const rows = await this.publicGet<Record<string, unknown>[]>("/api/v3/ticker/price");
    const map = new Map<string, number>();
    for (const row of rows) {
      const pair = fromBinanceSymbol(String(row["symbol"] ?? ""), quote);
      if (pair) map.set(pair, num(row["price"]));
    }
    return map;
  }

  async syncBalances(): Promise<ProviderBalance[]> {
    const raw = await this.rawBalances();
    const prices = await this.priceMap();
    return raw.map(({ asset, free, locked, total }) => {
      const isCash = CASH_ASSETS.includes(asset);
      const price = isCash ? 1 : (prices.get(`${asset}-${QUOTE_CURRENCY}`) ?? 0);
      return { asset, free, locked, total, valuationUsd: Number((total * price).toFixed(2)) } satisfies ProviderBalance;
    });
  }

  async syncOrders(): Promise<ProviderOrder[]> {
    const quote = await this.settlementQuote();
    const rows = await this.signedRequest<Record<string, unknown>[]>("GET", "/api/v3/openOrders");
    return rows
      .map((row) => {
        const pair = fromBinanceSymbol(String(row["symbol"] ?? ""), quote);
        if (!pair) return null;
        const price = num(row["price"]);
        const quantity = num(row["origQty"]);
        return {
          id: String(row["orderId"] ?? ""),
          clientOrderId: row["clientOrderId"] ? String(row["clientOrderId"]) : null,
          pair,
          side: String(row["side"] ?? "BUY").toUpperCase() === "SELL" ? "sell" : "buy",
          type: String(row["type"] ?? "LIMIT").toUpperCase() === "MARKET" ? "market" : "limit",
          status: String(row["status"] ?? "NEW"),
          price,
          quantity,
          filledQuantity: num(row["executedQty"]),
          notionalUsd: Number((price * quantity).toFixed(2)),
          createdAt: new Date(num(row["time"], Date.now())).toISOString(),
        } satisfies ProviderOrder;
      })
      .filter((o): o is ProviderOrder => o !== null);
  }

  /** Spot Binance : les positions sont les avoirs non cotés, valorisés au prix marché. */
  async syncPositions(): Promise<ProviderPosition[]> {
    const [balances, prices] = await Promise.all([this.syncBalances(), this.priceMap()]);
    return balances
      .filter((b) => !CASH_ASSETS.includes(b.asset) && b.valuationUsd >= 1)
      .map((b) => {
        const pair = `${b.asset}-${QUOTE_CURRENCY}`;
        const markPrice = prices.get(pair) ?? 0;
        return {
          pair,
          direction: "long" as const,
          quantity: b.total,
          entryPrice: markPrice,
          markPrice,
          notionalUsd: b.valuationUsd,
          unrealizedPnlUsd: 0,
        } satisfies ProviderPosition;
      });
  }

  async getExchangeRules(): Promise<ExchangeRule[]> {
    if (this.rulesCache && Date.now() - this.rulesCache.at < 10 * 60_000) return this.rulesCache.rules;
    const quote = await this.settlementQuote();
    const info = await this.publicGet<{ symbols?: Record<string, unknown>[] }>("/api/v3/exchangeInfo");
    const rules: ExchangeRule[] = [];
    for (const symbol of info.symbols ?? []) {
      if (String(symbol["quoteAsset"] ?? "").toUpperCase() !== quote) continue;
      const pair = fromBinanceSymbol(String(symbol["symbol"] ?? ""), quote);
      if (!pair) continue;
      const filters = (symbol["filters"] as Record<string, unknown>[] | undefined) ?? [];
      const find = (type: string) => filters.find((f) => String(f["filterType"]) === type) ?? {};
      const priceFilter = find("PRICE_FILTER");
      const lotFilter = find("LOT_SIZE");
      const notionalFilter = { ...find("MIN_NOTIONAL"), ...find("NOTIONAL") } as Record<string, unknown>;
      const tickSize = num(priceFilter["tickSize"], 0.01);
      const lotSize = num(lotFilter["stepSize"], 0.0001);
      rules.push({
        pair,
        base: String(symbol["baseAsset"] ?? pair.split("-")[0]).toUpperCase(),
        // Devise de cotation RÉELLE du symbole (USDC en règlement Spot Binance).
        quote,
        active: String(symbol["status"] ?? "TRADING").toUpperCase() === "TRADING",
        tickSize,
        lotSize,
        minQty: num(lotFilter["minQty"], 0),
        maxQty: num(lotFilter["maxQty"], 0),
        minNotional: num(notionalFilter["minNotional"], 10),
        pricePrecision: precisionOf(tickSize),
        quantityPrecision: precisionOf(lotSize),
      });
    }
    this.rulesCache = { rules, at: Date.now() };
    return rules;
  }

  async placeOrder(input: PlaceOrderInput): Promise<PlaceOrderResult> {
    try {
      const rules = await this.getExchangeRules();
      const quote = await this.settlementQuote();
      const rule = rules.find((r) => r.pair === input.pair) ?? null;
      const balances = await this.rawBalances();
      const freeQuote = balances.find((b) => b.asset === quote)?.free ?? 0;
      const baseAsset = (rule?.base ?? input.pair.split("-")[0] ?? "").toUpperCase();
      const freeBase = balances.find((b) => b.asset === baseAsset)?.free ?? 0;
      const price = input.price && input.price > 0 ? input.price : 0;

      // Conformité stricte : PRICE_FILTER, LOT_SIZE, MIN_NOTIONAL, précisions.
      const normalized = normalizeBinanceOrder({
        pair: input.pair,
        side: input.side,
        type: input.type,
        rule,
        price,
        quoteAmount: input.quoteAmount ?? input.quantity * price,
        freeQuote,
        freeBase,
        settlementQuote: quote,
        allowQuoteOrderQty: input.allowQuoteOrderQty ?? input.type === "market",
      });
      if (!normalized.ok) {
        return {
          ok: false,
          orderId: null,
          status: "rejected",
          error: `${normalized.message} (${ORDER_REJECT_LABELS[normalized.code]})`,
          rejectionCode: normalized.code,
          adjustments: normalized.adjustments,
          normalized: null,
        };
      }

      const params: Record<string, string | number> = {
        symbol: toBinanceSymbol(input.pair, quote),
        side: input.side.toUpperCase(),
        type: input.type.toUpperCase(),
      };
      if (normalized.quoteOrderQty !== null) {
        params["quoteOrderQty"] = normalized.quoteOrderQty;
      } else {
        params["quantity"] = normalized.quantity ?? 0;
      }
      if (input.type === "limit") {
        if (!normalized.price) throw new BinanceError("Prix limite requis.");
        params["price"] = normalized.price;
        params["timeInForce"] = "GTC";
      }
      if (input.clientOrderId) params["newClientOrderId"] = input.clientOrderId;
      const result = await this.signedRequest<Record<string, unknown>>("POST", "/api/v3/order", params);
      return {
        ok: true,
        orderId: String(result["orderId"] ?? ""),
        status: String(result["status"] ?? "NEW"),
        error: null,
        rejectionCode: null,
        adjustments: normalized.adjustments,
        normalized: {
          price: normalized.price,
          quantity: normalized.quantity,
          quoteOrderQty: normalized.quoteOrderQty,
          notional: normalized.notional,
        },
      };
    } catch (error) {
      return { ok: false, orderId: null, status: "rejected", error: error instanceof Error ? error.message : "Ordre refusé." };
    }
  }

  async cancelOrder(pair: string, orderId: string): Promise<{ ok: boolean; error: string | null }> {
    try {
      await this.signedRequest("DELETE", "/api/v3/order", { symbol: toBinanceSymbol(pair, await this.settlementQuote()), orderId });
      return { ok: true, error: null };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Annulation refusée." };
    }
  }

  /* ------------------------------------------------------- données marché */

  async fetchPairs(): Promise<{ pairs: PairConstraints[]; error: string | null }> {
    try {
      const rules = await this.getExchangeRules();
      return {
        pairs: rules.map((r) => ({
          pair: r.pair,
          baseAsset: r.base,
          quoteAsset: r.quote,
          active: r.active,
          tickSize: r.tickSize,
          sizeIncrement: r.lotSize,
          amountIncrement: r.lotSize,
          minOrderAmount: r.minNotional,
          maxOrderAmount: r.maxQty > 0 ? r.maxQty : 1_000_000,
        })),
        error: null,
      };
    } catch (error) {
      return { pairs: [], error: error instanceof Error ? error.message : "Paires Binance indisponibles." };
    }
  }

  async fetchTickers(pairs?: readonly string[]): Promise<{ tickers: TickerSnapshot[]; error: string | null }> {
    try {
      const quote = await this.settlementQuote();
      const params: Record<string, string | number> = {};
      if (pairs && pairs.length > 0) {
        params["symbols"] = JSON.stringify(pairs.map((p) => toBinanceSymbol(p, quote)));
      }
      const rows = await this.publicGet<Record<string, unknown>[]>("/api/v3/ticker/24hr", params);
      const fetchedAt = new Date().toISOString();
      const tickers = (Array.isArray(rows) ? rows : [])
        .map((row) => {
          const pair = fromBinanceSymbol(String(row["symbol"] ?? ""), quote);
          if (!pair) return null;
          return {
            pair,
            lastPrice: num(row["lastPrice"]),
            priceChange24h: num(row["priceChangePercent"]),
            volume24h: num(row["volume"]),
            high24h: num(row["highPrice"]),
            low24h: num(row["lowPrice"]),
            fetchedAt,
          } satisfies TickerSnapshot;
        })
        .filter((t): t is TickerSnapshot => t !== null && t.lastPrice > 0);
      return { tickers, error: null };
    } catch (error) {
      return { tickers: [], error: error instanceof Error ? error.message : "Tickers Binance indisponibles." };
    }
  }

  async fetchOrderbook(pair: string, topN = 10): Promise<{ orderbook: OrderbookSnapshot | null; error: string | null }> {
    try {
      const book = await this.publicGet<{ bids?: unknown[][]; asks?: unknown[][] }>("/api/v3/depth", {
        symbol: toBinanceSymbol(pair, await this.settlementQuote()),
        limit: Math.max(5, Math.min(100, topN * 2)),
      });
      const parse = (side: unknown[][] | undefined) =>
        (side ?? []).slice(0, topN).map((level) => ({ price: num(level[0]), size: num(level[1]) }));
      const bids = parse(book.bids).sort((a, b) => b.price - a.price);
      const asks = parse(book.asks).sort((a, b) => a.price - b.price);
      const bestBid = bids[0]?.price ?? 0;
      const bestAsk = asks[0]?.price ?? 0;
      if (bestBid <= 0 || bestAsk <= 0) return { orderbook: null, error: "Carnet Binance illisible" };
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
    } catch (error) {
      return { orderbook: null, error: error instanceof Error ? error.message : "Carnet Binance indisponible." };
    }
  }

  async fetchCandles(pair: string, timeframe: Timeframe, limit: number): Promise<{ candles: Candle[]; error: string | null }> {
    try {
      const rows = await this.publicGet<unknown[][]>("/api/v3/klines", {
        symbol: toBinanceSymbol(pair, await this.settlementQuote()),
        interval: timeframe,
        limit: Math.max(1, Math.min(1000, Math.round(limit))),
      });
      const candles = rows
        .map((row) => ({
          t: num(row[0]),
          o: num(row[1]),
          h: num(row[2]),
          l: num(row[3]),
          c: num(row[4]),
          v: num(row[5]),
        }))
        .filter((c) => c.t > 0 && c.c > 0)
        .sort((a, b) => a.t - b.t);
      return { candles, error: null };
    } catch (error) {
      return { candles: [], error: error instanceof Error ? error.message : "Bougies Binance indisponibles." };
    }
  }

  async fetchAccountFeeModel(): Promise<{ feeRate: number | null; tier: string | null; error: string | null }> {
    try {
      const account = await this.signedRequest<Record<string, unknown>>("GET", "/api/v3/account");
      const taker = num(account["takerCommission"], 10) / 10_000;
      return { feeRate: taker > 0 ? taker : null, tier: null, error: null };
    } catch (error) {
      return { feeRate: null, tier: null, error: error instanceof Error ? error.message : "Frais Binance indisponibles." };
    }
  }
}
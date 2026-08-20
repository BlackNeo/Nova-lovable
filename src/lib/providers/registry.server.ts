/**
 * Registre des providers de trading + résolution du provider actif.
 * Un seul provider est actif à la fois ; toute la donnée passe par lui.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import type { Candle, OrderbookSnapshot, PairConstraints, TickerSnapshot, Timeframe } from "../domain/indicators";
import { BinanceProvider, BINANCE_DEFAULT_BASE_URL } from "./binance.server";
import { PROVIDER_LABELS, type ExchangeRule, type ProviderCode, type TradingProvider } from "./types";
import { quoteForProvider } from "./quote";

export const BITPANDA_DEFAULT_BASE_URL = "https://api.fusion.bitpanda.com";

export interface ProviderRegistryRow {
  providerCode: ProviderCode;
  label: string;
  enabled: boolean;
  isActive: boolean;
  apiBaseUrl: string;
  connectionMode: string;
  connectionStatus: string;
  lastConnectionTestAt: string | null;
  lastError: string | null;
  secretConfigured: boolean;
}

/** Source de données marché commune aux providers. */
export interface MarketDataSource {
  code: ProviderCode;
  fetchPairs(): Promise<{ pairs: PairConstraints[]; error: string | null }>;
  fetchTickers(pairs?: readonly string[]): Promise<{ tickers: TickerSnapshot[]; error: string | null }>;
  fetchOrderbook(pair: string, topN?: number): Promise<{ orderbook: OrderbookSnapshot | null; error: string | null }>;
  fetchCandles(pair: string, timeframe: Timeframe, limit: number): Promise<{ candles: Candle[]; error: string | null }>;
  fetchAccountFeeModel(): Promise<{ feeRate: number | null; tier: string | null; error: string | null }>;
}

export async function listProviders(): Promise<ProviderRegistryRow[]> {
  const [{ data: rows }, { data: secrets }] = await Promise.all([
    supabaseAdmin.from("provider_registry").select("*").order("label"),
    supabaseAdmin.from("provider_secrets").select("provider_name"),
  ]);
  const configured = new Set((secrets ?? []).map((s) => s.provider_name));
  return (rows ?? []).map((row) => ({
    providerCode: row.provider_code as ProviderCode,
    label: row.label,
    enabled: row.enabled,
    isActive: row.is_active,
    apiBaseUrl: row.api_base_url,
    connectionMode: row.connection_mode,
    connectionStatus: row.connection_status,
    lastConnectionTestAt: row.last_connection_test_at,
    lastError: row.last_error,
    secretConfigured: configured.has(row.provider_code),
  }));
}

export async function getActiveProviderRow(): Promise<ProviderRegistryRow> {
  const rows = await listProviders();
  return (
    rows.find((r) => r.isActive) ??
    rows[0] ?? {
      providerCode: "bitpanda_fusion",
      label: PROVIDER_LABELS.bitpanda_fusion,
      enabled: true,
      isActive: true,
      apiBaseUrl: BITPANDA_DEFAULT_BASE_URL,
      connectionMode: "read_only",
      connectionStatus: "not_configured",
      lastConnectionTestAt: null,
      lastError: null,
      secretConfigured: false,
    }
  );
}

export async function getActiveProviderCode(): Promise<ProviderCode> {
  return (await getActiveProviderRow()).providerCode;
}

export async function setActiveProvider(code: ProviderCode): Promise<void> {
  await supabaseAdmin.from("provider_registry").update({ is_active: false }).neq("provider_code", code);
  await supabaseAdmin.from("provider_registry").update({ is_active: true }).eq("provider_code", code);
  await supabaseAdmin
    .from("canonical_provider_state")
    .update({
      provider_code: code,
      connection_state: "disconnected",
      balances_json: [],
      orders_json: [],
      positions_json: [],
      rules_json: [],
      gross_balance_usd: 0,
      locked_balance_usd: 0,
      free_balance_usd: 0,
      open_exposure_usd: 0,
      internal_balance_usd: 0,
      drift_pct: 0,
      trading_blocked: false,
      block_reason: null,
      last_error: null,
      last_sync_at: null,
    })
    .eq("singleton", true);
}

export async function updateProviderStatus(
  code: ProviderCode,
  patch: { connectionStatus?: string; connectionMode?: string; lastError?: string | null; tested?: boolean },
): Promise<void> {
  await supabaseAdmin
    .from("provider_registry")
    .update({
      ...(patch.connectionStatus ? { connection_status: patch.connectionStatus } : {}),
      ...(patch.connectionMode ? { connection_mode: patch.connectionMode } : {}),
      ...(patch.lastError !== undefined ? { last_error: patch.lastError } : {}),
      ...(patch.tested ? { last_connection_test_at: new Date().toISOString() } : {}),
    })
    .eq("provider_code", code);
}

/* ------------------------------------------------------- adaptateurs */

async function bitpandaAdapter(baseUrl: string): Promise<{ provider: TradingProvider; source: MarketDataSource }> {
  const bitpanda = await import("../bitpanda.server");
  const apiKey = await bitpanda.getApiKeyOrThrow().catch(() => "");
  const ctx = { baseUrl: baseUrl || BITPANDA_DEFAULT_BASE_URL, apiKey };

  const source: MarketDataSource = {
    code: "bitpanda_fusion",
    fetchPairs: () => bitpanda.fetchPairs(ctx),
    fetchTickers: (pairs) => bitpanda.fetchTickers(ctx, pairs),
    fetchOrderbook: (pair, topN) => bitpanda.fetchOrderbook(ctx, pair, topN),
    fetchCandles: (pair, timeframe, limit) => bitpanda.fetchCandles(ctx, pair, timeframe, limit),
    fetchAccountFeeModel: () => bitpanda.fetchAccountFeeModel(ctx),
  };

  const provider: TradingProvider = {
    code: "bitpanda_fusion",
    label: PROVIDER_LABELS.bitpanda_fusion,
    capabilities: { trade: false, candles: true },
    async connect() {
      const started = Date.now();
      if (!apiKey) return { connected: false, mode: "read", latencyMs: 0, error: "Clé API Bitpanda absente." };
      const probe = await bitpanda.probeBitpanda(ctx.baseUrl, apiKey);
      const ok = probe.accountReachable || probe.balancesReachable;
      return {
        connected: ok,
        mode: "read",
        latencyMs: Date.now() - started,
        error: ok ? null : (probe.errors[0] ?? "Provider injoignable."),
      };
    },
    async disconnect() {
      /* clé conservée dans le coffre ; rien à fermer côté HTTP */
    },
    async syncBalances() {
      const probe = await bitpanda.probeBitpanda(ctx.baseUrl, apiKey);
      const canonical = bitpanda.buildCanonicalState(probe, { capitalPercent: 100, minCapitalUsd: 0 });
      return [
        {
          asset: quoteForProvider("bitpanda_fusion"),
          free: canonical.freeTradableBalanceUsd,
          locked: canonical.lockedBalanceUsd,
          total: canonical.grossBalanceUsd,
          valuationUsd: canonical.grossBalanceUsd,
        },
      ];
    },
    async syncOrders() {
      return [];
    },
    async syncPositions() {
      return [];
    },
    async getExchangeRules(): Promise<ExchangeRule[]> {
      const { pairs } = await bitpanda.fetchPairs(ctx);
      return pairs.map((p) => ({
        pair: p.pair,
        base: p.baseAsset,
        quote: p.quoteAsset,
        active: p.active,
        tickSize: p.tickSize,
        lotSize: p.sizeIncrement,
        minQty: p.sizeIncrement,
        maxQty: p.maxOrderAmount,
        minNotional: p.minOrderAmount,
        pricePrecision: Math.max(0, Math.round(-Math.log10(p.tickSize || 0.01))),
        quantityPrecision: Math.max(0, Math.round(-Math.log10(p.sizeIncrement || 0.0001))),
      }));
    },
    async placeOrder() {
      return { ok: false, orderId: null, status: "rejected", error: "Envoi d'ordre non activé sur Bitpanda Fusion." };
    },
    async cancelOrder() {
      return { ok: false, error: "Annulation non activée sur Bitpanda Fusion." };
    },
  };

  return { provider, source };
}

async function binanceAdapter(baseUrl: string): Promise<{ provider: TradingProvider; source: MarketDataSource }> {
  const binance = await BinanceProvider.create(baseUrl || BINANCE_DEFAULT_BASE_URL);
  const source: MarketDataSource = {
    code: "binance",
    fetchPairs: () => binance.fetchPairs(),
    fetchTickers: (pairs) => binance.fetchTickers(pairs),
    fetchOrderbook: (pair, topN) => binance.fetchOrderbook(pair, topN),
    fetchCandles: (pair, timeframe, limit) => binance.fetchCandles(pair, timeframe, limit),
    fetchAccountFeeModel: () => binance.fetchAccountFeeModel(),
  };
  return { provider: binance, source };
}

export async function resolveProvider(code?: ProviderCode): Promise<{
  row: ProviderRegistryRow;
  provider: TradingProvider;
  source: MarketDataSource;
}> {
  const rows = await listProviders();
  const row = (code ? rows.find((r) => r.providerCode === code) : rows.find((r) => r.isActive)) ?? (await getActiveProviderRow());
  const adapter = row.providerCode === "binance" ? await binanceAdapter(row.apiBaseUrl) : await bitpandaAdapter(row.apiBaseUrl);
  return { row, ...adapter };
}

/** Source marché du provider actif — utilisée par toute la couche market.server. */
export async function getActiveMarketSource(): Promise<MarketDataSource> {
  return (await resolveProvider()).source;
}

/**
 * Provider d'exchange agnostique du provider actif (additif).
 * La pipeline métier parle à ce contrat plutôt qu'à Bitpanda ou Binance.
 */
export async function getActiveExchangeProvider(
  environmentCode?: string | null,
): Promise<import("./exchange").ExchangeProvider> {
  const { row, provider, source } = await resolveProvider();
  void row;
  const { createExchangeProvider } = await import("./exchange-adapters.server");
  return createExchangeProvider(provider, source, { environmentCode });
}

/**
 * Provider d'exchange ROUTÉ (additif) : le provider de données prétrade est
 * choisi par environnement (`dataProviders` dans `binance-pairs.json`), avec
 * repli automatique sur le provider actif du registre.
 *
 * Sans configuration, primary = fallback = provider actif : comportement
 * strictement identique à `getActiveExchangeProvider`.
 */
export async function getRoutedExchangeProvider(environmentCode?: string | null): Promise<{
  exchange: import("./exchange-router.server").RoutedExchangeProvider;
  activeRow: ProviderRegistryRow;
  activeSource: MarketDataSource;
  selection: import("../domain/provider-selection").ResolvedDataProviders;
}> {
  const { resolveDataProviders } = await import("../domain/provider-selection");
  const { createExchangeProvider } = await import("./exchange-adapters.server");
  const { createRoutedExchangeProvider } = await import("./exchange-router.server");

  const active = await resolveProvider();
  const selection = resolveDataProviders({ environmentCode, activeProviderCode: active.row.providerCode });

  const buildFor = async (code: ProviderCode) => {
    if (code === active.row.providerCode) {
      return createExchangeProvider(active.provider, active.source, { environmentCode });
    }
    const other = await resolveProvider(code);
    return createExchangeProvider(other.provider, other.source, { environmentCode });
  };

  // Un provider désactivé dans le registre n'est jamais promu en primaire.
  const rows = await listProviders();
  const usable = (code: ProviderCode) =>
    code === active.row.providerCode || rows.some((r) => r.providerCode === code && r.enabled);

  const primaryCode = usable(selection.primary) ? selection.primary : active.row.providerCode;
  const fallbackCode = usable(selection.fallback) ? selection.fallback : active.row.providerCode;

  const primary = await buildFor(primaryCode);
  const fallback = fallbackCode === primaryCode ? null : await buildFor(fallbackCode);

  return {
    exchange: createRoutedExchangeProvider(primary, fallback),
    activeRow: active.row,
    activeSource: active.source,
    selection: { ...selection, primary: primaryCode, fallback: fallbackCode },
  };
}
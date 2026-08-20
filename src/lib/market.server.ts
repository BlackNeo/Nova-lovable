/**
 * Couche marché backend : synchronisation Bitpanda -> cache Supabase -> indicateurs.
 * Source de vérité unique : le frontend ne recalcule jamais un signal critique.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import {
  CANDLES_TTL_MS,
  CHART_TIMEFRAMES,
  DEFAULT_LOOKBACK,
  ORDERBOOK_TTL_MS,
  PAIRS_TTL_MS,
  TICKERS_TTL_MS,
  computeIndicators,
  deriveMarketConstants,
  type Candle,
  type IndicatorSet,
  type MarketConstants,
  type OrderbookSnapshot,
  type PairConstraints,
  type TickerSnapshot,
  type Timeframe,
} from "./domain/indicators";
import { computeTriggerReadiness, type ParamMap, type Readiness } from "./domain/readiness";
import {
  buildTradeDecision,
  applyLiquidity,
  decisionPayload,
  formatTradeDecision,
  mergeDecision,
  type TradeDecision,
} from "./domain/trade-decision";
import { validateOrderIntent, type OrderConstraintTrace } from "./domain/binance-rules";
import { evaluateLiquidity, quoteVolumeOf } from "./domain/liquidity";
import { resolveDynamicLiquidity } from "./domain/liquidity-thresholds";
import {
  buildDecisionRecord,
  copilotReview,
  copilotArbitrate,
  buildDecisionTrace,
  formatSetupDecision,
  classifyEngineState,
  formatDecision,
  rsiStateOf,
  MAX_OFFERS_PER_CYCLE,
  MAX_FAVORED_OFFERS_PER_CYCLE,
  pairTierOf,
  type EngineRuntimeState,
  type SetupSnapshot,
  type CopilotDecision,
} from "./domain/copilot";
import { DEFAULT_MIN_NOTIONAL_USD, resolveSizing } from "./domain/sizing";
import {
  evaluateRiskLimits,
  resolveRiskLimits,
  type RiskExposureSnapshot,
} from "./domain/risk-limits";
import {
  COST_DEFAULTS,
  PROFILE_COST_BASELINE,
  FALLBACK_MIN_EXPECTED_NET_USD,
  minExpectedNetUsdFor,
  NOT_TRADABLE_CODE,
  resolveSwiftProfile,
  type SwiftProfile,
} from "./domain/swift-profile";
import { estimateTradeCosts } from "./domain/trade-costs";
import {
  costModelTrace,
  resolveExchangeCostModel,
  type ExchangeCostModel,
} from "./domain/exchange-costs";
import {
  BINANCE_CONFIG,
  isStrategyEnabledForPair,
  limitsForPair,
  liquidityForPair,
  liquidityDynamicsForPair,
} from "./domain/pair-config";
import { PRICE_ISSUE_LABELS, isValidPrice, validateTradePlan } from "./domain/price-guard";
import { DEFAULT_FEE_RATE, TRACKED_PAIRS, defaultParamsFor, marketCostOf } from "./domain/strategies";
import { runtimeLog } from "./rbac.server";

// Provider par défaut si le registre est vide (voir providers/registry.server.ts).
const DEFAULT_BASE_URL = "https://api.fusion.bitpanda.com";

export interface ProviderCtx {
  baseUrl: string;
  providerCode: string;
  /** Source marché du provider actif (Bitpanda Fusion ou Binance). */
  source: import("./providers/registry.server").MarketDataSource;
  /** Contrat exchange agnostique (additif) : ticker, depth, frais, contraintes, ordres. */
  exchange: import("./providers/exchange").ExchangeProvider;
  /** Provider de données prétrade sélectionné par environnement (additif). */
  dataProviderPrimary: string;
  /** Provider de repli si le primaire ne répond pas (additif). */
  dataProviderFallback: string;
}

/**
 * Contexte du provider ACTIF : plus aucun accès direct à un exchange en dur.
 * `environmentCode` (optionnel) détermine le mode d'exécution du contrat
 * exchange ; en son absence le provider reste en simulation.
 */
export async function getProviderContext(environmentCode?: string | null): Promise<ProviderCtx> {
  const { getRoutedExchangeProvider } = await import("./providers/registry.server");
  // Routage primary → fallback : Binance ne sert les données que s'il est
  // explicitement sélectionné pour cet environnement (config `dataProviders`).
  const { exchange, activeRow, activeSource, selection } = await getRoutedExchangeProvider(environmentCode);
  lastKnownProviderCode = activeRow.providerCode;
  return {
    baseUrl: activeRow.apiBaseUrl || DEFAULT_BASE_URL,
    providerCode: activeRow.providerCode,
    source: activeSource,
    exchange,
    dataProviderPrimary: selection.primary,
    dataProviderFallback: selection.fallback,
  };
}

/**
 * Dernier provider actif observé — sert uniquement à tracer la source des logs.
 * Repli sur bitpanda_fusion pour rester compatible avec l'historique.
 */
let lastKnownProviderCode = "bitpanda_fusion";

/**
 * Modèle de coûts de l'exchange actif (frais maker/taker + slippage estimé).
 * Rafraîchi à chaque résolution de frais ; défaut = barème du provider connu.
 */
let lastKnownCostModel: ExchangeCostModel = resolveExchangeCostModel({ providerCode: "bitpanda_fusion" });

/** Modèle de coûts courant — utilisé par la readiness et la simulation. */
export function getActiveCostModel(): ExchangeCostModel {
  return lastKnownCostModel;
}

/** Libellé de source de déclenchement dérivé du provider actif (additif). */
function activeTriggerSource(): string {
  return `live_${lastKnownProviderCode}_market_data`;
}

function isFresh(fetchedAt: string | null | undefined, ttlMs: number): boolean {
  if (!fetchedAt) return false;
  return Date.now() - Date.parse(fetchedAt) < ttlMs;
}

/* --------------------------------------------------------------- lectures */

export async function getCachedPairs(): Promise<PairConstraints[]> {
  const { data } = await supabaseAdmin.from("market_pairs_cache").select("*");
  return (data ?? []).map((row) => ({
    pair: row.pair,
    baseAsset: row.base_asset,
    quoteAsset: row.quote_asset,
    active: row.active,
    tickSize: Number(row.tick_size),
    sizeIncrement: Number(row.size_increment),
    amountIncrement: Number(row.amount_increment),
    minOrderAmount: Number(row.min_order_amount),
    maxOrderAmount: Number(row.max_order_amount),
  }));
}

export async function getCachedTicker(pair: string): Promise<TickerSnapshot | null> {
  const { data } = await supabaseAdmin.from("market_tickers_cache").select("*").eq("pair", pair).maybeSingle();
  if (!data) return null;
  return {
    pair: data.pair,
    lastPrice: Number(data.last_price),
    priceChange24h: Number(data.price_change_24h),
    volume24h: Number(data.volume_24h),
    high24h: Number(data.high_24h),
    low24h: Number(data.low_24h),
    fetchedAt: data.fetched_at,
  };
}

export async function getCachedOrderbook(pair: string): Promise<OrderbookSnapshot | null> {
  const { data } = await supabaseAdmin.from("market_orderbook_cache").select("*").eq("pair", pair).maybeSingle();
  if (!data) return null;
  return {
    pair: data.pair,
    bestBid: Number(data.best_bid),
    bestAsk: Number(data.best_ask),
    spreadAbsolute: Number(data.spread_absolute),
    spreadPercent: Number(data.spread_percent),
    bidDepthTopN: Number(data.bid_depth_top_n),
    askDepthTopN: Number(data.ask_depth_top_n),
    imbalanceRatio: Number(data.imbalance_ratio),
    fetchedAt: data.fetched_at,
  };
}

export async function getCachedCandles(pair: string, timeframe: Timeframe): Promise<Candle[]> {
  const { data } = await supabaseAdmin
    .from("market_candles_cache")
    .select("candles_json")
    .eq("pair", pair)
    .eq("timeframe", timeframe)
    .maybeSingle();
  return (data?.candles_json ?? []) as unknown as Candle[];
}

export interface CachedIndicators {
  pair: string;
  indicators: IndicatorSet;
  constants: MarketConstants;
  computedAt: string;
}

export async function getCachedIndicators(pair: string): Promise<CachedIndicators | null> {
  const { data } = await supabaseAdmin.from("market_indicators_cache").select("*").eq("pair", pair).maybeSingle();
  if (!data) return null;
  return {
    pair: data.pair,
    indicators: data.indicators_json as unknown as IndicatorSet,
    constants: data.constants_json as unknown as MarketConstants,
    computedAt: data.computed_at,
  };
}

/* ------------------------------------------------------------------ syncs */

export async function syncPairs(ctx: ProviderCtx, force = false): Promise<PairConstraints[]> {
  const { data: existing } = await supabaseAdmin.from("market_pairs_cache").select("fetched_at").order("fetched_at", { ascending: false }).limit(1);
  if (!force && isFresh(existing?.[0]?.fetched_at, PAIRS_TTL_MS)) return getCachedPairs();

  const { pairs, error } = await ctx.source.fetchPairs();
  if (error) {
    await runtimeLog({ level: "error", category: "market", eventCode: "market_pairs_synced", message: `Échec de synchronisation des paires : ${error}` });
    return getCachedPairs();
  }
  const tracked = pairs.filter((p) => (TRACKED_PAIRS as readonly string[]).includes(p.pair));
  const now = new Date().toISOString();
  if (tracked.length > 0) {
    await supabaseAdmin.from("market_pairs_cache").upsert(
      tracked.map((p) => ({
        pair: p.pair,
        base_asset: p.baseAsset,
        quote_asset: p.quoteAsset,
        active: p.active,
        tick_size: p.tickSize,
        size_increment: p.sizeIncrement,
        amount_increment: p.amountIncrement,
        min_order_amount: p.minOrderAmount,
        max_order_amount: p.maxOrderAmount,
        fetched_at: now,
        updated_at: now,
      })),
      { onConflict: "pair" },
    );
  }
  await runtimeLog({
    category: "market",
    eventCode: "market_pairs_synced",
    message: `${tracked.length} paires suivies disponibles chez le provider.`,
    payload: { available: tracked.map((p) => p.pair), providerPairs: pairs.length },
  });
  return tracked;
}

export async function syncTickers(ctx: ProviderCtx, force = false): Promise<TickerSnapshot[]> {
  const { data: existing } = await supabaseAdmin.from("market_tickers_cache").select("fetched_at").order("fetched_at", { ascending: false }).limit(1);
  if (!force && isFresh(existing?.[0]?.fetched_at, TICKERS_TTL_MS)) {
    const all = await Promise.all(TRACKED_PAIRS.map((p) => getCachedTicker(p)));
    return all.filter((t): t is TickerSnapshot => t !== null);
  }

  const { tickers, error } = await ctx.exchange.getTicker(TRACKED_PAIRS);
  if (error) {
    await runtimeLog({ level: "error", category: "market", eventCode: "ticker_synced", message: `Échec tickers : ${error}` });
    return [];
  }
  const tracked = tickers.filter((t) => (TRACKED_PAIRS as readonly string[]).includes(t.pair));
  if (tracked.length > 0) {
    const previous = new Map((await Promise.all(TRACKED_PAIRS.map((p) => getCachedTicker(p))))
      .filter((t): t is TickerSnapshot => t !== null)
      .map((t) => [t.pair, t.lastPrice]));
    await supabaseAdmin.from("market_tickers_cache").upsert(
      tracked.map((t) => ({
        pair: t.pair,
        last_price: t.lastPrice,
        price_change_24h: t.priceChange24h,
        volume_24h: t.volume24h,
        high_24h: t.high24h,
        low_24h: t.low24h,
        fetched_at: t.fetchedAt,
        updated_at: t.fetchedAt,
      })),
      { onConflict: "pair" },
    );
    await detectMarketMoves(tracked, previous);
  }
  await runtimeLog({ category: "market", eventCode: "ticker_synced", message: `Tickers rafraîchis (${tracked.length} paires).` });
  return tracked;
}

/** Seuil de variation brusque déclenchant une alerte poussée sur mobile. */
const MARKET_MOVE_THRESHOLD_PERCENT = 1.2;

async function detectMarketMoves(tickers: TickerSnapshot[], previous: Map<string, number>) {
  const { emitNotification } = await import("./notifications.server");
  for (const ticker of tickers) {
    const before = previous.get(ticker.pair);
    if (!before || before <= 0 || ticker.lastPrice <= 0) continue;
    const deltaPercent = ((ticker.lastPrice - before) / before) * 100;
    if (Math.abs(deltaPercent) < MARKET_MOVE_THRESHOLD_PERCENT) continue;
    await emitNotification({
      category: "market_move",
      title: `${ticker.pair} · variation ${deltaPercent > 0 ? "+" : ""}${deltaPercent.toFixed(2)} %`,
      message: `Prix ${before.toFixed(4)} → ${ticker.lastPrice.toFixed(4)} USD · volume 24h ${Math.round(ticker.volume24h)}`,
      pair: ticker.pair,
      payload: { before, after: ticker.lastPrice, deltaPercent },
    });
    await runtimeLog({
      level: "warn",
      category: "market",
      eventCode: "market_move_detected",
      message: `${ticker.pair} variation ${deltaPercent.toFixed(2)} % détectée.`,
      payload: { before, after: ticker.lastPrice },
    });
  }
}

export async function syncOrderbook(ctx: ProviderCtx, pair: string, force = false): Promise<OrderbookSnapshot | null> {
  const cached = await getCachedOrderbook(pair);
  if (!force && cached && isFresh(cached.fetchedAt, ORDERBOOK_TTL_MS)) return cached;

  const { orderbook, error } = await ctx.exchange.getDepth(pair);
  if (!orderbook) {
    await runtimeLog({ level: "warn", category: "market", eventCode: "orderbook_synced", message: `Carnet indisponible pour ${pair} : ${error ?? "réponse vide"}` });
    return cached;
  }
  await supabaseAdmin.from("market_orderbook_cache").upsert(
    {
      pair,
      best_bid: orderbook.bestBid,
      best_ask: orderbook.bestAsk,
      spread_absolute: orderbook.spreadAbsolute,
      spread_percent: orderbook.spreadPercent,
      bid_depth_top_n: orderbook.bidDepthTopN,
      ask_depth_top_n: orderbook.askDepthTopN,
      imbalance_ratio: orderbook.imbalanceRatio,
      fetched_at: orderbook.fetchedAt,
      updated_at: orderbook.fetchedAt,
    },
    { onConflict: "pair" },
  );
  return orderbook;
}

export async function syncCandles(ctx: ProviderCtx, pair: string, timeframe: Timeframe, force = false): Promise<Candle[]> {
  const { data: row } = await supabaseAdmin
    .from("market_candles_cache")
    .select("fetched_at, candles_json")
    .eq("pair", pair)
    .eq("timeframe", timeframe)
    .maybeSingle();
  if (!force && isFresh(row?.fetched_at, CANDLES_TTL_MS[timeframe])) {
    return (row?.candles_json ?? []) as unknown as Candle[];
  }

  const { candles, error } = await ctx.exchange.getCandles(pair, timeframe, DEFAULT_LOOKBACK[timeframe]);
  if (candles.length === 0) {
    await runtimeLog({ level: "warn", category: "market", eventCode: "candles_synced", message: `Bougies indisponibles ${pair} ${timeframe} : ${error ?? "réponse vide"}` });
    return (row?.candles_json ?? []) as unknown as Candle[];
  }
  const now = new Date().toISOString();
  await supabaseAdmin.from("market_candles_cache").upsert(
    {
      pair,
      timeframe,
      candles_json: candles as never,
      candle_count: candles.length,
      last_candle_at: new Date(candles[candles.length - 1]!.t).toISOString(),
      fetched_at: now,
      updated_at: now,
    },
    { onConflict: "pair,timeframe" },
  );
  return candles;
}

/* -------------------------------------------------------------- warmup/ind */

export async function warmupMarketDataForTrackedPairs(ctx: ProviderCtx, force = false): Promise<void> {
  await syncTickers(ctx, force);
  for (const pair of TRACKED_PAIRS) {
    await syncOrderbook(ctx, pair, force);
    for (const timeframe of CHART_TIMEFRAMES) {
      await syncCandles(ctx, pair, timeframe, force);
    }
  }
  await runtimeLog({ category: "market", eventCode: "candles_synced", message: `Préchauffage marché terminé pour ${TRACKED_PAIRS.length} paires.` });
}

export async function calculateIndicators(pair: string): Promise<CachedIndicators> {
  const [c1m, c5m, c15m, c1h, ticker, orderbook, pairs] = await Promise.all([
    getCachedCandles(pair, "1m"),
    getCachedCandles(pair, "5m"),
    getCachedCandles(pair, "15m"),
    getCachedCandles(pair, "1h"),
    getCachedTicker(pair),
    getCachedOrderbook(pair),
    getCachedPairs(),
  ]);

  const indicators = computeIndicators({ candles: { "1m": c1m, "5m": c5m, "15m": c15m, "1h": c1h }, ticker, orderbook });
  const constants = deriveMarketConstants({
    indicators,
    constraints: pairs.find((p) => p.pair === pair) ?? null,
    orderbook,
    fallbackSlippage: marketCostOf(pair).slippageRate,
  });
  const computedAt = new Date().toISOString();

  await supabaseAdmin.from("market_indicators_cache").upsert(
    { pair, indicators_json: indicators as never, constants_json: constants as never, computed_at: computedAt, updated_at: computedAt },
    { onConflict: "pair" },
  );

  return { pair, indicators, constants, computedAt };
}

export async function calculateIndicatorsForTrackedPairs(): Promise<CachedIndicators[]> {
  const results: CachedIndicators[] = [];
  for (const pair of TRACKED_PAIRS) results.push(await calculateIndicators(pair));
  await runtimeLog({ category: "market", eventCode: "indicators_recalculated", message: `Indicateurs recalculés pour ${results.length} paires.` });
  return results;
}

/* ------------------------------------------------------------------ régime */

export type RegimeCode = "BULL_RUN" | "BEAR_MARKET" | "NEUTRAL";

export interface RegimeSnapshot {
  scope: "global" | "pair";
  pair: string | null;
  regime: RegimeCode;
  bias: "long" | "short" | "neutral";
  score: number;
}

function pairRegime(constants: MarketConstants): RegimeSnapshot["regime"] {
  const bullish = [constants.trendBias5m, constants.trendBias15m, constants.trendBias1h].filter((b) => b === "bullish").length;
  const bearish = [constants.trendBias5m, constants.trendBias15m, constants.trendBias1h].filter((b) => b === "bearish").length;
  if (bullish >= 2) return "BULL_RUN";
  if (bearish >= 2) return "BEAR_MARKET";
  return "NEUTRAL";
}

export async function computeRegimes(all: CachedIndicators[]): Promise<{ global: RegimeSnapshot; pairs: RegimeSnapshot[] }> {
  const pairs: RegimeSnapshot[] = all.map((entry) => {
    const regime = pairRegime(entry.constants);
    return {
      scope: "pair",
      pair: entry.pair,
      regime,
      bias: regime === "BULL_RUN" ? "long" : regime === "BEAR_MARKET" ? "short" : "neutral",
      score: Number(entry.indicators.trendSlope15m.toFixed(3)),
    };
  });

  const bull = pairs.filter((p) => p.regime === "BULL_RUN").length;
  const bear = pairs.filter((p) => p.regime === "BEAR_MARKET").length;
  const total = Math.max(pairs.length, 1);
  const breadth = (bull - bear) / total;
  const globalRegime: RegimeCode = breadth >= 0.3 ? "BULL_RUN" : breadth <= -0.3 ? "BEAR_MARKET" : "NEUTRAL";
  const global: RegimeSnapshot = {
    scope: "global",
    pair: null,
    regime: globalRegime,
    bias: globalRegime === "BULL_RUN" ? "long" : globalRegime === "BEAR_MARKET" ? "short" : "neutral",
    score: Number(breadth.toFixed(3)),
  };

  const computedAt = new Date().toISOString();
  await supabaseAdmin.from("market_regime_cache").upsert(
    [global, ...pairs].map((r) => ({
      scope: r.scope,
      pair: r.pair ?? "*",
      regime: r.regime,
      bias: r.bias,
      score: r.score,
      details_json: {} as never,
      computed_at: computedAt,
      updated_at: computedAt,
    })),
    { onConflict: "scope,pair" },
  );

  return { global, pairs };
}

/* --------------------------------------------------------------- readiness */

export interface PairStrategyRow {
  pair: string;
  strategyId: string;
  enabled: boolean;
  priorityRank: number;
  params: ParamMap;
}

export async function getEnabledStrategies(): Promise<PairStrategyRow[]> {
  const [{ data: globals }, { data: rows }] = await Promise.all([
    supabaseAdmin.from("strategies_config").select("strategy_code, enabled"),
    supabaseAdmin.from("pair_strategy_config").select("pair_code, strategy_id, enabled, priority_rank, params_json"),
  ]);
  const globalEnabled = new Map((globals ?? []).map((g) => [g.strategy_code, g.enabled]));
  return (rows ?? [])
    .filter((row) => row.enabled && globalEnabled.get(row.strategy_id) !== false)
    // Configuration JSON prioritaire : une paire ou une stratégie désactivée
    // dans le fichier n'est jamais évaluée, quelle que soit la base.
    .filter((row) => isStrategyEnabledForPair(row.pair_code, row.strategy_id))
    .map((row) => ({
      pair: row.pair_code,
      strategyId: row.strategy_id,
      enabled: row.enabled,
      priorityRank: row.priority_rank,
      params: { ...defaultParamsFor(row.pair_code, row.strategy_id), ...((row.params_json ?? {}) as ParamMap) },
    }));
}

export interface ReadinessEntry extends Readiness {
  priorityRank: number;
  /** Structure de décision unifiée (source unique pour logs / UI / simulation). */
  decision: TradeDecision;
}

export async function computeReadinessForAll(params: {
  indicators: CachedIndicators[];
  entryAmountUsd: number;
  feeRate: number;
  /** Modèle de coûts exchange (défaut : provider actif mémorisé). */
  costModel?: ExchangeCostModel | null;
}): Promise<ReadinessEntry[]> {
  const costModel = params.costModel ?? lastKnownCostModel;
  const configs = await getEnabledStrategies();
  const byPair = new Map(params.indicators.map((i) => [i.pair, i]));
  const results: ReadinessEntry[] = [];
  // Régime par paire : contextualise la décision RSI (aucun appel API en plus).
  const { data: regimeRows } = await supabaseAdmin
    .from("market_regime_cache")
    .select("pair, regime")
    .eq("scope", "pair");
  const regimeByPair = new Map((regimeRows ?? []).map((r) => [r.pair, r.regime as string]));

  for (const config of configs) {
    const entry = byPair.get(config.pair);
    if (!entry) continue;
    const [candles5m, candles1m] = await Promise.all([
      getCachedCandles(config.pair, "5m"),
      getCachedCandles(config.pair, "1m"),
    ]);
    // Modèle de coûts : profil paire × stratégie + profondeur réelle du carnet.
    const costProfile = resolveSwiftProfile(config.pair, config.strategyId);
    const book = await getCachedOrderbook(config.pair);
    const price = entry.indicators.lastPrice;
    const depthUsd = book
      ? Math.min((book.bidDepthTopN ?? 0) * price, (book.askDepthTopN ?? 0) * price)
      : 0;
    const minNet = minExpectedNetUsdFor(config.pair, config.strategyId);
    const regime = regimeByPair.get(config.pair) ?? "NEUTRAL";
    const readiness = computeTriggerReadiness({
      pair: config.pair,
      strategy: config.strategyId,
      params: config.params,
      indicators: entry.indicators,
      constants: entry.constants,
      candles5m,
      candles1m,
      entryAmountUsd: params.entryAmountUsd,
      feeRate: params.feeRate,
      costProfile,
      regime,
      minExpectedNetUsd: minNet,
      costModel,
      ...(depthUsd > 0 ? { depthUsd } : {}),
    });
    const decision = buildTradeDecision({
      readiness,
      regime,
      minExpectedNetUsd: minNet,
      rsiValue: readiness.rsiValue,
      stage: "readiness",
    });
    results.push({ ...readiness, priorityRank: config.priorityRank, decision });
  }

  await runtimeLog({
    category: "market",
    eventCode: "trigger_readiness_updated",
    message: `Préparation des déclencheurs mise à jour (${results.length} couples paire/stratégie).`,
    payload: {
      ready: results.filter((r) => r.finalReady).map((r) => `${r.pair}:${r.strategy}`),
      // Raison exacte par couple bloqué : no_pullback, failed_retest, weak_rebound,
      // 15m_opposed, rsi_block, volume_block, too_extended…
      blocked: results
        .filter((r) => !r.finalReady)
        .map((r) => `${r.pair}:${r.strategy}=${r.blockingCode ?? "unknown"}`),
      // Décision RSI contextuelle : visible pour chaque couple évalué.
      rsiDecisions: results.map(
        (r) => `${r.pair}:${r.strategy}=${r.rsiDecision.status}(${r.rsiDecision.reasons.map((x) => x.code).join("|")})`,
      ),
      // Décision unifiée : coûts, contextes et raisons normalisées par couple.
      decisions: results.map((r) => formatTradeDecision(r.decision)),
    },
  });

  return results;
}

/**
 * Construit (et mémorise) le modèle de coûts du provider actif :
 * frais réels du compte s'ils sont exploitables, sinon barème de l'exchange.
 */
export async function resolveExchangeCosts(ctx: ProviderCtx): Promise<ExchangeCostModel> {
  try {
    const fees = await ctx.exchange.getFees();
    lastKnownCostModel = resolveExchangeCostModel({ providerCode: ctx.exchange.code, fees });
  } catch (error) {
    lastKnownCostModel = resolveExchangeCostModel({
      providerCode: ctx.exchange.code,
      fees: { error: error instanceof Error ? error.message : "Frais provider indisponibles." },
    });
  }
  return lastKnownCostModel;
}

export async function resolveFeeRate(ctx: ProviderCtx): Promise<number> {
  try {
    const model = await resolveExchangeCosts(ctx);
    const feeRate = model.source === "account" ? model.takerRate : null;
    // Sans taux de compte exploitable, on retombe sur le taux taker configuré
    // (modèle de coûts) plutôt que sur une constante historique pessimiste.
    return feeRate && feeRate > 0 && feeRate < 0.05 ? feeRate : COST_DEFAULTS.takerFeeRate;
  } catch {
    return COST_DEFAULTS.takerFeeRate;
  }
}

/* ------------------------------------------------- déclencheurs live + simu */

export interface LiveTriggerOutcome {
  created: number;
  rejected: number;
  frozen: boolean;
  openCount: number;
  capacity: number;
  /** Évaluations sautées pour cause technique (jamais comptées comme rejets). */
  skipped?: number;
}

/**
 * Instantané normalisé d'un setup, utilisé par le Co-pilot pour scorer la
 * qualité de l'entrée et décider si un blocage est corrigeable.
 */
async function buildSetupSnapshot(input: {
  entry: ReadinessEntry;
  cached: CachedIndicators | null;
  expectedNetUsd: number;
  /** Profil paire × stratégie résolu : porte le seuil de rentabilité nette. */
  profile?: SwiftProfile | null;
  bidDepthUsd?: number;
  askDepthUsd?: number;
  relativeVolume?: number;
  spreadPercent?: number;
}): Promise<SetupSnapshot> {
  const { entry, cached } = input;
  const liquidity = liquidityForPair(entry.pair);
  const [c1m, c5m] = await Promise.all([getCachedCandles(entry.pair, "1m"), getCachedCandles(entry.pair, "5m")]);
  const volume1m = quoteVolumeOf(c1m, 1);
  const volume5m = c1m.length >= 5 ? quoteVolumeOf(c1m, 5) : quoteVolumeOf(c5m, 1);
  const checks = entry.checks ?? [];
  // Seuil pair-aware / strategy-aware : identique à celui du pretrade.
  const minNet = input.profile
    ? input.profile.minExpectedNetUsd
    : minExpectedNetUsdFor(entry.pair, entry.strategy);
  return {
    pair: entry.pair,
    strategy: entry.strategy,
    rsi: cached?.indicators.rsi14_5m ?? 50,
    quoteVolume1mUsd: volume1m,
    quoteVolume5mUsd: volume5m,
    minQuoteVolume1mUsd: liquidity.minQuoteVolume1mUsd,
    minQuoteVolume5mUsd: liquidity.minQuoteVolume5mUsd,
    expectedNetUsd: input.expectedNetUsd,
    minNetUsd: minNet,
    spreadPercent: input.spreadPercent ?? cached?.constants.currentSpreadPercent ?? 0,
    maxSpreadPercent: liquidity.maxSpreadPct,
    bidDepthUsd: input.bidDepthUsd ?? 0,
    askDepthUsd: input.askDepthUsd ?? 0,
    minDepthUsd: liquidity.minBidAskDepthUsd,
    relativeVolume: input.relativeVolume ?? (volume5m > 0 ? volume1m / volume5m : 0),
    minRelativeVolume: liquidity.minRelativeVolume1mVs5m,
    entryMode: entry.entryMode,
    checksPassed: checks.filter((c) => c.ok).length,
    checksTotal: checks.length || 8,
    ...(entry.rsiDecision
      ? {
          rsiDecisionStatus: entry.rsiDecision.status,
          rsiDecisionReasons: entry.rsiDecision.reasons.map((r) => r.code),
        }
      : {}),
  };
}

/**
 * Boucle de déclenchement sur données live : contrôles pré-trade puis
 * simulation de production (aucun ordre réel n'est émis ici).
 */
export async function processLiveTriggers(params: {
  readiness: ReadinessEntry[];
  indicators: CachedIndicators[];
  entryAmountUsd: number;
  feeRate: number;
  environmentCode: string;
  actorUserId?: string | null;
  usableCapitalUsd?: number;
  /** Solde libre brut du wallet Spot, journalisé à côté de la stack activée. */
  freeBalanceUsd?: number;
}): Promise<LiveTriggerOutcome> {
  const { evaluateTradeFreeze } = await import("./positions.server");
  const { getEngineControl } = await import("./engine.server");
  const control = await getEngineControl();
  const { recordOrderEvent, recordOrderEvents } = await import("./order-events.server");
  const cycleId = `cycle_${Date.now()}`;

  // Journalisation AVANT toute décision : chaque opportunité évaluée produit un
  // événement persistant, y compris lorsqu'elle est filtrée en amont.
  const detectionEvents = params.readiness.map((entry) => ({
    pair: entry.pair,
    strategyId: entry.strategy,
    side: "long" as const,
    status: entry.finalReady ? ("detected" as const) : ("filtered" as const),
    stage: "detection" as const,
    cycleId,
    environmentCode: params.environmentCode,
    expectedNetPnlUsd: entry.expectedNetProfitUsd,
    ...(entry.finalReady
      ? {}
      : {
          rejectionReason: entry.blockingCode ?? "unknown",
          reasonDetail: entry.blockingReason ?? null,
        }),
    payload: {
      entryMode: entry.entryMode,
      priorityRank: entry.priorityRank,
      // Stack active et notionnel demandé visibles dès l'étape détection.
      enabledBalanceUsd: Number((params.usableCapitalUsd ?? 0).toFixed(2)),
      freeBalanceUsd: Number((params.freeBalanceUsd ?? 0).toFixed(2)),
      requestedNotionalUsd: Number(params.entryAmountUsd.toFixed(2)),
      expectedNetPnlUsd: entry.expectedNetProfitUsd,
      ...decisionPayload(entry.decision),
    },
  }));
  await recordOrderEvents(detectionEvents);

  // Garde-fou provider : aucun ordre tant que la balance interne diverge du provider actif.
  const { readCanonicalState } = await import("./providers/sync.server");
  let canonical = await readCanonicalState();

  // Un simple rafraîchissement de solde n'est JAMAIS un arrêt du moteur : on
  // tente d'abord une resynchronisation automatique avant toute décision.
  let engineState: EngineRuntimeState = "active";
  let stateVerdict = classifyEngineState({
    emergencyStopped: control.emergencyStopped,
    detectionEnabled: control.detectionEnabled,
    ordersEnabled: control.ordersEnabled,
    tradingBlocked: canonical.tradingBlocked,
    driftPct: canonical.driftPct,
    stateReason: control.stateReason,
    blockReason: canonical.blockReason,
  });
  if (stateVerdict.autoResync) {
    const { syncActiveProvider } = await import("./providers/sync.server");
    try {
      canonical = await syncActiveProvider();
    } catch {
      /* la resynchronisation échouée retombe sur le garde-fou strict ci-dessous */
    }
    stateVerdict = classifyEngineState({
      emergencyStopped: control.emergencyStopped,
      detectionEnabled: control.detectionEnabled,
      ordersEnabled: control.ordersEnabled,
      tradingBlocked: canonical.tradingBlocked,
      driftPct: canonical.driftPct,
      resyncApplied: !canonical.tradingBlocked,
      stateReason: control.stateReason,
      blockReason: canonical.blockReason,
    });
    await runtimeLog({
      level: canonical.tradingBlocked ? "warn" : "info",
      category: "production",
      eventCode: "engine_balance_refresh",
      message: stateVerdict.reason,
      payload: { driftPct: canonical.driftPct, engineState: stateVerdict.state },
    });
  }
  engineState = stateVerdict.state === "stopped" ? "stopped" : stateVerdict.state;

  // Un rafraîchissement de solde est un état transitoire : le moteur reste
  // actif et le cycle continue (seul un vrai arrêt critique interrompt).
  if (stateVerdict.state === "balance_refresh") {
    await runtimeLog({
      level: "info",
      category: "production",
      eventCode: "engine_balance_refresh_transient",
      message: `${stateVerdict.reason} Le moteur reste actif (état transitoire).`,
      payload: { driftPct: canonical.driftPct },
    });
    engineState = "balance_refresh";
  }

  if (canonical.tradingBlocked && !stateVerdict.canTrade && stateVerdict.state !== "balance_refresh") {
    await recordOrderEvents(
      params.readiness
        .filter((entry) => entry.finalReady)
        .map((entry) => ({
          pair: entry.pair,
          strategyId: entry.strategy,
          status: "ignored" as const,
          stage: "pretrade" as const,
          cycleId,
          environmentCode: params.environmentCode,
          rejectionReason: "trading_blocked",
          reasonDetail: stateVerdict.reason,
          payload: { engineState: stateVerdict.state, driftPct: canonical.driftPct },
        })),
    );
    await runtimeLog({
      level: "error",
      category: "signals",
      eventCode: "provider.trading_blocked",
      message: stateVerdict.reason,
      payload: { providerCode: canonical.providerCode, driftPct: canonical.driftPct, engineState: stateVerdict.state },
    });
    return { created: 0, rejected: 0, frozen: true, openCount: 0, capacity: 0 };
  }

  // Arrêt standard ou arrêt d'urgence : aucune nouvelle détection ni ouverture.
  // Les positions déjà ouvertes continuent d'être supervisées jusqu'à leur TP/SL.
  if (!control.detectionEnabled || !control.ordersEnabled || control.emergencyStopped) {
    await recordOrderEvents(
      params.readiness
        .filter((entry) => entry.finalReady)
        .map((entry) => ({
          pair: entry.pair,
          strategyId: entry.strategy,
          status: "ignored" as const,
          stage: "pretrade" as const,
          cycleId,
          environmentCode: params.environmentCode,
          rejectionReason: "engine_stopped",
          reasonDetail: control.stateReason ?? "Moteur arrêté.",
        })),
    );
    await runtimeLog({
      level: "warn",
      category: "signals",
      eventCode: control.emergencyStopped ? "engine_emergency_stopped" : "engine_stopped",
      message: control.stateReason ?? "Moteur arrêté : aucun nouvel ordre n'est tenté.",
    });
    return { created: 0, rejected: 0, frozen: true, openCount: 0, capacity: 0 };
  }

  const freeze = await evaluateTradeFreeze({
    entryAmountUsd: params.entryAmountUsd,
    ...(params.usableCapitalUsd === undefined ? {} : { usableCapitalUsd: params.usableCapitalUsd }),
  });

  // Mémorise la capacité du cycle pour l'indicateur d'état (LIVE / FREEZE / STOP).
  const { recordEngineCycle } = await import("./engine.server");
  await recordEngineCycle(freeze.capacity);

  // Freeze global : tant que tous les ordres possibles sont en cours, aucun trade n'est tenté.
  if (freeze.frozen) {
    await recordOrderEvents(
      params.readiness
        .filter((entry) => entry.finalReady)
        .map((entry) => ({
          pair: entry.pair,
          strategyId: entry.strategy,
          status: "ignored" as const,
          stage: "pretrade" as const,
          cycleId,
          environmentCode: params.environmentCode,
          rejectionReason: "capacity",
          reasonDetail: freeze.reason ?? "Capacité d'ordres simultanés atteinte.",
          payload: { openCount: freeze.openCount, capacity: freeze.capacity },
        })),
    );
    await runtimeLog({
      level: "warn",
      category: "signals",
      eventCode: "engine_frozen_max_open_positions",
      message: freeze.reason ?? "Freeze actif : capacité d'ordres simultanés atteinte.",
      payload: { openCount: freeze.openCount, capacity: freeze.capacity },
    });
    return { created: 0, rejected: 0, frozen: true, openCount: freeze.openCount, capacity: freeze.capacity };
  }

  const constraints = await getCachedPairs();
  const byPair = new Map(params.indicators.map((i) => [i.pair, i]));
  const configs = await getEnabledStrategies();
  // Règles Binance du provider actif : source unique du sizing pré-trade.
  const rulesByPair = new Map(canonical.rules.map((rule) => [rule.pair, rule]));

  // --- Contraintes de symbole servies par l'ExchangeProvider routé.
  // Ordre de résolution : ExchangeProvider → canonical.rules → cache paires.
  // Sans provider joignable, le sizing retombe exactement sur l'existant.
  const exchangeRulesByPair = new Map<string, import("./providers/types").ExchangeRule>();
  let dataTrace = {
    dataProviderPrimary: lastKnownProviderCode,
    dataProviderFallback: lastKnownProviderCode,
    dataProviderUsed: null as string | null,
    tickerSource: null as string | null,
    depthSource: null as string | null,
    feesSource: null as string | null,
    constraintsSource: "canonical_state" as string | null,
    dataFallbackReason: null as string | null,
  };
  try {
    const providerCtx = await getProviderContext(params.environmentCode);
    const { dataSourceTraceOf } = await import("./providers/exchange-router.server");
    const { constraints: symbolConstraints } = await providerCtx.exchange.getSymbolConstraints();
    for (const rule of symbolConstraints) exchangeRulesByPair.set(rule.pair, rule);
    const trace = dataSourceTraceOf(providerCtx.exchange);
    dataTrace = {
      dataProviderPrimary: providerCtx.dataProviderPrimary,
      dataProviderFallback: providerCtx.dataProviderFallback,
      dataProviderUsed: trace.dataProviderUsed,
      tickerSource: trace.tickerSource,
      depthSource: trace.depthSource,
      feesSource: trace.feesSource,
      constraintsSource: exchangeRulesByPair.size > 0 ? (trace.constraintsSource ?? providerCtx.exchange.code) : "canonical_state",
      dataFallbackReason: trace.dataFallbackReason,
    };
  } catch (error) {
    dataTrace.dataFallbackReason = error instanceof Error ? error.message : "exchange_provider_unavailable";
  }
  /** Contrainte effective d'une paire (exchange d'abord, état canonique ensuite). */
  const ruleFor = (pair: string): import("./providers/types").ExchangeRule | null =>
    exchangeRulesByPair.get(pair) ?? rulesByPair.get(pair) ?? null;
  const dataSourceFields = { ...dataTrace };
  await runtimeLog({
    level: "info",
    category: "market",
    eventCode: "pretrade_data_source",
    message: `Données prétrade servies par ${dataTrace.dataProviderUsed ?? dataTrace.dataProviderPrimary} (contraintes : ${dataTrace.constraintsSource}).`,
    payload: { ...dataSourceFields, symbolConstraints: exchangeRulesByPair.size },
  });
  // Profils Swift : défaut stratégie → JSON paire × stratégie → override DB.
  const dbParamsByKey = new Map(configs.map((c) => [`${c.pair}::${c.strategyId}`, c.params]));
  const profileCache = new Map<string, SwiftProfile>();
  const profileFor = (pair: string, strategy: string): SwiftProfile => {
    const key = `${pair}::${strategy}`;
    const hit = profileCache.get(key);
    if (hit) return hit;
    const resolved = resolveSwiftProfile(pair, strategy, dbParamsByKey.get(key) ?? null);
    profileCache.set(key, resolved);
    return resolved;
  };
  const settlementQuote = canonical.quoteCurrency || "USDC";
  const freeQuote = canonical.freeBalanceUsd;
  const regimeRows = await supabaseAdmin.from("market_regime_cache").select("pair, regime").eq("scope", "pair");
  const regimeByPair = new Map((regimeRows.data ?? []).map((r) => [r.pair, r.regime]));
  const { openPosition } = await import("./positions.server");
  const { notifyRejection, emitNotification } = await import("./notifications.server");
  // Garde-fous globaux : perte journalière et cooldowns par couple crypto/stratégie.
  const { readSupervision, isCooldownActive, startCooldown } = await import("./supervision.server");
  const supervision = await readSupervision();
  if (supervision.dailyLossBreached) {
    await runtimeLog({
      level: "error",
      category: "production",
      eventCode: "engine_daily_loss_guard",
      message: `Seuil de perte journalière atteint (${supervision.dailyRealizedPnlUsd.toFixed(2)} USD) : aucune nouvelle entrée.`,
    });
    return { created: 0, rejected: 0, frozen: true, openCount: freeze.openCount, capacity: freeze.capacity };
  }
  let created = 0;
  let rejected = 0;
  let slots = Math.max(0, freeze.capacity - freeze.openCount);
  // Agrégation : un seul log par cause au lieu d'une cascade de quasi-doublons.
  const businessRejections = new Map<string, string[]>();
  const technicalSkips = new Map<string, string[]>();

  // Quota d'offres déclenchées sur le cycle (garde-fou d'activation contrôlée).
  let offerQuota = MAX_OFFERS_PER_CYCLE;
  let favoredQuota = MAX_FAVORED_OFFERS_PER_CYCLE;
  const consumeOfferQuota = (pair: string) => {
    offerQuota -= 1;
    if (pairTierOf(pair) === "favored") favoredQuota -= 1;
  };
  /** Trace complète (format cockpit) de chaque setup passé en revue Co-pilot. */
  const decisionTraces: string[] = [];
  /**
   * Setups retenus par le Co-pilot en mode "offer" : ils ne sont plus exécutés
   * automatiquement, ils deviennent des recommandations (additif, aucune
   * modification des blocks profitability / confidence / volume / rsi).
   */
  const offerCandidates = new Map<string, CopilotDecision>();

  // --- Gestion du risque par exchange / paire / stratégie (additif).
  // Snapshot d'exposition unique par cycle : positions ouvertes agrégées.
  const openRows = await supabaseAdmin
    .from("positions")
    .select("pair, strategy_id, notional_usd")
    .eq("status", "open");
  const openPositionRows = (openRows.data ?? []) as {
    pair: string;
    strategy_id: string;
    notional_usd: number | null;
  }[];
  const riskExposureFor = (pair: string, strategy: string): RiskExposureSnapshot => {
    let exchangeExposureUsd = 0;
    let pairExposureUsd = 0;
    let strategyExposureUsd = 0;
    let pairOpenPositions = 0;
    let strategyOpenPositions = 0;
    for (const row of openPositionRows) {
      const notional = Number(row.notional_usd ?? 0) || 0;
      exchangeExposureUsd += notional;
      if (row.pair === pair) {
        pairExposureUsd += notional;
        pairOpenPositions += 1;
      }
      if (row.strategy_id === strategy) {
        strategyExposureUsd += notional;
        strategyOpenPositions += 1;
      }
    }
    return {
      exchangeExposureUsd,
      pairExposureUsd,
      strategyExposureUsd,
      exchangeOpenPositions: openPositionRows.length,
      pairOpenPositions,
      strategyOpenPositions,
      dailyRealizedPnlUsd: supervision.dailyRealizedPnlUsd,
    };
  };

  // Réévaluation Co-pilot : un setup filtré uniquement par le RSI, un volume
  // légèrement faible en marché calme ou un écart de rentabilité non
  // significatif est repris avant tout rejet.
  const candidates: ReadinessEntry[] = [];
  const copilotDecisions: string[] = [];
  for (const entry of params.readiness) {
    if (entry.finalReady) {
      candidates.push(entry);
      continue;
    }
    const cachedEntry = byPair.get(entry.pair) ?? null;
    if (!cachedEntry) continue;
    const snapshot = await buildSetupSnapshot({
      entry,
      cached: cachedEntry,
      expectedNetUsd: entry.expectedNetProfitUsd,
      profile: profileFor(entry.pair, entry.strategy),
    });
    // Étape 2-3 : soft validation puis arbitrage final du Co-pilot.
    const decision = copilotArbitrate({
      setup: snapshot,
      blockCodes: [entry.blockingCode ?? "unknown"],
      quotaLeft: offerQuota,
      favoredQuotaLeft: favoredQuota,
      profile: profileFor(entry.pair, entry.strategy),
    });
    decisionTraces.push(formatSetupDecision(buildDecisionTrace(snapshot, decision)));
    // Décision unifiée enrichie de l'arbitrage Co-pilot (statut, raisons).
    const copilotDecision = mergeDecision(entry.decision, {
      stage: "copilot",
      confidence: decision.confidence,
      spreadPercent: Number(snapshot.spreadPercent.toFixed(4)),
      quoteVolume1mUsd: Math.round(snapshot.quoteVolume1mUsd),
      quoteVolume5mUsd: Math.round(snapshot.quoteVolume5mUsd),
      shouldExecute: null,
      ...(decision.offer ? { relax: true, decisionStatus: "soft_block" as const } : {}),
      decisionReasons: [
        {
          code: `copilot_${decision.action}`,
          kind: decision.offer ? ("relax" as const) : ("block" as const),
          source: "copilot" as const,
          label: "Co-pilot AI",
          detail: `${decision.reason} (confiance ${decision.confidence})`,
        },
      ],
    });
    if (!decision.offer) {
      await recordOrderEvent({
        pair: entry.pair,
        strategyId: entry.strategy,
        status: decision.action === "hard_reject" ? "rejected" : "filtered",
        stage: "detection",
        cycleId,
        environmentCode: params.environmentCode,
        rejectionReason: entry.blockingCode ?? "copilot_reject",
        reasonDetail: `Co-pilot (${decision.action}) : ${decision.reason}`,
        expectedNetPnlUsd: entry.expectedNetProfitUsd,
        payload: {
          decisionStage: decision.stage,
          copilotAction: decision.action,
          confidence: decision.confidence,
          rsiState: decision.rsiState,
          rsiDecisionStatus: entry.rsiDecision?.status ?? null,
          decisionStatus: entry.decisionStatus ?? null,
          decisionReasons: entry.decisionReasons?.join(" · ") || null,
          rsiDecisionDetail: entry.rsiDecision?.reasons.map((r) => r.detail).join(" ") || null,
          softPassed: decision.softPassed.join(" · ") || null,
          candidateNotExecuted: decision.candidateNotExecuted ?? false,
          spreadPercent: Number(snapshot.spreadPercent.toFixed(4)),
          quoteVolume1mUsd: Math.round(snapshot.quoteVolume1mUsd),
          quoteVolume5mUsd: Math.round(snapshot.quoteVolume5mUsd),
          ...decisionPayload(copilotDecision),
        },
      });
      continue;
    }
    const verdict = copilotReview({ setup: snapshot, blockCode: entry.blockingCode ?? "unknown" });
    copilotDecisions.push(
      formatDecision(buildDecisionRecord({ setup: snapshot, verdict, engineState: "copilot_corrected" })),
    );
    await recordOrderEvent({
      pair: entry.pair,
      strategyId: entry.strategy,
      status: "detected",
      stage: "detection",
      cycleId,
      environmentCode: params.environmentCode,
      reasonDetail: `Co-pilot AI (offre) : ${decision.reason}`,
      expectedNetPnlUsd: entry.expectedNetProfitUsd,
      payload: {
        copilot: true,
        decisionStage: decision.stage,
        copilotAction: decision.action,
        corrections: decision.corrections.join(" · ") || null,
        confidence: decision.confidence,
        softPassed: decision.softPassed.join(" · ") || null,
        candidateNotExecuted: decision.candidateNotExecuted ?? false,
        tier: verdict.tier,
        rsiState: verdict.rsiState,
        rsiDecisionStatus: entry.rsiDecision?.status ?? null,
        decisionStatus: entry.decisionStatus ?? null,
        decisionReasons: entry.decisionReasons?.join(" · ") || null,
        rsiDecisionDetail: entry.rsiDecision?.reasons.map((r) => r.detail).join(" ") || null,
        quoteVolume1mUsd: Math.round(snapshot.quoteVolume1mUsd),
        quoteVolume5mUsd: Math.round(snapshot.quoteVolume5mUsd),
        originalBlock: entry.blockingCode ?? "unknown",
        ...decisionPayload(copilotDecision),
      },
    });
    candidates.push(entry);
    offerCandidates.set(`${entry.pair}:${entry.strategy}`, decision);
    consumeOfferQuota(entry.pair);
    engineState = "copilot_corrected";
  }
  if (copilotDecisions.length > 0) {
    await runtimeLog({
      level: "info",
      category: "signals",
      eventCode: "copilot_setup_recovered",
      message: `${copilotDecisions.length} setup(s) réévalué(s) et maintenu(s) par le Co-pilot AI.`,
      payload: { decisions: copilotDecisions },
    });
  }
  if (decisionTraces.length > 0) {
    await runtimeLog({
      level: "info",
      category: "signals",
      eventCode: "copilot_decision_trace",
      message: `${decisionTraces.length} setup(s) arbitré(s) par le Co-pilot (detected → soft validation → copilot review → offre/rejet).`,
      payload: { decisions: decisionTraces },
    });
  }

  for (const entry of candidates) {
    const cooldownUntil = await isCooldownActive(entry.pair, entry.strategy);
    if (cooldownUntil) {
      technicalSkips.set("cooldown_active", [
        ...(technicalSkips.get("cooldown_active") ?? []),
        `${entry.pair}/${entry.strategy}`,
      ]);
      continue;
    }
    if (slots <= 0) {
      await recordOrderEvent({
        pair: entry.pair,
        strategyId: entry.strategy,
        status: "ignored",
        stage: "pretrade",
        cycleId,
        environmentCode: params.environmentCode,
        rejectionReason: "capacity",
        reasonDetail: `Capacité de ${freeze.capacity} ordres simultanés atteinte pendant le cycle.`,
      });
      await runtimeLog({
        level: "warn",
        category: "signals",
        eventCode: "engine_frozen_max_open_positions",
        message: `Freeze actif : capacité de ${freeze.capacity} ordres simultanés atteinte pendant le cycle.`,
        payload: { capacity: freeze.capacity },
      });
      break;
    }
    const cached = byPair.get(entry.pair);
    const pairConstraints = constraints.find((c) => c.pair === entry.pair) ?? null;

    // --- Sizing pré-trade : notionnel réellement envoyable (plafonné au solde
    // Spot réel), calculé AVANT les filtres de liquidité pour que ceux-ci
    // travaillent sur la vraie taille d'ordre.
    const outcome = preTradeCheckFailure({
      entry,
      cached: cached ?? null,
      constraints: pairConstraints,
      entryAmountUsd: params.entryAmountUsd,
      rule: ruleFor(entry.pair),
      settlementQuote,
      freeQuote,
      profile: profileFor(entry.pair, entry.strategy),
    });
    const sentNotional = outcome.notionalUsd > 0 ? outcome.notionalUsd : params.entryAmountUsd;
    // Notionnel réellement exécuté : peut être réduit par le bloc volume
    // (zone 50-80 % du seuil) avant l'ouverture de la position simulée.
    let executionNotional = sentNotional;
    let volumeSizeReduction = 1;
    let volumeZoneStatus: string | null = null;
    let volumeZoneRatio: number | null = null;
    const balancePayload = {
      freeBalanceUsd: Number(freeQuote.toFixed(2)),
      // Provider ayant servi les données prétrade (additif, jamais bloquant).
      ...dataSourceFields,
      enabledBalanceUsd: Number((params.usableCapitalUsd ?? freeQuote).toFixed(2)),
      requestedNotionalUsd: outcome.requestedNotionalUsd,
      sentNotionalUsd: sentNotional,
      adjustments: outcome.adjustments.join(" · ") || null,
      // Conformité aux contraintes de symbole (additif, jamais bloquant ici).
      constraintStatus: outcome.constraint?.constraintStatus ?? null,
      constraintCode: outcome.constraint?.constraintCode ?? null,
      constraintAdjustments: outcome.constraint?.constraintAdjustments.join(" · ") || null,
      normalizedPrice: outcome.constraint?.normalizedPrice ?? null,
      normalizedQuantity: outcome.constraint?.normalizedQuantity ?? null,
      normalizedNotionalUsd: outcome.constraint?.normalizedNotionalUsd ?? null,
      tickSize: outcome.constraint?.tickSize ?? null,
      stepSize: outcome.constraint?.stepSize ?? null,
      minQty: outcome.constraint?.minQty ?? null,
      minNotional: outcome.constraint?.minNotional ?? null,
    };
    // Champs additifs injectés dans chaque décision journalisée du cycle.
    const constraintTraceFields = outcome.constraint
      ? {
          constraintStatus: outcome.constraint.constraintStatus,
          constraintCode: outcome.constraint.constraintCode,
          constraintAdjustments: outcome.constraint.constraintAdjustments,
          normalizedPrice: outcome.constraint.normalizedPrice,
          normalizedQuantity: outcome.constraint.normalizedQuantity,
          normalizedNotionalUsd: outcome.constraint.normalizedNotionalUsd,
          tickSize: outcome.constraint.tickSize,
          stepSize: outcome.constraint.stepSize,
          minQty: outcome.constraint.minQty,
          minNotional: outcome.constraint.minNotional,
        }
      : {};

    // --- Limites de risque par exchange / paire / stratégie.
    // Politique : on réduit la taille à la marge restante ; on ne rejette que
    // si le drawdown du jour est atteint, si le compteur de positions est
    // saturé, ou si la marge restante passe sous le notionnel minimum.
    const riskMinNotional =
      ruleFor(entry.pair)?.minNotional ?? pairConstraints?.minOrderAmount ?? DEFAULT_MIN_NOTIONAL_USD;
    const riskLimits = resolveRiskLimits({
      providerCode: lastKnownProviderCode,
      pair: entry.pair,
      strategy: entry.strategy,
    });
    const riskVerdict = evaluateRiskLimits({
      limits: riskLimits,
      requestedNotionalUsd: sentNotional,
      minNotionalUsd: riskMinNotional,
      exposure: riskExposureFor(entry.pair, entry.strategy),
    });
    const riskDecisionFields = {
      riskStatus: riskVerdict.status,
      riskCode: riskVerdict.riskCode,
      riskScope: riskLimits.source,
      riskAllowedNotionalUsd: riskVerdict.allowedNotionalUsd,
      riskMaxBudgetUsd: riskLimits.maxBudgetUsd ?? null,
      riskMaxExposureUsd: riskLimits.maxExposureUsd ?? null,
      riskExchangeExposureUsd: riskVerdict.exposure.exchangeExposureUsd,
      riskPairExposureUsd: riskVerdict.exposure.pairExposureUsd,
      riskStrategyExposureUsd: riskVerdict.exposure.strategyExposureUsd,
      riskDailyRealizedPnlUsd: riskVerdict.exposure.dailyRealizedPnlUsd,
      riskReasons: riskVerdict.reasons,
    };
    // Bag additif propagé dans chaque décision journalisée du cycle :
    // contraintes de symbole, limites de risque et provider de données.
    const constraintDecisionFields = { ...constraintTraceFields, ...riskDecisionFields, ...dataSourceFields };
    if (riskVerdict.status === "rejected") {
      rejected += 1;
      businessRejections.set(riskVerdict.riskCode ?? "risk_limit_blocked", [
        ...(businessRejections.get(riskVerdict.riskCode ?? "risk_limit_blocked") ?? []),
        `${entry.pair}/${entry.strategy}`,
      ]);
      await recordOrderEvent({
        pair: entry.pair,
        strategyId: entry.strategy,
        status: "rejected",
        stage: "pretrade",
        cycleId,
        environmentCode: params.environmentCode,
        rejectionReason: riskVerdict.riskCode ?? "risk_limit_blocked",
        reasonDetail: riskVerdict.reasons.join(" "),
        payload: {
          providerCode: lastKnownProviderCode,
          ...dataSourceFields,
          ...riskDecisionFields,
          riskReasons: riskVerdict.reasons.join(" · "),
        },
      });
      continue;
    }
    const riskAllowedNotional = riskVerdict.allowedNotionalUsd;
    if (riskVerdict.status === "reduced") {
      executionNotional = Math.min(executionNotional, riskAllowedNotional);
    }

    // --- Filtres de liquidité Binance par paire (config JSON prioritaire).
    const liquidityConfig = liquidityForPair(entry.pair);
    if (liquidityConfig.enabled && cached) {
      const [c1m, c5m, orderbook] = await Promise.all([
        getCachedCandles(entry.pair, "1m"),
        getCachedCandles(entry.pair, "5m"),
        getCachedOrderbook(entry.pair),
      ]);
      const price = cached.indicators.lastPrice;
      const volume1m = quoteVolumeOf(c1m, 1);
      const volume5m = c1m.length >= 5 ? quoteVolumeOf(c1m, 5) : quoteVolumeOf(c5m, 1);
      // Seuils pair-aware : base configurée ajustée par la volatilité intraday
      // et le percentile des volumes récents (aucun appel API supplémentaire).
      const dynamics = liquidityDynamicsForPair(entry.pair);
      const recentVolumes = c1m
        .slice(-dynamics.percentileLookback)
        .map((candle) => candle.c * candle.v)
        .filter((v) => Number.isFinite(v) && v > 0);
      const thresholds = resolveDynamicLiquidity({
        pair: entry.pair,
        config: liquidityConfig,
        dynamics,
        context: {
          atr5mPercent: cached.constants.currentAtr5mPercent,
          atr15mPercent: cached.constants.currentAtr15mPercent,
          recentQuoteVolumes1mUsd: recentVolumes,
        },
      });
      const verdict = evaluateLiquidity({
        config: liquidityConfig,
        pair: entry.pair,
        thresholds,
        orderNotionalUsd: sentNotional,
        snapshot: {
          spreadPercent: orderbook?.spreadPercent ?? cached.constants.currentSpreadPercent,
          quoteVolume1mUsd: volume1m,
          quoteVolume5mUsd: volume5m,
          // Les profondeurs du carnet sont exprimées en quantité base :
          // conversion en devise de règlement avec le dernier prix.
          bidDepthUsd: (orderbook?.bidDepthTopN ?? 0) * price,
          askDepthUsd: (orderbook?.askDepthTopN ?? 0) * price,
        },
      });
      if (!verdict.ok) {
        // Décision unifiée enrichie des contextes volume / profondeur réels.
        const liquidityDecision = applyLiquidity(entry.decision, verdict);
        // Soft validation puis arbitrage final : un filtre de liquidité non
        // critique ne rejette plus directement le setup détecté.
        const snapshot = await buildSetupSnapshot({
          entry,
          cached,
          expectedNetUsd: entry.expectedNetProfitUsd,
          profile: profileFor(entry.pair, entry.strategy),
          bidDepthUsd: verdict.metrics.bidDepthUsd,
          askDepthUsd: verdict.metrics.askDepthUsd,
          relativeVolume: verdict.metrics.relativeVolume,
          spreadPercent: verdict.metrics.spreadPercent,
        });
        const copilot = copilotArbitrate({
          setup: snapshot,
          blockCodes: [verdict.code ?? "unknown"],
          quotaLeft: offerQuota,
          favoredQuotaLeft: favoredQuota,
          profile: profileFor(entry.pair, entry.strategy),
        });
        decisionTraces.push(formatSetupDecision(buildDecisionTrace(snapshot, copilot)));
        if (copilot.offer) {
          // Bloc volume — zone grise : la taille de position est réduite au
          // lieu d'être rejetée. La taille réduite reste soumise au notionnel
          // minimum de la paire.
          if (typeof copilot.sizeReductionFactor === "number" && copilot.sizeReductionFactor < 1) {
            const minNotional =
              ruleFor(entry.pair)?.minNotional ?? pairConstraints?.minOrderAmount ?? DEFAULT_MIN_NOTIONAL_USD;
            const reduced = Number((sentNotional * copilot.sizeReductionFactor).toFixed(2));
            if (reduced >= minNotional) {
              executionNotional = Math.min(reduced, riskAllowedNotional);
            } else if (sentNotional >= minNotional) {
              executionNotional = Math.min(Number(minNotional.toFixed(2)), riskAllowedNotional);
            } else {
              // Taille réduite non finançable : jamais d'exécution surdimensionnée.
              await recordOrderEvent({
                pair: entry.pair,
                strategyId: entry.strategy,
                status: "rejected",
                stage: "pretrade",
                cycleId,
                environmentCode: params.environmentCode,
                rejectionReason: "volume_reduced_below_min_notional",
                reasonDetail: `${copilot.volumeZoneReason ?? "Volume en zone réduite"} Taille réduite ${reduced} USD < notionnel minimum ${minNotional} USD : offre abandonnée.`,
                entryPrice: price,
                notionalUsd: reduced,
                expectedNetPnlUsd: entry.expectedNetProfitUsd,
                payload: {
                  ...balancePayload,
                  copilotAction: "soft_pass_reject",
                  decisionStage: copilot.stage,
                  confidence: copilot.confidence,
                  softPassed: copilot.softPassed.join(" · ") || null,
                  volumeStatus: copilot.volumeStatus ?? null,
                  volumeRatio: copilot.volumeRatio ?? null,
                  sizeReductionFactor: copilot.sizeReductionFactor,
                  volumeAdjustedNotionalUsd: reduced,
                  ...decisionPayload(
                    mergeDecision(liquidityDecision, {
                      stage: "pretrade",
                      confidence: copilot.confidence,
                      notionalUsd: reduced,
                      spreadPercent: Number(verdict.metrics.spreadPercent.toFixed(4)),
                      quoteVolume1mUsd: Math.round(verdict.metrics.quoteVolume1mUsd),
                      quoteVolume5mUsd: Math.round(verdict.metrics.quoteVolume5mUsd),
                      relativeVolume: verdict.metrics.relativeVolume,
                      bidDepthUsd: Math.round(verdict.metrics.bidDepthUsd),
                      askDepthUsd: Math.round(verdict.metrics.askDepthUsd),
                      shouldExecute: null,
                      ...constraintDecisionFields,
                    }),
                  ),
                },
              });
              businessRejections.set("volume_reduced_below_min_notional", [
                ...(businessRejections.get("volume_reduced_below_min_notional") ?? []),
                `${entry.pair}:${entry.strategy}`,
              ]);
              rejected += 1;
              continue;
            }
            volumeSizeReduction = copilot.sizeReductionFactor;
            volumeZoneStatus = copilot.volumeStatus ?? null;
            volumeZoneRatio = copilot.volumeRatio ?? null;
          }
          engineState = "copilot_corrected";
          consumeOfferQuota(entry.pair);
          offerCandidates.set(`${entry.pair}:${entry.strategy}`, copilot);
          await recordOrderEvent({
            pair: entry.pair,
            strategyId: entry.strategy,
            status: "detected",
            stage: "pretrade",
            cycleId,
            environmentCode: params.environmentCode,
            reasonDetail: `Co-pilot AI (offre) : ${copilot.reason}`,
            entryPrice: price,
            notionalUsd: executionNotional,
            expectedNetPnlUsd: entry.expectedNetProfitUsd,
            payload: {
              copilot: true,
              decisionStage: copilot.stage,
              copilotAction: copilot.action,
              softPassed: copilot.softPassed.join(" · ") || null,
              candidateNotExecuted: copilot.candidateNotExecuted ?? false,
              corrections: copilot.corrections.join(" · ") || null,
              confidence: copilot.confidence,
              rsiState: copilot.rsiState,
              volumeStatus: copilot.volumeStatus ?? null,
              volumeRatio: copilot.volumeRatio ?? null,
              sizeReductionFactor: copilot.sizeReductionFactor ?? null,
              volumeAdjustedNotionalUsd: executionNotional,
              volumeZoneReason: copilot.volumeZoneReason ?? null,
              originalBlock: verdict.code ?? "unknown",
              spreadPercent: Number(verdict.metrics.spreadPercent.toFixed(4)),
              bidDepthUsd: Math.round(verdict.metrics.bidDepthUsd),
              askDepthUsd: Math.round(verdict.metrics.askDepthUsd),
              quoteVolume1mUsd: Math.round(verdict.metrics.quoteVolume1mUsd),
              quoteVolume5mUsd: Math.round(verdict.metrics.quoteVolume5mUsd),
              volumeContext: verdict.volumeContext.reason,
              depthContext: verdict.depthContext.reason,
              ...decisionPayload(
                mergeDecision(liquidityDecision, {
                  stage: "pretrade",
                  relax: true,
                  decisionStatus: "soft_block",
                  confidence: copilot.confidence,
                  notionalUsd: executionNotional,
                  spreadPercent: Number(verdict.metrics.spreadPercent.toFixed(4)),
                  quoteVolume1mUsd: Math.round(verdict.metrics.quoteVolume1mUsd),
                  quoteVolume5mUsd: Math.round(verdict.metrics.quoteVolume5mUsd),
                  relativeVolume: verdict.metrics.relativeVolume,
                  bidDepthUsd: Math.round(verdict.metrics.bidDepthUsd),
                  askDepthUsd: Math.round(verdict.metrics.askDepthUsd),
                  shouldExecute: null,
                  ...constraintDecisionFields,
                  ...(copilot.volumeStatus
                    ? {
                        volumeStatus: copilot.volumeStatus,
                        volumeRatio: copilot.volumeRatio ?? 0,
                        sizeReductionFactor: copilot.sizeReductionFactor ?? 1,
                        volumeAdjustedNotionalUsd: executionNotional,
                      }
                    : {}),
                  decisionReasons: [
                    {
                      code: `copilot_${copilot.action}`,
                      kind: "relax",
                      source: "copilot",
                      label: "Co-pilot AI",
                      detail: `${copilot.reason} (confiance ${copilot.confidence})`,
                    },
                  ],
                }),
              ),
            },
          });
        } else {
        await recordOrderEvent({
          pair: entry.pair,
          strategyId: entry.strategy,
          status: copilot.action === "hard_reject" ? "rejected" : "filtered",
          stage: "pretrade",
          cycleId,
          environmentCode: params.environmentCode,
          rejectionReason: verdict.code,
          reasonDetail: `${verdict.detail} · Co-pilot (${copilot.action}) : ${copilot.reason}`,
          entryPrice: price,
          notionalUsd: sentNotional,
          expectedNetPnlUsd: entry.expectedNetProfitUsd,
          payload: {
            ...balancePayload,
            confidence: copilot.confidence,
            rsiState: copilot.rsiState,
            copilotAction: copilot.action,
            decisionStage: copilot.stage,
            softPassed: copilot.softPassed.join(" · ") || null,
            candidateNotExecuted: copilot.candidateNotExecuted ?? false,
            volumeStatus: copilot.volumeStatus ?? null,
            volumeRatio: copilot.volumeRatio ?? null,
            sizeReductionFactor: copilot.sizeReductionFactor ?? null,
            quoteVolume1mUsd: Math.round(verdict.metrics.quoteVolume1mUsd),
            minQuoteVolume1mUsd: liquidityConfig.minQuoteVolume1mUsd,
            quoteVolume5mUsd: Math.round(verdict.metrics.quoteVolume5mUsd),
            minQuoteVolume5mUsd: liquidityConfig.minQuoteVolume5mUsd,
            relativeVolume: verdict.metrics.relativeVolume,
            minRelativeVolume: liquidityConfig.minRelativeVolume1mVs5m,
            bidDepthUsd: Math.round(verdict.metrics.bidDepthUsd),
            askDepthUsd: Math.round(verdict.metrics.askDepthUsd),
            minBidAskDepthUsd: liquidityConfig.minBidAskDepthUsd,
            spreadPercent: Number(verdict.metrics.spreadPercent.toFixed(4)),
            maxSpreadPct: liquidityConfig.maxSpreadPct,
            volumeContext: verdict.volumeContext.reason,
            depthContext: verdict.depthContext.reason,
            liquidityMode: verdict.volumeContext.mode,
            effectiveMinQuoteVolume1mUsd: verdict.volumeContext.effectiveMinQuoteVolume1mUsd,
            effectiveMinQuoteVolume5mUsd: verdict.volumeContext.effectiveMinQuoteVolume5mUsd,
            effectiveMinRelativeVolume: verdict.volumeContext.effectiveMinRelativeVolume,
            effectiveMinBidAskDepthUsd: verdict.depthContext.effectiveMinDepthUsd,
            volumeFactorApplied: verdict.volumeContext.appliedFactor,
            depthFactorApplied: verdict.depthContext.appliedFactor,
            volatilityFactor: verdict.volumeContext.volatilityFactor,
            ...decisionPayload(
              mergeDecision(liquidityDecision, {
                confidence: copilot.confidence,
                notionalUsd: sentNotional,
                spreadPercent: Number(verdict.metrics.spreadPercent.toFixed(4)),
                quoteVolume1mUsd: Math.round(verdict.metrics.quoteVolume1mUsd),
                quoteVolume5mUsd: Math.round(verdict.metrics.quoteVolume5mUsd),
                relativeVolume: verdict.metrics.relativeVolume,
                bidDepthUsd: Math.round(verdict.metrics.bidDepthUsd),
                askDepthUsd: Math.round(verdict.metrics.askDepthUsd),
                shouldExecute: null,
                ...constraintDecisionFields,
                decisionReasons: [
                  {
                    code: `copilot_${copilot.action}`,
                    kind: "block",
                    source: "copilot",
                    label: "Co-pilot AI",
                    detail: `${copilot.reason} (confiance ${copilot.confidence})`,
                  },
                ],
              }),
            ),
          },
        });
        businessRejections.set(verdict.code!, [
          ...(businessRejections.get(verdict.code!) ?? []),
          `${entry.pair}:${entry.strategy}`,
        ]);
        rejected += 1;
        continue;
        }
      }
    }

    const failure = outcome.failure;
    if (failure) {
      // La rentabilité minimale ne bloque que si l'écart est significatif :
      // le Co-pilot réévalue avant rejet.
      if (failure.reason === "profitability_block") {
        const snapshot = await buildSetupSnapshot({
          entry,
          cached: cached ?? null,
          expectedNetUsd: entry.expectedNetProfitUsd * (outcome.requestedNotionalUsd > 0 ? sentNotional / outcome.requestedNotionalUsd : 1),
          profile: profileFor(entry.pair, entry.strategy),
        });
        const copilot = copilotArbitrate({
          setup: snapshot,
          blockCodes: ["profitability_block"],
          quotaLeft: offerQuota,
          favoredQuotaLeft: favoredQuota,
          profile: profileFor(entry.pair, entry.strategy),
        });
        decisionTraces.push(formatSetupDecision(buildDecisionTrace(snapshot, copilot)));
        if (copilot.offer) {
          engineState = "copilot_corrected";
          consumeOfferQuota(entry.pair);
          offerCandidates.set(`${entry.pair}:${entry.strategy}`, copilot);
          await recordOrderEvent({
            pair: entry.pair,
            strategyId: entry.strategy,
            status: "detected",
            stage: "pretrade",
            cycleId,
            environmentCode: params.environmentCode,
            reasonDetail: `Co-pilot AI (offre) : ${copilot.reason}`,
            notionalUsd: sentNotional,
            expectedNetPnlUsd: snapshot.expectedNetUsd,
            payload: {
              ...balancePayload,
              copilot: true,
              decisionStage: copilot.stage,
              copilotAction: copilot.action,
              softPassed: copilot.softPassed.join(" · ") || null,
              candidateNotExecuted: copilot.candidateNotExecuted ?? false,
              confidence: copilot.confidence,
              rsiState: copilot.rsiState,
              corrections: copilot.corrections.join(" · ") || null,
            },
          });
          outcome.failure = null;
        }
      }
    }
    if (outcome.failure) {
      const failed = outcome.failure;
      // Journalisation systématique du filtrage : aucun ordre filtré ne
      // disparaît silencieusement, même pour une cause purement technique.
      await recordOrderEvent({
        pair: entry.pair,
        strategyId: entry.strategy,
        status: failed.technical ? "filtered" : "rejected",
        stage: "pretrade",
        cycleId,
        environmentCode: params.environmentCode,
        rejectionReason: failed.reason,
        reasonDetail: failed.detail ?? failed.reason,
        expectedNetPnlUsd: entry.expectedNetProfitUsd,
        ...(cached ? { entryPrice: cached.indicators.lastPrice } : {}),
        notionalUsd: sentNotional,
        payload: balancePayload,
      });
      // Les causes techniques (données invalides, non finançable) ne sont PAS
      // comptées comme des rejets de trading : elles restent du diagnostic.
      const bucket = failed.technical ? technicalSkips : businessRejections;
      bucket.set(failed.reason, [...(bucket.get(failed.reason) ?? []), `${entry.pair}:${entry.strategy}`]);
      if (!failed.technical) {
        rejected += 1;
        await notifyRejection({ pair: entry.pair, strategy: entry.strategy, reason: failed.reason });
      }
      continue;
    }

    const constants = cached!.constants;
    const swiftProfile = profileFor(entry.pair, entry.strategy);
    // Taille réellement exécutée : réduite si le bloc volume est en zone grise.
    const grossEntry = executionNotional;
    const grossExit = grossEntry * (1 + entry.expectedNetProfitUsd / Math.max(grossEntry, 1));
    // Coûts par paire : frais, spread réel et slippage modélisé sur la
    // profondeur effective du carnet (et non un taux fixe).
    const costBook = await getCachedOrderbook(entry.pair);
    const costPrice = cached!.indicators.lastPrice;
    const costDepthUsd = Math.min((costBook?.bidDepthTopN ?? 0) * costPrice, (costBook?.askDepthTopN ?? 0) * costPrice);
    const costs = estimateTradeCosts({
      notionalUsd: grossEntry,
      exitNotionalUsd: grossExit,
      spreadPercent: costBook?.spreadPercent ?? constants.currentSpreadPercent,
      depthUsd: costDepthUsd,
      feeRate: params.feeRate,
      profile: swiftProfile,
      costModel: lastKnownCostModel,
      profileDefaults: PROFILE_COST_BASELINE,
    });
    const entryFee = costs.entryFeeUsd;
    const exitFee = costs.exitFeeUsd;
    const spreadCost = costs.spreadCostUsd;
    const slippageCost = costs.slippageUsd;
    const pnlGross = costs.expectedGrossPnlUsd;
    const pnlNet = costs.expectedNetPnlUsd;
    // Décomposition explicite exposée dans tous les objets de décision.
    const costBreakdown = {
      expectedGrossPnlUsd: costs.expectedGrossPnlUsd,
      expectedFeesUsd: costs.expectedFeesUsd,
      expectedSlippageUsd: costs.expectedSlippageUsd,
      expectedSpreadUsd: costs.expectedSpreadUsd,
      expectedNetPnlUsd: costs.expectedNetPnlUsd,
      makerFeeRate: swiftProfile.makerFeeRate,
      takerFeeRate: swiftProfile.takerFeeRate,
      minSlippagePct: swiftProfile.minSlippagePct,
      entryFeeRate: costs.applied.entryFeeRate,
      exitFeeRate: costs.applied.exitFeeRate,
      feeRateSource: costs.applied.feeRateSource,
      ...costModelTrace(lastKnownCostModel),
    };

    await supabaseAdmin.from("simulation_runs").insert({
      triggered_by: params.actorUserId ?? null,
      strategy_code: entry.strategy,
      pair_code: entry.pair,
      environment_code: params.environmentCode,
      input_json: {
        entryAmountUsd: grossEntry,
        feeRate: params.feeRate,
        spreadPercent: costBook?.spreadPercent ?? constants.currentSpreadPercent,
        slippagePct: costs.slippagePct,
        depthUsagePct: costs.depthUsagePct,
        profileKey: swiftProfile.key,
        profileSource: swiftProfile.source,
        makerFeeRate: swiftProfile.makerFeeRate,
        takerFeeRate: swiftProfile.takerFeeRate,
        minSlippagePct: swiftProfile.minSlippagePct,
        entryExecution: costs.applied.entryExecution,
        exitExecution: costs.applied.exitExecution,
        triggerSource: activeTriggerSource(),
        providerCode: lastKnownProviderCode,
      } as never,
      result_json: {
        pnlGross: Number(pnlGross.toFixed(4)),
        pnlNet: Number(pnlNet.toFixed(4)),
        expectedNetProfitUsd: entry.expectedNetProfitUsd,
        ...costBreakdown,
        costs,
      } as never,
    });

    created += 1;

    // Trace de décision au format cockpit : paire, stratégie, confiance,
    // volumes 1m/5m, état RSI, net attendu, raison et état du moteur.
    const acceptedSnapshot = await buildSetupSnapshot({
      entry,
      cached: cached ?? null,
      expectedNetUsd: Number(pnlNet.toFixed(4)),
      profile: profileFor(entry.pair, entry.strategy),
    });
    const acceptedVerdict = copilotReview({ setup: acceptedSnapshot, blockCode: null });
    // Mode "offer" : le setup a été récupéré par le Co-pilot en soft-pass. Il
    // devient une RECOMMANDATION et n'ouvre plus de position automatiquement.
    // L'exécution automatique reste possible uniquement via le profil de risque
    // "mode auto favored" (désactivé par défaut).
    const offerDecision = offerCandidates.get(`${entry.pair}:${entry.strategy}`);
    if (offerDecision) {
      const offerConfig = configs.find((c) => c.pair === entry.pair && c.strategyId === entry.strategy);
      const offerTpPercent = Number(offerConfig?.params["tpPercent"] ?? 1);
      const offerSlPercent = Number(offerConfig?.params["slPercent"] ?? 0.6);
      const offerEntryPrice = cached!.indicators.lastPrice;
      const { resolveConfidenceThreshold } = await import("./domain/confidence-threshold");
      const requiredConfidence = resolveConfidenceThreshold(entry.pair, entry.strategy, {
        profileThreshold: profileFor(entry.pair, entry.strategy)?.offerMinConfidence,
      }).value;
      const { shouldAutoExecuteOffer } = await import("./domain/copilot-offer");
      const { createPendingOffer, resolveAutoFavoredProfile, countAutoExecutionsLastHour } = await import(
        "./copilot-offers.server"
      );
      const autoProfile = await resolveAutoFavoredProfile();
      const autoVerdict = shouldAutoExecuteOffer({
        profile: autoProfile,
        tier: offerDecision.tier,
        confidence: offerDecision.confidence,
        requiredConfidence,
        notionalUsd: grossEntry,
        executionsLastHour: autoProfile.enabled ? await countAutoExecutionsLastHour() : 0,
      });
      if (!autoVerdict.execute) {
        await createPendingOffer({
          pair: entry.pair,
          strategy: entry.strategy,
          regime: regimeByPair.get(entry.pair) ?? "NEUTRAL",
          cycleId,
          environmentCode: params.environmentCode,
          expectedNetPnlUsd: pnlNet,
          confidence: offerDecision.confidence,
          requiredConfidence,
          softPassed: offerDecision.softPassed,
          copilotReason: offerDecision.reason,
          entryPrice: offerEntryPrice,
          notionalUsd: grossEntry,
          sizeReductionFactor: offerDecision.sizeReductionFactor ?? 1,
          decisionPayload: {
            takeProfit: offerEntryPrice * (1 + offerTpPercent / 100),
            stopLoss: offerEntryPrice * (1 - offerSlPercent / 100),
            tier: offerDecision.tier,
            rsiState: offerDecision.rsiState,
            volumeStatus: offerDecision.volumeStatus ?? null,
            volumeRatio: offerDecision.volumeRatio ?? null,
            copilotAction: offerDecision.action,
          },
          autoModeEvaluation: { code: autoVerdict.code, reason: autoVerdict.reason },
        });
        await recordOrderEvent({
          pair: entry.pair,
          strategyId: entry.strategy,
          status: "filtered",
          stage: "execution",
          cycleId,
          environmentCode: params.environmentCode,
          rejectionReason: "copilot_offer_pending_user_decision",
          reasonDetail: `Recommandation Co-pilot en attente de décision. ${autoVerdict.reason}`,
          entryPrice: offerEntryPrice,
          notionalUsd: grossEntry,
          expectedNetPnlUsd: Number(pnlNet.toFixed(4)),
          confidence: offerDecision.confidence,
          regime: regimeByPair.get(entry.pair) ?? "NEUTRAL",
          payload: {
            copilot: true,
            copilotAction: offerDecision.action,
            decisionStatus: "offer",
            softPassed: offerDecision.softPassed.join(" · ") || null,
            requiredConfidence,
            autoFavoredMode: autoVerdict.code,
            ...decisionPayload(
              mergeDecision(entry.decision, {
                stage: "execution",
                regime: regimeByPair.get(entry.pair) ?? "NEUTRAL",
                expectedNetPnlUsd: Number(pnlNet.toFixed(4)),
                expectedGrossPnlUsd: Number(pnlGross.toFixed(4)),
                expectedFeesUsd: Number(costs.expectedFeesUsd.toFixed(4)),
                expectedSlippageUsd: Number(costs.expectedSlippageUsd.toFixed(4)),
                expectedSpreadUsd: Number(costs.expectedSpreadUsd.toFixed(4)),
                confidence: offerDecision.confidence,
                confidenceThreshold: requiredConfidence,
                notionalUsd: grossEntry,
                spreadPercent: Number((costBook?.spreadPercent ?? constants.currentSpreadPercent).toFixed(4)),
                bidDepthUsd: Math.round((costBook?.bidDepthTopN ?? 0) * costPrice),
                askDepthUsd: Math.round((costBook?.askDepthTopN ?? 0) * costPrice),
                ...(offerDecision.volumeStatus
                  ? {
                      volumeStatus: offerDecision.volumeStatus,
                      volumeRatio: offerDecision.volumeRatio ?? 0,
                      sizeReductionFactor: offerDecision.sizeReductionFactor ?? 1,
                    }
                  : {}),
                shouldExecute: null,
                ...constraintDecisionFields,
                decisionReasons: [
                  {
                    code: "copilot_offer_pending_user_decision",
                    kind: "context",
                    source: "copilot",
                    label: "Recommandation Co-pilot",
                    detail: `${offerDecision.reason} (confiance ${offerDecision.confidence} / seuil ${requiredConfidence})`,
                  },
                ],
              }),
            ),
          },
        });
        continue;
      }
    }

    await runtimeLog({
      level: "info",
      category: "signals",
      eventCode: "engine_decision_accepted",
      message: formatDecision(
        buildDecisionRecord({ setup: acceptedSnapshot, verdict: acceptedVerdict, engineState }),
      ),
      payload: {
        pair: entry.pair,
        strategy: entry.strategy,
        confidence: acceptedVerdict.confidence,
        rsiState: rsiStateOf(acceptedSnapshot.rsi),
        quoteVolume1mUsd: Math.round(acceptedSnapshot.quoteVolume1mUsd),
        quoteVolume5mUsd: Math.round(acceptedSnapshot.quoteVolume5mUsd),
        expectedNetUsd: Number(pnlNet.toFixed(4)),
        engineState,
      },
    });

    await recordOrderEvent({
      pair: entry.pair,
      strategyId: entry.strategy,
      status: "simulated",
      stage: "execution",
      cycleId,
      environmentCode: params.environmentCode,
      entryPrice: cached!.indicators.lastPrice,
      notionalUsd: grossEntry,
      expectedNetPnlUsd: Number(pnlNet.toFixed(4)),
      regime: regimeByPair.get(entry.pair) ?? "NEUTRAL",
      unique: true,
      payload: {
        pnlGross: Number(pnlGross.toFixed(4)),
        triggerSource: activeTriggerSource(),
        providerCode: lastKnownProviderCode,
        profileKey: swiftProfile.key,
        profileSource: swiftProfile.source,
        slippagePct: costs.slippagePct,
        depthUsagePct: costs.depthUsagePct,
        totalCostUsd: costs.totalCostUsd,
        ...costBreakdown,
        confidence: acceptedVerdict.confidence,
        rsiState: acceptedVerdict.rsiState,
        quoteVolume1mUsd: Math.round(acceptedSnapshot.quoteVolume1mUsd),
        quoteVolume5mUsd: Math.round(acceptedSnapshot.quoteVolume5mUsd),
        engineState,
      },
    });

    // Ouverture de la position simulée conforme aux contraintes provider.
    const config = configs.find((c) => c.pair === entry.pair && c.strategyId === entry.strategy);
    const tpPercent = Number(config?.params["tpPercent"] ?? 1);
    const slPercent = Number(config?.params["slPercent"] ?? 0.6);
    const entryPrice = cached!.indicators.lastPrice;
    const tpPrice = entryPrice * (1 + tpPercent / 100);
    const slPrice = entryPrice * (1 - slPercent / 100);
    const planIssue = validateTradePlan({ direction: "long", entryPrice, takeProfit: tpPrice, stopLoss: slPrice });
    if (planIssue) {
      await recordOrderEvent({
        pair: entry.pair,
        strategyId: entry.strategy,
        status: "rejected",
        stage: "execution",
        cycleId,
        environmentCode: params.environmentCode,
        rejectionReason: "invalid_plan",
        reasonDetail: PRICE_ISSUE_LABELS[planIssue],
        entryPrice,
        takeProfit: tpPrice,
        stopLoss: slPrice,
        notionalUsd: grossEntry,
      });
      technicalSkips.set(PRICE_ISSUE_LABELS[planIssue], [
        ...(technicalSkips.get(PRICE_ISSUE_LABELS[planIssue]) ?? []),
        `${entry.pair}:${entry.strategy}`,
      ]);
    } else {
      const opened = await openPosition({
        pair: entry.pair,
        strategyId: entry.strategy,
        direction: "long",
        entryPrice,
        takeProfit: tpPrice,
        stopLoss: slPrice,
        notionalUsd: grossEntry,
        feeRate: params.feeRate,
        estimatedFeesUsd: costs.expectedFeesUsd,
        estimatedSlippageUsd: Number((costs.expectedSlippageUsd + costs.expectedSpreadUsd).toFixed(4)),
        regimeAtEntry: regimeByPair.get(entry.pair) ?? "NEUTRAL",
        confidence: Number(Math.min(100, Math.max(0, constants.marketStructureScore * 100)).toFixed(1)),
        entryReason: `${entry.strategy} : tous les critères de déclenchement validés`,
        environmentCode: params.environmentCode,
        // Traçabilité additive : relie la position à la décision journalisée.
        cycleId,
        expectedNetPnlUsd: Number(pnlNet.toFixed(4)),
        strategyDecisionKey: `${entry.pair}|${entry.strategy}`,
        providerCode: lastKnownProviderCode,
      });
      if (!opened) {
        await recordOrderEvent({
          pair: entry.pair,
          strategyId: entry.strategy,
          status: "cancelled",
          stage: "execution",
          cycleId,
          environmentCode: params.environmentCode,
          rejectionReason: "duplicate_position",
          reasonDetail: "Une position est déjà ouverte sur cette paire.",
          entryPrice,
          takeProfit: tpPrice,
          stopLoss: slPrice,
          notionalUsd: grossEntry,
        });
        await emitNotification({
          category: "position_opened",
          priority: "LOW",
          title: `${entry.pair} · position déjà ouverte`,
          message: `${entry.strategy} : signal validé mais une position est déjà en cours sur cette paire.`,
          pair: entry.pair,
          strategyId: entry.strategy,
        });
      } else {
        await recordOrderEvent({
          pair: entry.pair,
          strategyId: entry.strategy,
          status: "submitted",
          stage: "execution",
          cycleId,
          positionId: opened.id,
          environmentCode: params.environmentCode,
          simulated: opened.simulated,
          entryPrice: opened.entryPrice,
          takeProfit: opened.takeProfit,
          stopLoss: opened.stopLoss,
          notionalUsd: opened.notionalUsd,
          confidence: opened.confidence,
          regime: opened.regimeAtEntry,
          payload: {
            entryReason: opened.entryReason,
            // Traçabilité du bloc volume : taille pleine ou réduite.
            volumeStatus: volumeZoneStatus,
            volumeRatio: volumeZoneRatio,
            sizeReductionFactor: volumeSizeReduction,
            requestedNotionalUsd: sentNotional,
            volumeAdjustedNotionalUsd: executionNotional,
          },
        });
        await recordOrderEvent({
          pair: entry.pair,
          strategyId: entry.strategy,
          status: "filled",
          stage: "lifecycle",
          cycleId,
          positionId: opened.id,
          environmentCode: params.environmentCode,
          simulated: opened.simulated,
          entryPrice: opened.entryPrice,
          takeProfit: opened.takeProfit,
          stopLoss: opened.stopLoss,
          notionalUsd: opened.notionalUsd,
          confidence: opened.confidence,
          regime: opened.regimeAtEntry,
        });
        slots -= 1;
        // Cooldown post-entrée : évite le re-déclenchement immédiat du même couple.
        await startCooldown(
          entry.pair,
          entry.strategy,
          supervision.defaultCooldownMinutes,
          "Cooldown post-entrée",
        );
      }
    }

    await runtimeLog({
      category: "signals",
      eventCode: "signal_created_from_live_data",
      message: `${entry.pair} / ${entry.strategy} : signal créé depuis les données live (net simulé ${pnlNet.toFixed(2)} USD).`,
      payload: { pair: entry.pair, strategy: entry.strategy, pnlNet: Number(pnlNet.toFixed(4)) },
    });
  }

  // Résumés opérationnels : un événement par cause, jamais 20 quasi-doublons.
  for (const [reason, keys] of businessRejections) {
    await runtimeLog({
      level: "warn",
      category: "signals",
      eventCode: "signal_rejected_from_live_data",
      message: `${keys.length} signal(aux) rejeté(s) : ${reason} (${keys.slice(0, 6).join(", ")}).`,
      payload: { reason, count: keys.length, keys },
    });
  }
  for (const [reason, keys] of technicalSkips) {
    await runtimeLog({
      level: "info",
      category: "market",
      eventCode: "market_data_not_ready",
      message: `${keys.length} évaluation(s) sautée(s) faute de données exploitables : ${reason}.`,
      payload: { reason, count: keys.length, keys },
    });
  }

  return {
    created,
    rejected,
    frozen: slots <= 0,
    openCount: freeze.openCount + created,
    capacity: freeze.capacity,
    skipped: [...technicalSkips.values()].reduce((acc, keys) => acc + keys.length, 0),
  };
}

interface PreTradeFailure {
  reason: string;
  technical: boolean;
  /** Valeur mesurée vs limite, affichée telle quelle dans le cockpit. */
  detail?: string;
}

interface PreTradeOutcome {
  failure: PreTradeFailure | null;
  /** Notionnel réellement envoyable après plafonnement / adaptation Binance. */
  notionalUsd: number;
  /** Notionnel initialement demandé par le sizing. */
  requestedNotionalUsd: number;
  /** Solde libre pris en compte (wallet Spot du provider actif). */
  freeBalanceUsd: number;
  adjustments: string[];
  /** Trace additive de conformité aux contraintes de symbole (peut être null). */
  constraint: OrderConstraintTrace | null;
}

/** Codes de rejet Binance normalisés pour le cockpit et les logs. */
const BINANCE_FAILURE_CODES: Record<string, string> = {
  unsupported_pair: "provider_limit",
  quote_mismatch: "provider_sync_mismatch",
  tick_size: "binance_price_filter_failure",
  invalid_price: "binance_price_filter_failure",
  lot_size: "binance_lot_size_failure",
  min_notional: "binance_min_notional_failure",
  max_notional: "binance_min_notional_failure",
  insufficient_balance: "insufficient_balance",
};

function preTradeCheckFailure(input: {
  entry: ReadinessEntry;
  cached: CachedIndicators | null;
  constraints: PairConstraints | null;
  entryAmountUsd: number;
  /** Règle Binance du symbole (PRICE_FILTER, LOT_SIZE, MIN_NOTIONAL). */
  rule?: import("./providers/types").ExchangeRule | null;
  settlementQuote?: string;
  freeQuote?: number;
  /** Profil Swift résolu pour la combinaison paire × stratégie. */
  profile?: SwiftProfile | null;
}): PreTradeOutcome {
  const { entry, cached, constraints, entryAmountUsd } = input;
  const requested = entryAmountUsd;
  const freeBalanceUsd = input.freeQuote ?? entryAmountUsd;
  // Trace de conformité aux contraintes de symbole, renseignée dès qu'une
  // règle d'échange est disponible (additive : null sinon).
  let constraintTrace: OrderConstraintTrace | null = null;
  const base = {
    notionalUsd: 0,
    requestedNotionalUsd: requested,
    freeBalanceUsd,
    adjustments: [] as string[],
    get constraint(): OrderConstraintTrace | null {
      return constraintTrace;
    },
  };
  const technical = (reason: string, detail?: string): PreTradeOutcome => ({
    ...base,
    failure: { reason, technical: true, ...(detail ? { detail } : {}) },
  });
  const business = (reason: string, detail?: string): PreTradeOutcome => ({
    ...base,
    failure: { reason, technical: false, ...(detail ? { detail } : {}) },
  });

  // 1) Données de marché : jamais un rejet de trading, toujours du diagnostic.
  if (!cached) return technical("indicateurs indisponibles");
  // Noyau Swift Trading : hors noyau, la détection continue mais aucun ordre
  // simulé n'est ouvert (observation seule).
  if (input.profile && !input.profile.tradable) {
    return business(
      NOT_TRADABLE_CODE,
      `${entry.pair} / ${entry.strategy} hors noyau Swift Trading : observation seule.`,
    );
  }
  if (!isFresh(cached.computedAt, 120_000)) return technical("synchronisation provider non fraîche");
  if (!isValidPrice(cached.indicators.lastPrice)) return technical("prix live invalide ou placeholder");
  if (!constraints && !input.rule) return technical("unsupported_pair");
  if (constraints && !constraints.active) return technical("unsupported_pair");

  // Sizing : on plafonne sur le solde libre réel AVANT tout rejet.
  const minNotional = input.rule?.minNotional ?? constraints?.minOrderAmount ?? DEFAULT_MIN_NOTIONAL_USD;
  const sizing = resolveSizing({
    freeBalanceUsd,
    capitalPercent: 100,
    positionSizePercent: freeBalanceUsd > 0 ? Math.min(100, (entryAmountUsd / freeBalanceUsd) * 100) : 0,
    minNotionalUsd: minNotional,
  });
  let notional = sizing.entryAmountUsd;
  const adjustments = sizing.capped ? [sizing.detail] : [];
  if (notional <= 0) {
      return {
      ...base,
      adjustments,
        constraint: constraintTrace,
      failure: {
        reason: "insufficient_balance",
        technical: false,
        detail: `solde libre ${freeBalanceUsd.toFixed(2)} < notionnel minimum requis ${minNotional}`,
      },
    };
  }

  // 2) Conformité stricte aux règles du symbole chez le provider actif.
  if (input.rule) {
    const attempt = (amount: number) => {
      const validated = validateOrderIntent({
        pair: entry.pair,
        side: "buy",
        type: "market",
        rule: input.rule!,
        price: cached.indicators.lastPrice,
        quoteAmount: amount,
        freeQuote: freeBalanceUsd,
        settlementQuote: input.settlementQuote ?? input.rule!.quote,
        allowQuoteOrderQty: true,
      });
      constraintTrace = validated.trace;
      return validated.order;
    };
    let check = attempt(notional);
    // Solde insuffisant : on RÉDUIT la taille au lieu de rejeter, tant que le
    // notionnel minimum Binance reste finançable.
    if (!check.ok && check.code === "insufficient_balance") {
      const reduced = Number((freeBalanceUsd * 0.98).toFixed(2));
      if (reduced >= minNotional) {
        const retry = attempt(reduced);
        if (retry.ok) {
          adjustments.push(`notionnel réduit de ${notional} à ${reduced} pour tenir dans le solde libre`);
          check = retry;
        }
      }
    }
    if (!check.ok) {
      return {
        ...base,
        adjustments: [...adjustments, ...check.adjustments],
        constraint: constraintTrace,
        failure: { reason: BINANCE_FAILURE_CODES[check.code] ?? check.code, technical: false, detail: check.message },
      };
    }
    notional = Number(check.notional.toFixed(2));
    adjustments.push(...check.adjustments);
  } else if (constraints) {
    if (notional > constraints.maxOrderAmount) {
      notional = Number(constraints.maxOrderAmount.toFixed(2));
      adjustments.push(`notionnel plafonné au maximum de la paire ${constraints.maxOrderAmount}`);
    }
    if (notional < constraints.minOrderAmount) {
      if (freeBalanceUsd >= constraints.minOrderAmount) {
        notional = Number(constraints.minOrderAmount.toFixed(2));
        adjustments.push(`notionnel remonté au minimum de la paire ${constraints.minOrderAmount}`);
      } else {
        return business(
          "binance_min_notional_failure",
          `notionnel ${notional} < minimum ${constraints.minOrderAmount} et solde libre ${freeBalanceUsd.toFixed(2)} insuffisant`,
        );
      }
    }
  }

  // 3) Décisions de trading réelles.
  // Seuil de profitabilité : profil paire × stratégie en priorité, plancher
  // global et limite JSON de la paire en garde-fou.
  const minNet = input.profile
    ? input.profile.minExpectedNetUsd
    : FALLBACK_MIN_EXPECTED_NET_USD;
  // Le net attendu est recalculé sur le notionnel réellement envoyé.
  const scale = requested > 0 ? notional / requested : 1;
  const expectedNet = Number((entry.expectedNetProfitUsd * scale).toFixed(4));
  if (expectedNet < minNet) {
    return {
      ...base,
      notionalUsd: notional,
      adjustments,
      constraint: constraintTrace,
      failure: {
        reason: "profitability_block",
        technical: false,
        detail: `net attendu ${expectedNet.toFixed(3)} USD < minimum ${minNet} pour ${
          input.profile?.key ?? `${entry.pair}:${entry.strategy}`
        } (source ${input.profile?.source ?? "fallback"}, notionnel ${notional})`,
      },
    };
  }
  return {
    failure: null,
    notionalUsd: notional,
    requestedNotionalUsd: requested,
    freeBalanceUsd,
    adjustments,
    constraint: constraintTrace,
  };
}

/* --------------------------------------------- supervision des positions */

/** Passe de supervision des positions ouvertes : prix live, protection SL, adaptation TP. */
export async function superviseOpenPositions(indicators: CachedIndicators[]) {
  const { syncOpenPositions } = await import("./positions.server");
  const { data: regimeRows } = await supabaseAdmin.from("market_regime_cache").select("pair, regime").eq("scope", "pair");
  const regimeByPair = new Map((regimeRows ?? []).map((r) => [r.pair, r.regime]));
  const configs = await getEnabledStrategies();
  const paramsByKey = new Map(configs.map((c) => [`${c.pair}::${c.strategyId}`, c.params]));

  const marketByPair = new Map<
    string,
    { price: number; indicators: IndicatorSet; constants: MarketConstants; candles5m: Candle[]; regime: string }
  >();
  for (const entry of indicators) {
    const [ticker, candles5m] = await Promise.all([getCachedTicker(entry.pair), getCachedCandles(entry.pair, "5m")]);
    marketByPair.set(entry.pair, {
      price: ticker?.lastPrice ?? entry.indicators.lastPrice,
      indicators: entry.indicators,
      constants: entry.constants,
      candles5m,
      regime: regimeByPair.get(entry.pair) ?? "NEUTRAL",
    });
  }

  return syncOpenPositions({ marketByPair, paramsByKey });
}


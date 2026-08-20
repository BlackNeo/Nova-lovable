import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { Candle, IndicatorSet, MarketConstants, PairConstraints, Timeframe } from "./domain/indicators";
import type { Readiness } from "./domain/readiness";

const READ_PERMISSIONS = ["strategies.read", "config.read", "provider.metadata.read"];
/**
 * Part de la stack activée engagée par ticket. Avec DEFAULT_CAPITAL_PERCENT,
 * l'objectif est d'ouvrir 6 à 8 tickets réels simultanés.
 */
const POSITION_SIZE_PERCENT = 14;

/**
 * Environnement courant — détermine le provider de données prétrade
 * (`dataProviders`) et le mode d'exécution. Repli sûr : `simulation`.
 */
async function currentEnvironmentCode(): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("environment_config").select("environment_code").limit(1).maybeSingle();
  return data?.environment_code ?? "simulation";
}

export interface PairMarketSnapshot {
  pair: string;
  lastPrice: number;
  priceChange24h: number;
  volume24h: number;
  regime: string;
  bias: string;
  indicators: IndicatorSet | null;
  constants: MarketConstants | null;
  constraints: PairConstraints | null;
  lastCandleAt: string | null;
  readiness: Readiness[];
  lastSignalReadyAt: string | null;
  lastRejectionReason: string | null;
}

export interface MarketOverviewDto {
  generatedAt: string;
  globalRegime: string;
  globalBias: string;
  entryAmountUsd: number;
  feeRate: number;
  usableCapitalUsd: number;
  /** Stack réellement utilisée par le sizing (capital activé). */
  enabledBalanceUsd: number;
  /** Solde libre brut du wallet Spot, affiché séparément. */
  freeBalanceUsd: number;
  syncFresh: boolean;
  error: string | null;
  pairs: PairMarketSnapshot[];
}

async function buildOverview(
  entryAmountUsd: number,
  feeRate: number,
  usableCapitalUsd: number,
  error: string | null,
  freeBalanceUsd = 0,
): Promise<MarketOverviewDto> {
  const market = await import("./market.server");
  const { TRACKED_PAIRS } = await import("./domain/strategies");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const [pairsConstraints, regimeRows] = await Promise.all([
    market.getCachedPairs(),
    supabaseAdmin.from("market_regime_cache").select("*"),
  ]);

  const indicators = await Promise.all(TRACKED_PAIRS.map((p) => market.getCachedIndicators(p)));
  const available = indicators.filter((i): i is NonNullable<typeof i> => i !== null);
  const readiness = await market.computeReadinessForAll({ indicators: available, entryAmountUsd, feeRate });
  // Toujours exécuté : même sans candidat prêt, chaque opportunité évaluée doit
  // rester visible dans le cockpit (detected / filtered avec sa raison).
  if (readiness.length > 0) {
    const { data: env } = await supabaseAdmin.from("environment_config").select("environment_code").limit(1).maybeSingle();
    await market.processLiveTriggers({
      readiness,
      indicators: available,
      entryAmountUsd,
      feeRate,
      environmentCode: env?.environment_code ?? "simulation",
      usableCapitalUsd,
      freeBalanceUsd,
    });
  }
  // Supervision continue des positions ouvertes : protection SL, adaptation TP, clôtures.
  if (available.length > 0) await market.superviseOpenPositions(available);

  const regimeByPair = new Map((regimeRows.data ?? []).map((r) => [r.pair, r]));
  const globalRow = regimeByPair.get("*");

  const pairs: PairMarketSnapshot[] = await Promise.all(
    TRACKED_PAIRS.map(async (pair) => {
      const cached = available.find((i) => i.pair === pair) ?? null;
      const ticker = await market.getCachedTicker(pair);
      const regime = regimeByPair.get(pair);
      const pairReadiness = readiness.filter((r) => r.pair === pair).sort((a, b) => a.priorityRank - b.priorityRank);
      const ready = pairReadiness.find((r) => r.finalReady) ?? null;
      const blocked = pairReadiness.find((r) => r.blockingReason) ?? null;
      return {
        pair,
        lastPrice: ticker?.lastPrice ?? cached?.indicators.lastPrice ?? 0,
        priceChange24h: ticker?.priceChange24h ?? 0,
        volume24h: ticker?.volume24h ?? 0,
        regime: regime?.regime ?? "NEUTRAL",
        bias: regime?.bias ?? "neutral",
        indicators: cached?.indicators ?? null,
        constants: cached?.constants ?? null,
        constraints: pairsConstraints.find((c) => c.pair === pair) ?? null,
        lastCandleAt: cached?.indicators.lastCandleAt ?? null,
        readiness: pairReadiness,
        lastSignalReadyAt: ready ? new Date().toISOString() : null,
        lastRejectionReason: ready ? null : (blocked?.blockingReason ?? null),
      };
    }),
  );

  return {
    generatedAt: new Date().toISOString(),
    globalRegime: globalRow?.regime ?? "NEUTRAL",
    globalBias: globalRow?.bias ?? "neutral",
    entryAmountUsd,
    feeRate,
    usableCapitalUsd,
    enabledBalanceUsd: usableCapitalUsd,
    freeBalanceUsd,
    syncFresh: available.length > 0,
    error,
    pairs,
  };
}

/** Capital lu UNIQUEMENT dans le store canonique du provider actif. */
async function resolveCapital(): Promise<{
  usableCapitalUsd: number;
  entryAmountUsd: number;
  freeBalanceUsd: number;
  error: string | null;
}> {
  try {
    const { readCanonicalState, syncActiveProvider } = await import("./providers/sync.server");
    const { DEFAULT_CAPITAL_PERCENT, DEFAULT_MIN_CAPITAL_USD } = await import("./provider.functions");
    let canonical = await readCanonicalState();
    const stale = !canonical.lastSyncAt || Date.now() - Date.parse(canonical.lastSyncAt) > 30_000;
    if (stale) canonical = await syncActiveProvider();
    if (canonical.tradingBlocked) throw new Error(canonical.blockReason ?? "Trading bloqué par la supervision de balance.");
    if (canonical.connectionState !== "connected") throw new Error(canonical.lastError ?? "Provider actif non connecté.");

    // Sizing plafonné sur le solde Spot réel : on ne rejette plus un signal
    // parce que la fraction théorique est trop petite (cf. domain/sizing).
    const { resolveSizing } = await import("./domain/sizing");
    const minNotional = Math.min(
      DEFAULT_MIN_CAPITAL_USD,
      ...canonical.rules.filter((r) => r.minNotional > 0).map((r) => r.minNotional),
    );
    const sizing = resolveSizing({
      freeBalanceUsd: canonical.freeBalanceUsd,
      capitalPercent: DEFAULT_CAPITAL_PERCENT,
      positionSizePercent: POSITION_SIZE_PERCENT,
      ...(Number.isFinite(minNotional) && minNotional > 0 ? { minNotionalUsd: minNotional } : {}),
    });
    return {
      usableCapitalUsd: sizing.usableCapitalUsd,
      entryAmountUsd: sizing.entryAmountUsd,
      freeBalanceUsd: canonical.freeBalanceUsd,
      error: sizing.entryAmountUsd > 0 ? null : sizing.detail,
    };
  } catch (error) {
    const { sanitizeError } = await import("./rbac.server");
    return { usableCapitalUsd: 0, entryAmountUsd: 0, freeBalanceUsd: 0, error: sanitizeError(error) };
  }
}

/** Séquence de boot : paires, balances, préchauffage marché, indicateurs, régimes. */
export const bootMarketData = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ force: z.boolean().optional() }).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<MarketOverviewDto> => {
    const { requireAnyPermission, runtimeLog, sanitizeError } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const market = await import("./market.server");

    try {
      const ctx = await market.getProviderContext(await currentEnvironmentCode());
      await market.syncPairs(ctx, data.force ?? false);
      const capital = await resolveCapital();
      await market.warmupMarketDataForTrackedPairs(ctx, data.force ?? false);
      const indicators = await market.calculateIndicatorsForTrackedPairs();
      await market.computeRegimes(indicators);
      const feeRate = await market.resolveFeeRate(ctx);
      return await buildOverview(capital.entryAmountUsd, feeRate, capital.usableCapitalUsd, capital.error, capital.freeBalanceUsd);
    } catch (error) {
      const message = sanitizeError(error);
      await runtimeLog({ level: "error", category: "market", eventCode: "market_boot_failed", message });
      const { DEFAULT_FEE_RATE } = await import("./domain/strategies");
      return await buildOverview(0, DEFAULT_FEE_RATE, 0, message);
    }
  });

/** Lecture pure du cache backend (aucun appel provider). */
export const getMarketOverview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MarketOverviewDto> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const capital = await resolveCapital();
    const { DEFAULT_FEE_RATE } = await import("./domain/strategies");
    return buildOverview(capital.entryAmountUsd, DEFAULT_FEE_RATE, capital.usableCapitalUsd, capital.error, capital.freeBalanceUsd);
  });

/** Boucle live : tickers globaux + carnet/bougies de la paire active. */
export const runLiveTick = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ pair: z.string().min(3).max(20) }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<MarketOverviewDto> => {
    const { requireAnyPermission, runtimeLog, sanitizeError } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const market = await import("./market.server");
    const { CHART_TIMEFRAMES } = await import("./domain/indicators");
    const { DEFAULT_FEE_RATE } = await import("./domain/strategies");

    try {
      const ctx = await market.getProviderContext(await currentEnvironmentCode());
      await market.syncTickers(ctx);
      await market.syncOrderbook(ctx, data.pair);
      for (const timeframe of CHART_TIMEFRAMES) await market.syncCandles(ctx, data.pair, timeframe);
      const indicators = await market.calculateIndicatorsForTrackedPairs();
      await market.computeRegimes(indicators);
      const capital = await resolveCapital();
      const feeRate = await market.resolveFeeRate(ctx);
      return await buildOverview(capital.entryAmountUsd, feeRate, capital.usableCapitalUsd, capital.error, capital.freeBalanceUsd);
    } catch (error) {
      const message = sanitizeError(error);
      await runtimeLog({ level: "error", category: "market", eventCode: "market_tick_failed", message });
      return await buildOverview(0, DEFAULT_FEE_RATE, 0, message);
    }
  });

export interface ChartSnapshotDto {
  pair: string;
  timeframe: Timeframe;
  candles: Candle[];
  indicators: IndicatorSet | null;
  constants: MarketConstants | null;
  constraints: PairConstraints | null;
  orderbook: {
    bestBid: number;
    bestAsk: number;
    spreadAbsolute: number;
    spreadPercent: number;
    bidDepthTopN: number;
    askDepthTopN: number;
    imbalanceRatio: number;
    fetchedAt: string;
  } | null;
  regime: string;
  bias: string;
  readiness: Readiness[];
  activeParams: Record<string, Record<string, string | number | boolean>>;
  entryAmountUsd: number;
  lastRejectionReason: string | null;
  error: string | null;
}

/** Instantané complet pour la page courbes : mêmes bougies et indicateurs que le moteur. */
export const getChartSnapshot = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z.object({ pair: z.string().min(3).max(20), timeframe: z.enum(["1m", "5m", "15m", "1h"]), refresh: z.boolean().optional() }).parse(input),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<ChartSnapshotDto> => {
    const { requireAnyPermission, sanitizeError } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const market = await import("./market.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { DEFAULT_FEE_RATE } = await import("./domain/strategies");

    let error: string | null = null;
    if (data.refresh) {
      try {
        const ctx = await market.getProviderContext(await currentEnvironmentCode());
        await market.syncTickers(ctx);
        await market.syncOrderbook(ctx, data.pair);
        await market.syncCandles(ctx, data.pair, data.timeframe);
        await market.calculateIndicators(data.pair);
      } catch (err) {
        error = sanitizeError(err);
      }
    }

    const [candles, cached, orderbook, pairs, regimeRow] = await Promise.all([
      market.getCachedCandles(data.pair, data.timeframe),
      market.getCachedIndicators(data.pair),
      market.getCachedOrderbook(data.pair),
      market.getCachedPairs(),
      supabaseAdmin.from("market_regime_cache").select("*").eq("scope", "pair").eq("pair", data.pair).maybeSingle(),
    ]);

    const capital = await resolveCapital();
    const configs = (await market.getEnabledStrategies()).filter((c) => c.pair === data.pair);
    const readiness = cached
      ? await market.computeReadinessForAll({ indicators: [cached], entryAmountUsd: capital.entryAmountUsd, feeRate: DEFAULT_FEE_RATE })
      : [];
    const pairReadiness = readiness.filter((r) => r.pair === data.pair);

    return {
      pair: data.pair,
      timeframe: data.timeframe,
      candles,
      indicators: cached?.indicators ?? null,
      constants: cached?.constants ?? null,
      constraints: pairs.find((p) => p.pair === data.pair) ?? null,
      orderbook,
      regime: regimeRow.data?.regime ?? "NEUTRAL",
      bias: regimeRow.data?.bias ?? "neutral",
      readiness: pairReadiness,
      activeParams: Object.fromEntries(configs.map((c) => [c.strategyId, c.params])),
      entryAmountUsd: capital.entryAmountUsd,
      lastRejectionReason: pairReadiness.find((r) => r.blockingReason)?.blockingReason ?? null,
      error: error ?? capital.error,
    };
  });

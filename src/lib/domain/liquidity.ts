/**
 * Filtres de liquidité Binance par paire, appliqués AVANT tout ordre.
 *
 * Module pur : spread, volume notionnel 1m/5m, volume relatif, profondeur du
 * carnet et taille d'ordre relative au marché. Chaque blocage renvoie un code
 * machine journalisé tel quel dans le cockpit.
 */

import type { LiquidityConfig } from "./pair-config";
import type { DynamicLiquidityThresholds } from "./liquidity-thresholds";
import { staticThresholds } from "./liquidity-thresholds";

export type LiquidityRejectCode =
  | "binance_spread_above_max"
  | "binance_quote_volume_1m_below_min"
  | "binance_quote_volume_5m_below_min"
  | "binance_relative_volume_below_min"
  | "binance_depth_below_min"
  | "binance_order_too_large_for_liquidity";

export interface LiquiditySnapshot {
  /** Spread courant en pourcentage du prix. */
  spreadPercent: number;
  /** Volume notionnel de la dernière bougie 1m (en devise de règlement). */
  quoteVolume1mUsd: number;
  /** Volume notionnel des 5 dernières minutes. */
  quoteVolume5mUsd: number;
  /** Profondeur cumulée côté bid et côté ask (top N niveaux). */
  bidDepthUsd: number;
  askDepthUsd: number;
}

export interface LiquidityVerdict {
  ok: boolean;
  code: LiquidityRejectCode | null;
  detail: string;
  metrics: LiquiditySnapshot & { relativeVolume: number; orderVs1mPct: number; orderVsDepthPct: number };
  /** Explication lisible du verdict volume (seuils de base vs effectifs). */
  volumeContext: VolumeContext;
  /** Explication lisible du verdict profondeur. */
  depthContext: DepthContext;
}

export interface VolumeContext {
  pair: string;
  mode: string;
  ok: boolean;
  quoteVolume1mUsd: number;
  quoteVolume5mUsd: number;
  relativeVolume: number;
  baseMinQuoteVolume1mUsd: number;
  effectiveMinQuoteVolume1mUsd: number;
  baseMinQuoteVolume5mUsd: number;
  effectiveMinQuoteVolume5mUsd: number;
  baseMinRelativeVolume: number;
  effectiveMinRelativeVolume: number;
  appliedFactor: number;
  volatilityFactor: number;
  percentileFactor: number;
  orderVs1mPct: number;
  reason: string;
}

export interface DepthContext {
  pair: string;
  mode: string;
  ok: boolean;
  bidDepthUsd: number;
  askDepthUsd: number;
  usedDepthUsd: number;
  baseMinDepthUsd: number;
  effectiveMinDepthUsd: number;
  appliedFactor: number;
  volatilityFactor: number;
  percentileFactor: number;
  orderVsDepthPct: number;
  reason: string;
}

/** Volume notionnel d'une série de bougies (close × volume). */
export function quoteVolumeOf(candles: readonly { c: number; v: number }[], count: number): number {
  return candles
    .slice(-Math.max(1, count))
    .reduce((sum, candle) => sum + (Number.isFinite(candle.c * candle.v) ? candle.c * candle.v : 0), 0);
}

export function evaluateLiquidity(input: {
  snapshot: LiquiditySnapshot;
  config: LiquidityConfig;
  /** Seuils effectifs pair-aware ; à défaut, les seuils bruts sont utilisés. */
  thresholds?: DynamicLiquidityThresholds;
  pair?: string;
  /** Notionnel de l'ordre envisagé, en devise de règlement. */
  orderNotionalUsd: number;
}): LiquidityVerdict {
  const { snapshot: s, config: c } = input;
  const pair = input.pair ?? input.thresholds?.pair ?? "unknown";
  const t = input.thresholds ?? staticThresholds(pair, c);
  const relativeVolume = s.quoteVolume5mUsd > 0 ? Number((s.quoteVolume1mUsd / s.quoteVolume5mUsd).toFixed(4)) : 0;
  const depth = Math.min(s.bidDepthUsd, s.askDepthUsd);
  const orderVs1mPct = s.quoteVolume1mUsd > 0 ? (input.orderNotionalUsd / s.quoteVolume1mUsd) * 100 : Infinity;
  const orderVsDepthPct = depth > 0 ? (input.orderNotionalUsd / depth) * 100 : Infinity;
  const metrics = { ...s, relativeVolume, orderVs1mPct, orderVsDepthPct };

  const minVol1m = t.quoteVolume1m.effective;
  const minVol5m = t.quoteVolume5m.effective;
  const minRelVol = t.relativeVolume.effective;
  const minDepth = t.depth.effective;

  const volumeOk = s.quoteVolume1mUsd >= minVol1m && s.quoteVolume5mUsd >= minVol5m && relativeVolume >= minRelVol;
  const depthOk = depth >= minDepth;

  const volumeContext: VolumeContext = {
    pair,
    mode: t.mode,
    ok: volumeOk,
    quoteVolume1mUsd: Math.round(s.quoteVolume1mUsd),
    quoteVolume5mUsd: Math.round(s.quoteVolume5mUsd),
    relativeVolume,
    baseMinQuoteVolume1mUsd: t.quoteVolume1m.base,
    effectiveMinQuoteVolume1mUsd: minVol1m,
    baseMinQuoteVolume5mUsd: t.quoteVolume5m.base,
    effectiveMinQuoteVolume5mUsd: minVol5m,
    baseMinRelativeVolume: t.relativeVolume.base,
    effectiveMinRelativeVolume: minRelVol,
    appliedFactor: t.quoteVolume1m.appliedFactor,
    volatilityFactor: t.volatilityFactor,
    percentileFactor: t.volumePercentileFactor,
    orderVs1mPct: Number.isFinite(orderVs1mPct) ? Number(orderVs1mPct.toFixed(2)) : -1,
    reason: volumeOk
      ? `volume conforme — 1m ${Math.round(s.quoteVolume1mUsd)} ≥ ${minVol1m} · ${t.quoteVolume1m.reason}`
      : `volume insuffisant — 1m ${Math.round(s.quoteVolume1mUsd)} / 5m ${Math.round(s.quoteVolume5mUsd)} · ${t.quoteVolume1m.reason}`,
  };

  const depthContext: DepthContext = {
    pair,
    mode: t.mode,
    ok: depthOk,
    bidDepthUsd: Math.round(s.bidDepthUsd),
    askDepthUsd: Math.round(s.askDepthUsd),
    usedDepthUsd: Math.round(depth),
    baseMinDepthUsd: t.depth.base,
    effectiveMinDepthUsd: minDepth,
    appliedFactor: t.depth.appliedFactor,
    volatilityFactor: t.volatilityFactor,
    percentileFactor: t.depthPercentileFactor,
    orderVsDepthPct: Number.isFinite(orderVsDepthPct) ? Number(orderVsDepthPct.toFixed(2)) : -1,
    reason: depthOk
      ? `profondeur conforme — ${Math.round(depth)} ≥ ${minDepth} · ${t.depth.reason}`
      : `profondeur insuffisante — ${Math.round(depth)} < ${minDepth} · ${t.depth.reason}`,
  };

  const fail = (code: LiquidityRejectCode, detail: string): LiquidityVerdict => ({
    ok: false,
    code,
    detail,
    metrics,
    volumeContext,
    depthContext,
  });

  if (s.spreadPercent > c.maxSpreadPct) {
    return fail("binance_spread_above_max", `spread ${s.spreadPercent.toFixed(3)} % > max ${c.maxSpreadPct} %`);
  }
  if (s.quoteVolume1mUsd < minVol1m) {
    return fail("binance_quote_volume_1m_below_min", volumeContext.reason);
  }
  if (s.quoteVolume5mUsd < minVol5m) {
    return fail(
      "binance_quote_volume_5m_below_min",
      `volume 5m ${Math.round(s.quoteVolume5mUsd)} < min effectif ${minVol5m} · ${t.quoteVolume5m.reason}`,
    );
  }
  if (relativeVolume < minRelVol) {
    return fail(
      "binance_relative_volume_below_min",
      `volume relatif 1m/5m ${relativeVolume} < min effectif ${minRelVol} · ${t.relativeVolume.reason}`,
    );
  }
  if (!depthOk) {
    return fail("binance_depth_below_min", depthContext.reason);
  }
  if (orderVs1mPct > c.maxOrderSizeVs1mQuoteVolumePct) {
    return fail(
      "binance_order_too_large_for_liquidity",
      `ordre = ${orderVs1mPct.toFixed(2)} % du volume 1m (max ${c.maxOrderSizeVs1mQuoteVolumePct} %)`,
    );
  }
  if (orderVsDepthPct > c.maxOrderSizeVsTopBookDepthPct) {
    return fail(
      "binance_order_too_large_for_liquidity",
      `ordre = ${orderVsDepthPct.toFixed(2)} % de la profondeur (max ${c.maxOrderSizeVsTopBookDepthPct} %)`,
    );
  }

  return {
    ok: true,
    code: null,
    detail: `liquidité conforme (spread ${s.spreadPercent.toFixed(3)} %) · ${volumeContext.reason} · ${depthContext.reason}`,
    metrics,
    volumeContext,
    depthContext,
  };
}
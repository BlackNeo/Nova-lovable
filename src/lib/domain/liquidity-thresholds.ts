/**
 * Seuils de liquidité **dynamiques et pair-aware**.
 *
 * Remplace les planchers absolus (`minQuoteVolume1mUsd`, `minBidAskDepthUsd`…)
 * par des seuils *effectifs* :
 *
 *   seuil effectif = seuil de base × facteur volatilité × facteur percentile
 *
 * le tout borné par `minFactor` / `maxFactor` (et leurs équivalents profondeur).
 * Module pur : aucune I/O, entièrement testable. `mode: "static"` restitue
 * exactement le comportement historique.
 */

import type { LiquidityConfig, LiquidityDynamicsConfig } from "./pair-config";

export type LiquidityDynamicsMode = "static" | "volatility" | "percentile" | "hybrid";

/** Contexte marché nécessaire au calcul des seuils effectifs. */
export interface LiquidityMarketContext {
  /** ATR 5m en % du prix (volatilité intraday). */
  atr5mPercent?: number;
  /** ATR 15m en % du prix, référence de régime. */
  atr15mPercent?: number;
  /** Volumes notionnels 1m récents (les plus anciens en tête). */
  recentQuoteVolumes1mUsd?: readonly number[];
  /** Profondeurs récentes (devise de règlement) si disponibles. */
  recentDepthsUsd?: readonly number[];
}

export interface ThresholdBreakdown {
  base: number;
  effective: number;
  appliedFactor: number;
  volatilityFactor: number;
  percentileFactor: number;
  reason: string;
}

export interface DynamicLiquidityThresholds {
  pair: string;
  mode: LiquidityDynamicsMode;
  /** true dès qu'au moins un seuil est ajusté par rapport à sa base. */
  adjusted: boolean;
  volatilityFactor: number;
  volumePercentileFactor: number;
  depthPercentileFactor: number;
  quoteVolume1m: ThresholdBreakdown;
  quoteVolume5m: ThresholdBreakdown;
  relativeVolume: ThresholdBreakdown;
  depth: ThresholdBreakdown;
}

const round = (value: number, digits = 4): number => Number(value.toFixed(digits));
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Percentile linéaire simple (p ∈ [0,1]) sur une série non triée. */
export function percentileOf(values: readonly number[], p: number): number {
  const clean = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (clean.length === 0) return 0;
  const rank = clamp(p, 0, 1) * (clean.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return clean[low]!;
  return clean[low]! + (clean[high]! - clean[low]!) * (rank - low);
}

/**
 * Facteur de volatilité : marché calme (ATR sous la référence) ⇒ facteur < 1
 * (seuils abaissés) ; marché agité ⇒ facteur > 1 (seuils relevés).
 */
export function volatilityFactorOf(context: LiquidityMarketContext, dynamics: LiquidityDynamicsConfig): number {
  const atr = context.atr5mPercent ?? 0;
  if (!Number.isFinite(atr) || atr <= 0 || dynamics.referenceAtrPct <= 0) return 1;
  const ratio = atr / dynamics.referenceAtrPct;
  // Sensibilité 0 ⇒ neutre ; 1 ⇒ le facteur suit intégralement le ratio ATR.
  return round(1 + (ratio - 1) * clamp(dynamics.volatilitySensitivity, 0, 2), 4);
}

/**
 * Facteur percentile : si le seuil de base dépasse le percentile p des valeurs
 * récentes, il est ramené vers ce percentile — la paire reste tradable même si
 * son activité structurelle est plus faible que le plancher configuré.
 */
export function percentileFactorOf(base: number, samples: readonly number[] | undefined, p: number): number {
  if (!samples || samples.length < 5 || base <= 0) return 1;
  const reference = percentileOf(samples, p);
  if (reference <= 0) return 1;
  return round(reference / base, 4);
}

function buildThreshold(input: {
  base: number;
  volatilityFactor: number;
  percentileFactor: number;
  minFactor: number;
  maxFactor: number;
  label: string;
  mode: LiquidityDynamicsMode;
}): ThresholdBreakdown {
  const { base, label, mode } = input;
  if (mode === "static" || base <= 0) {
    return {
      base,
      effective: base,
      appliedFactor: 1,
      volatilityFactor: 1,
      percentileFactor: 1,
      reason: `${label} statique (${base})`,
    };
  }
  const volatilityFactor = mode === "percentile" ? 1 : input.volatilityFactor;
  const percentileFactor = mode === "volatility" ? 1 : input.percentileFactor;
  const appliedFactor = round(clamp(volatilityFactor * percentileFactor, input.minFactor, input.maxFactor), 4);
  const effective = round(base * appliedFactor, 6);
  const parts: string[] = [];
  if (volatilityFactor !== 1) {
    parts.push(`volatilité ×${volatilityFactor.toFixed(2)} (${volatilityFactor < 1 ? "calme" : "agité"})`);
  }
  if (percentileFactor !== 1) parts.push(`percentile ×${percentileFactor.toFixed(2)}`);
  const reason =
    appliedFactor === 1
      ? `${label} au seuil de base (${base})`
      : `${label} ${effective} = base ${base} ×${appliedFactor.toFixed(2)}${parts.length ? ` — ${parts.join(", ")}` : ""}`;
  return { base, effective, appliedFactor, volatilityFactor, percentileFactor, reason };
}

/** Résout tous les seuils effectifs d'une paire pour le contexte marché courant. */
export function resolveDynamicLiquidity(input: {
  pair: string;
  config: LiquidityConfig;
  dynamics: LiquidityDynamicsConfig;
  context?: LiquidityMarketContext;
}): DynamicLiquidityThresholds {
  const { pair, config, dynamics } = input;
  const context = input.context ?? {};
  const mode: LiquidityDynamicsMode = dynamics.enabled ? dynamics.mode : "static";

  const volatilityFactor = mode === "static" ? 1 : volatilityFactorOf(context, dynamics);
  const volumePercentileFactor =
    mode === "static" || mode === "volatility"
      ? 1
      : percentileFactorOf(config.minQuoteVolume1mUsd, context.recentQuoteVolumes1mUsd, dynamics.volumePercentile);
  const depthPercentileFactor =
    mode === "static" || mode === "volatility"
      ? 1
      : percentileFactorOf(config.minBidAskDepthUsd, context.recentDepthsUsd, dynamics.depthPercentile);

  const volumeArgs = {
    volatilityFactor,
    percentileFactor: volumePercentileFactor,
    minFactor: dynamics.minFactor,
    maxFactor: dynamics.maxFactor,
    mode,
  };

  const quoteVolume1m = buildThreshold({ ...volumeArgs, base: config.minQuoteVolume1mUsd, label: "volume 1m min" });
  const quoteVolume5m = buildThreshold({ ...volumeArgs, base: config.minQuoteVolume5mUsd, label: "volume 5m min" });
  const relativeVolume = buildThreshold({
    ...volumeArgs,
    base: config.minRelativeVolume1mVs5m,
    label: "volume relatif min",
  });
  const depth = buildThreshold({
    volatilityFactor,
    percentileFactor: depthPercentileFactor,
    minFactor: dynamics.depthMinFactor,
    maxFactor: dynamics.depthMaxFactor,
    mode,
    base: config.minBidAskDepthUsd,
    label: "profondeur min",
  });

  const adjusted = [quoteVolume1m, quoteVolume5m, relativeVolume, depth].some((t) => t.appliedFactor !== 1);

  return {
    pair,
    mode,
    adjusted,
    volatilityFactor,
    volumePercentileFactor,
    depthPercentileFactor,
    quoteVolume1m,
    quoteVolume5m,
    relativeVolume,
    depth,
  };
}

/** Seuils strictement identiques à la configuration (aucune adaptation). */
export function staticThresholds(pair: string, config: LiquidityConfig): DynamicLiquidityThresholds {
  return resolveDynamicLiquidity({
    pair,
    config,
    dynamics: {
      enabled: false,
      mode: "static",
      volumePercentile: 0.35,
      depthPercentile: 0.35,
      percentileLookback: 60,
      volatilitySensitivity: 0.6,
      referenceAtrPct: 0.35,
      minFactor: 0.5,
      maxFactor: 1.5,
      depthMinFactor: 0.6,
      depthMaxFactor: 1.4,
    },
  });
}
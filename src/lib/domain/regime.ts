/**
 * Détecteurs de régime de marché (Bull Run / Bear Market / Neutre),
 * profils de boost et scoring des signaux.
 *
 * Univers : uniquement les paires suivies, cotées en USD chez Bitpanda Fusion.
 */

import type { MarketSnapshot } from "./market";
import type { ParamValue } from "./strategies";

export type MarketRegime =
  | "BULL_RUN"
  | "BEAR_MARKET"
  | "NEUTRAL"
  | "BULL_RUN_SOFT"
  | "BEAR_MARKET_SOFT";

export const REGIME_LABELS: Record<MarketRegime, string> = {
  BULL_RUN: "Bull run",
  BULL_RUN_SOFT: "Bull run modéré",
  BEAR_MARKET: "Bear market",
  BEAR_MARKET_SOFT: "Bear market modéré",
  NEUTRAL: "Marché neutre",
};

export const PAIR_LABELS: Record<string, string> = {
  "BTC-USDC": "Bitcoin",
  "ETH-USDC": "Ethereum",
  "SOL-USDC": "Solana",
  "LTC-USDC": "Litecoin",
  "BNB-USDC": "BNB",
  "LINK-USDC": "Chainlink",
  "DOGE-USDC": "Dogecoin",
  "TRX-USDC": "TRON",
  "SUI-USDC": "Sui",
  "XRP-USDC": "XRP",
};

export function pairLabel(pair: string): string {
  return PAIR_LABELS[pair] ?? pair;
}

export const PAIR_BUCKETS: Record<string, string> = {
  "BTC-USDC": "major",
  "ETH-USDC": "major",
  "SOL-USDC": "high_beta",
  "LTC-USDC": "mid_major",
  "BNB-USDC": "mid_major",
  "LINK-USDC": "trend_alt",
  "DOGE-USDC": "fast_alt",
  "TRX-USDC": "slow_alt",
  "SUI-USDC": "high_beta",
  "XRP-USDC": "liquid_alt",
};

export function bucketOf(pair: string): string {
  return PAIR_BUCKETS[pair] ?? "liquid_alt";
}

/* ------------------------------------------------------------ seuils */

export const BULLISH_RSI_FLOOR: Record<string, number> = {
  "BTC-USDC": 54, "ETH-USDC": 53, "SOL-USDC": 56, "LTC-USDC": 52, "BNB-USDC": 53,
  "LINK-USDC": 55, "DOGE-USDC": 58, "TRX-USDC": 52, "SUI-USDC": 57, "XRP-USDC": 54,
};

export const BEARISH_RSI_CAP: Record<string, number> = {
  "BTC-USDC": 46, "ETH-USDC": 47, "SOL-USDC": 44, "LTC-USDC": 48, "BNB-USDC": 47,
  "LINK-USDC": 45, "DOGE-USDC": 43, "TRX-USDC": 48, "SUI-USDC": 44, "XRP-USDC": 46,
};

export const BULLISH_GAP_THRESHOLD: Record<string, number> = {
  "BTC-USDC": 0.18, "ETH-USDC": 0.20, "SOL-USDC": 0.35, "LTC-USDC": 0.16, "BNB-USDC": 0.18,
  "LINK-USDC": 0.28, "DOGE-USDC": 0.45, "TRX-USDC": 0.12, "SUI-USDC": 0.40, "XRP-USDC": 0.18,
};

export const BEARISH_GAP_THRESHOLD: Record<string, number> = {
  "BTC-USDC": -0.18, "ETH-USDC": -0.20, "SOL-USDC": -0.35, "LTC-USDC": -0.16, "BNB-USDC": -0.18,
  "LINK-USDC": -0.28, "DOGE-USDC": -0.45, "TRX-USDC": -0.12, "SUI-USDC": -0.40, "XRP-USDC": -0.18,
};

export const BULLISH_VOLUME_THRESHOLD: Record<string, number> = {
  "BTC-USDC": 1.05, "ETH-USDC": 1.10, "SOL-USDC": 1.20, "LTC-USDC": 1.05, "BNB-USDC": 1.08,
  "LINK-USDC": 1.15, "DOGE-USDC": 1.30, "TRX-USDC": 1.02, "SUI-USDC": 1.22, "XRP-USDC": 1.08,
};

/** Seuils de structure — réservés au super-administrateur. */
export const BULLISH_STRUCTURE_THRESHOLD = 0.2;
export const BEARISH_STRUCTURE_THRESHOLD = -0.2;

/** Seuils du détecteur global. */
export const GLOBAL_THRESHOLDS = {
  bullishBreadth: 0.6,
  bearishBreadth: 0.4,
  bullishMomentum: 0.18,
  bearishMomentum: -0.18,
  volumeBull: 1.02,
};

/* ------------------------------------------------------------ boosts */

export interface BoostProfile {
  longBoost: number;
  shortBoost: number;
  longPenalty: number;
  shortPenalty: number;
  tpMultiplier: number;
  slMultiplier: number;
  cooldownMultiplier: number;
  volumeMultiplier: number;
  netProfitFloorMultiplier: number;
  allowTpExtension: boolean;
}

export const BOOST_PROFILES: Record<MarketRegime, BoostProfile> = {
  BULL_RUN: {
    longBoost: 1.2, shortBoost: 1.0, longPenalty: 1.0, shortPenalty: 0.65,
    tpMultiplier: 1.18, slMultiplier: 1.0, cooldownMultiplier: 0.85,
    volumeMultiplier: 0.95, netProfitFloorMultiplier: 1.0, allowTpExtension: true,
  },
  BULL_RUN_SOFT: {
    longBoost: 1.1, shortBoost: 1.0, longPenalty: 1.0, shortPenalty: 0.8,
    tpMultiplier: 1.1, slMultiplier: 1.0, cooldownMultiplier: 0.92,
    volumeMultiplier: 0.98, netProfitFloorMultiplier: 1.0, allowTpExtension: true,
  },
  BEAR_MARKET: {
    longBoost: 1.0, shortBoost: 1.2, longPenalty: 0.6, shortPenalty: 1.0,
    tpMultiplier: 1.15, slMultiplier: 0.95, cooldownMultiplier: 1.1,
    volumeMultiplier: 1.05, netProfitFloorMultiplier: 1.05, allowTpExtension: true,
  },
  BEAR_MARKET_SOFT: {
    longBoost: 1.0, shortBoost: 1.08, longPenalty: 0.78, shortPenalty: 1.0,
    tpMultiplier: 1.08, slMultiplier: 0.98, cooldownMultiplier: 1.05,
    volumeMultiplier: 1.02, netProfitFloorMultiplier: 1.02, allowTpExtension: false,
  },
  NEUTRAL: {
    longBoost: 1.0, shortBoost: 1.0, longPenalty: 1.0, shortPenalty: 1.0,
    tpMultiplier: 0.92, slMultiplier: 0.95, cooldownMultiplier: 1.2,
    volumeMultiplier: 1.1, netProfitFloorMultiplier: 1.08, allowTpExtension: false,
  },
};

/** Score minimal exigé pour valider un signal selon le régime effectif. */
export const MIN_SCORE_BY_REGIME: Record<MarketRegime, number> = {
  BULL_RUN: 55,
  BULL_RUN_SOFT: 58,
  NEUTRAL: 66,
  BEAR_MARKET_SOFT: 60,
  BEAR_MARKET: 58,
};

export function isBull(regime: MarketRegime): boolean {
  return regime.startsWith("BULL");
}

export function isBear(regime: MarketRegime): boolean {
  return regime.startsWith("BEAR");
}

/* --------------------------------------------------------- détecteurs */

export interface GlobalRegimeReading {
  regime: MarketRegime;
  breadth: number;
  avgMomentum: number;
  avgVolumeExpansion: number;
  btcTrend: string;
  ethTrend: string;
}

export function detectGlobalRegime(snapshots: Record<string, MarketSnapshot>): GlobalRegimeReading {
  const list = Object.values(snapshots);
  const btcTrend = snapshots["BTC-USDC"]?.trend1h ?? "FLAT";
  const ethTrend = snapshots["ETH-USDC"]?.trend1h ?? "FLAT";
  const breadth = list.length
    ? Number((list.filter((s) => s.trend15m === "UP").length / list.length).toFixed(3))
    : 0;
  const avgMomentum = list.length
    ? Number((list.reduce((a, s) => a + s.momentumScore, 0) / list.length).toFixed(3))
    : 0;
  const avgVolumeExpansion = list.length
    ? Number((list.reduce((a, s) => a + s.volumeExpansion, 0) / list.length).toFixed(3))
    : 0;

  let regime: MarketRegime = "NEUTRAL";
  if (
    btcTrend === "UP" &&
    ethTrend === "UP" &&
    breadth >= GLOBAL_THRESHOLDS.bullishBreadth &&
    avgMomentum >= GLOBAL_THRESHOLDS.bullishMomentum &&
    avgVolumeExpansion >= GLOBAL_THRESHOLDS.volumeBull
  ) {
    regime = "BULL_RUN";
  } else if (
    btcTrend === "DOWN" &&
    ethTrend === "DOWN" &&
    breadth <= GLOBAL_THRESHOLDS.bearishBreadth &&
    avgMomentum <= GLOBAL_THRESHOLDS.bearishMomentum
  ) {
    regime = "BEAR_MARKET";
  }

  return { regime, breadth, avgMomentum, avgVolumeExpansion, btcTrend, ethTrend };
}

export function detectPairRegime(snapshot: MarketSnapshot): MarketRegime {
  const pair = snapshot.pair;
  if (
    snapshot.trend15m === "UP" &&
    snapshot.trend1h === "UP" &&
    snapshot.rsi15m >= (BULLISH_RSI_FLOOR[pair] ?? 54) &&
    snapshot.emaGapPercent >= (BULLISH_GAP_THRESHOLD[pair] ?? 0.2) &&
    snapshot.volumeFactor >= (BULLISH_VOLUME_THRESHOLD[pair] ?? 1.1) &&
    snapshot.structureScore >= BULLISH_STRUCTURE_THRESHOLD
  ) {
    return "BULL_RUN";
  }
  if (
    snapshot.trend15m === "DOWN" &&
    snapshot.trend1h === "DOWN" &&
    snapshot.rsi15m <= (BEARISH_RSI_CAP[pair] ?? 46) &&
    snapshot.emaGapPercent <= (BEARISH_GAP_THRESHOLD[pair] ?? -0.2) &&
    snapshot.structureScore <= BEARISH_STRUCTURE_THRESHOLD
  ) {
    return "BEAR_MARKET";
  }
  return "NEUTRAL";
}

export function mergeRegimes(globalRegime: MarketRegime, pairRegime: MarketRegime): MarketRegime {
  if (globalRegime === pairRegime) return pairRegime;
  if (globalRegime === "BULL_RUN" && pairRegime === "NEUTRAL") return "BULL_RUN_SOFT";
  if (globalRegime === "BEAR_MARKET" && pairRegime === "NEUTRAL") return "BEAR_MARKET_SOFT";
  if (globalRegime === "NEUTRAL") return pairRegime;
  return "NEUTRAL";
}

/* ------------------------------------------------------------ boosts */

export interface AdaptedParams extends Record<string, ParamValue> {}

/** Applique le profil de boost du régime aux paramètres de base de la paire. */
export function applyRegimeBoost(
  baseParams: Record<string, ParamValue>,
  regime: MarketRegime,
): AdaptedParams {
  const boost = BOOST_PROFILES[regime];
  const params: Record<string, ParamValue> = { ...baseParams };
  const scale = (key: string, factor: number, round = false) => {
    const value = params[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      const next = value * factor;
      params[key] = round ? Math.round(next) : Number(next.toFixed(4));
    }
  };

  scale("tpPercent", boost.tpMultiplier);
  scale("slPercent", boost.slMultiplier);
  scale("cooldownMinutes", boost.cooldownMultiplier, true);
  scale("minVolumeFactor", boost.volumeMultiplier);
  scale("volumeFactor", boost.volumeMultiplier);
  scale("minExpectedNetProfitUsd", boost.netProfitFloorMultiplier);

  if (regime === "NEUTRAL") {
    params["requireExtraConfirmation"] = true;
    params["strictMode"] = true;
  }
  if (isBull(regime)) params["longBias"] = true;
  if (isBear(regime)) params["shortBias"] = true;

  return params;
}

/** Score final du signal, pondéré par le régime effectif de la paire. */
export function computeSignalScore(
  baseScore: number,
  side: "long" | "short",
  regime: MarketRegime,
): number {
  const boost = BOOST_PROFILES[regime];
  let score = baseScore;
  if (isBull(regime)) score *= side === "long" ? boost.longBoost : boost.shortPenalty;
  if (isBear(regime)) score *= side === "short" ? boost.shortBoost : boost.longPenalty;
  return Number(Math.max(0, Math.min(100, score)).toFixed(1));
}

/** Extension du take profit lorsque la tendance supérieure reste alignée. */
export function shouldExtendTakeProfit(
  side: "long" | "short",
  regime: MarketRegime,
  snapshot: MarketSnapshot | undefined,
): boolean {
  if (!snapshot) return false;
  if (!BOOST_PROFILES[regime].allowTpExtension) return false;
  if (side === "long" && isBull(regime) && snapshot.trend1h === "UP") return true;
  if (side === "short" && isBear(regime) && snapshot.trend1h === "DOWN") return true;
  return false;
}

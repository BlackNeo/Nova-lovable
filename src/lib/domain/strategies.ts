/**
 * Registre des stratégies, univers de paires, profils, presets par paire
 * et profils de coûts marché. Source de vérité front — le backend persiste
 * les surcharges dans la table pair_strategy_config.
 */

import {
  CONFIGURED_PAIRS,
  enabledPairs,
  jsonParamOverrides,
  strategiesForPair,
} from "./pair-config";
import { engineParamsOf } from "./strategy-config";

/**
 * Univers de paires : piloté par la configuration JSON (source prioritaire).
 * Seules les paires activées dans le JSON sont suivies par le moteur.
 */
export const TRACKED_PAIRS: readonly string[] = enabledPairs().length > 0 ? enabledPairs() : CONFIGURED_PAIRS;

export type TrackedPair = string;

export interface PairProfile {
  class: string;
  volatility: string;
  liquidity: string;
  tradingStyleFit: string[];
}

export const PAIR_PROFILES: Record<string, PairProfile> = {
  "BTC-USDC": { class: "major", volatility: "medium", liquidity: "very_high", tradingStyleFit: ["Swift", "EMA RSI 5m", "Pullback", "Breakout ATR"] },
  "ETH-USDC": { class: "major", volatility: "medium_high", liquidity: "very_high", tradingStyleFit: ["Swift", "EMA RSI 5m", "Pullback", "Breakout ATR"] },
  "SOL-USDC": { class: "high_beta", volatility: "high", liquidity: "high", tradingStyleFit: ["Swift Custom", "Pullback", "Breakout ATR"] },
  "LTC-USDC": { class: "mid_major", volatility: "medium", liquidity: "high", tradingStyleFit: ["Swift", "EMA RSI 5m", "Pullback"] },
  "BNB-USDC": { class: "mid_major", volatility: "medium", liquidity: "high", tradingStyleFit: ["Swift", "Pullback", "Breakout ATR"] },
  "LINK-USDC": { class: "trend_alt", volatility: "medium_high", liquidity: "good", tradingStyleFit: ["Swift Custom", "Pullback", "Breakout ATR"] },
  "DOGE-USDC": { class: "fast_alt", volatility: "high", liquidity: "good", tradingStyleFit: ["Swift Custom", "Breakout ATR"] },
  "TRX-USDC": { class: "slow_trend_alt", volatility: "low_medium", liquidity: "good", tradingStyleFit: ["EMA RSI 5m", "Pullback"] },
  "ADA-USDC": { class: "liquid_alt", volatility: "medium", liquidity: "high", tradingStyleFit: ["EMA RSI 5m", "Pullback", "Swift"] },
  "XRP-USDC": { class: "liquid_alt", volatility: "medium_high", liquidity: "very_high", tradingStyleFit: ["EMA RSI 5m", "Pullback", "Breakout ATR"] },
};

export const MARKET_COST_PROFILE: Record<string, { spreadRate: number; slippageRate: number }> = {
  "BTC-USDC": { spreadRate: 0.0004, slippageRate: 0.0005 },
  "ETH-USDC": { spreadRate: 0.0005, slippageRate: 0.0006 },
  "SOL-USDC": { spreadRate: 0.0008, slippageRate: 0.001 },
  "LTC-USDC": { spreadRate: 0.0007, slippageRate: 0.0008 },
  "BNB-USDC": { spreadRate: 0.0007, slippageRate: 0.0009 },
  "LINK-USDC": { spreadRate: 0.001, slippageRate: 0.0011 },
  "DOGE-USDC": { spreadRate: 0.0014, slippageRate: 0.0015 },
  "TRX-USDC": { spreadRate: 0.0009, slippageRate: 0.001 },
  "ADA-USDC": { spreadRate: 0.0009, slippageRate: 0.001 },
  "XRP-USDC": { spreadRate: 0.0008, slippageRate: 0.0009 },
};

export const DEFAULT_FEE_RATE = 0.0025;

/**
 * Durée maximale de détention par stratégie (minutes).
 * Stratégie globale court terme : entrée 1m, validation 5m, tendance 15m,
 * durée moyenne visée ~10 min.
 */
export const MAX_TRADE_DURATION_BY_STRATEGY: Record<string, number> = {
  swift: 15,
  "swift-custom": 15,
  "ema-rsi-5m": 20,
  pullback: 20,
  "breakout-atr": 20,
  "ema-vwap-rsi": 20,
};

export function maxTradeDurationOf(strategyId: string, fallback = 15): number {
  return MAX_TRADE_DURATION_BY_STRATEGY[strategyId] ?? fallback;
}

export function marketCostOf(pair: string) {
  return MARKET_COST_PROFILE[pair] ?? { spreadRate: 0.0012, slippageRate: 0.0013 };
}

/* -------------------------------------------------------------- registry */

export type ParamValue = string | number | boolean;

export interface ParamField {
  key: string;
  label: string;
  type: "number" | "boolean" | "select";
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  suffix?: string;
  /** Réservé au super-administrateur (plafonds de risque, seuils production). */
  sensitive?: boolean;
}

export interface StrategyDefinition {
  id: string;
  label: string;
  purpose: string;
  defaultEnabled: boolean;
  configurablePerPair: boolean;
  paramsSchema: ParamField[];
}

const TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "1h"];

export const STRATEGY_REGISTRY: StrategyDefinition[] = [
  {
    id: "swift",
    label: "Swift",
    purpose: "moteur principal court terme multi-filtre",
    defaultEnabled: true,
    configurablePerPair: true,
    paramsSchema: [
      { key: "trendFilterEnabled", label: "Filtre de tendance", type: "boolean" },
      { key: "emaFast", label: "EMA rapide", type: "number", min: 2, max: 100, step: 1 },
      { key: "emaSlow", label: "EMA lente", type: "number", min: 3, max: 400, step: 1 },
      { key: "rsiLength", label: "Longueur RSI", type: "number", min: 2, max: 50, step: 1 },
      { key: "minVolumeFactor", label: "Facteur volume min.", type: "number", min: 0.5, max: 5, step: 0.01 },
      { key: "cooldownMinutes", label: "Cooldown", type: "number", min: 0, max: 240, step: 1, suffix: "min" },
      { key: "tpPercent", label: "Take profit", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
      { key: "slPercent", label: "Stop loss", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
      { key: "minExpectedNetProfitUsd", label: "Profit net minimum", type: "number", min: 0, max: 100, step: 0.05, suffix: "USD", sensitive: true },
    ],
  },
  {
    id: "swift-custom",
    label: "Swift Custom",
    purpose: "variante plus nerveuse et adaptable selon la paire",
    defaultEnabled: true,
    configurablePerPair: true,
    paramsSchema: [
      { key: "trendMode", label: "Mode de tendance", type: "select", options: ["conservative", "balanced", "aggressive"] },
      { key: "entryAggressiveness", label: "Agressivité d'entrée", type: "number", min: 0, max: 1, step: 0.01 },
      { key: "emaFast", label: "EMA rapide", type: "number", min: 2, max: 100, step: 1 },
      { key: "emaSlow", label: "EMA lente", type: "number", min: 3, max: 400, step: 1 },
      { key: "rsiLength", label: "Longueur RSI", type: "number", min: 2, max: 50, step: 1 },
      { key: "volumeFactor", label: "Facteur volume", type: "number", min: 0.5, max: 5, step: 0.01 },
      { key: "pullbackDepthPercent", label: "Profondeur de repli", type: "number", min: 0.05, max: 10, step: 0.05, suffix: "%" },
      { key: "cooldownMinutes", label: "Cooldown", type: "number", min: 0, max: 240, step: 1, suffix: "min" },
      { key: "tpPercent", label: "Take profit", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
      { key: "slPercent", label: "Stop loss", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
    ],
  },
  {
    id: "ema-rsi-5m",
    label: "EMA RSI 5m",
    purpose: "stratégie standard simple pour impulsion courte",
    defaultEnabled: true,
    configurablePerPair: true,
    paramsSchema: [
      { key: "timeframe", label: "Timeframe", type: "select", options: TIMEFRAMES },
      { key: "emaFast", label: "EMA rapide", type: "number", min: 2, max: 100, step: 1 },
      { key: "emaSlow", label: "EMA lente", type: "number", min: 3, max: 400, step: 1 },
      { key: "rsiLength", label: "Longueur RSI", type: "number", min: 2, max: 50, step: 1 },
      { key: "longMinRsi", label: "RSI min. long", type: "number", min: 1, max: 99, step: 1 },
      { key: "shortMaxRsi", label: "RSI max. short", type: "number", min: 1, max: 99, step: 1 },
      { key: "minTrendGapPercent", label: "Écart de tendance min.", type: "number", min: 0, max: 5, step: 0.01, suffix: "%" },
      { key: "cooldownMinutes", label: "Cooldown", type: "number", min: 0, max: 240, step: 1, suffix: "min" },
      { key: "tpPercent", label: "Take profit", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
      { key: "slPercent", label: "Stop loss", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
    ],
  },
  {
    id: "pullback",
    label: "Pullback Trend Continuation",
    purpose: "reprise de tendance après retracement contrôlé",
    defaultEnabled: true,
    configurablePerPair: true,
    paramsSchema: [
      { key: "trendTimeframe", label: "Timeframe tendance", type: "select", options: TIMEFRAMES },
      { key: "executionTimeframe", label: "Timeframe exécution", type: "select", options: TIMEFRAMES },
      { key: "emaFast", label: "EMA rapide", type: "number", min: 2, max: 100, step: 1 },
      { key: "emaSlow", label: "EMA lente", type: "number", min: 3, max: 400, step: 1 },
      { key: "pullbackMaxDepthPercent", label: "Profondeur max. de repli", type: "number", min: 0.05, max: 10, step: 0.05, suffix: "%" },
      { key: "candleConfirmationRequired", label: "Confirmation bougie", type: "boolean" },
      { key: "volumeConfirmationFactor", label: "Facteur volume", type: "number", min: 0.5, max: 5, step: 0.01 },
      { key: "cooldownMinutes", label: "Cooldown", type: "number", min: 0, max: 240, step: 1, suffix: "min" },
      { key: "tpPercent", label: "Take profit", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
      { key: "slPercent", label: "Stop loss", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
    ],
  },
  {
    id: "breakout-atr",
    label: "Breakout Volume ATR Confirm",
    purpose: "cassure propre avec validation volume + volatilité",
    defaultEnabled: true,
    configurablePerPair: true,
    paramsSchema: [
      { key: "breakoutLookback", label: "Fenêtre de cassure", type: "number", min: 3, max: 200, step: 1 },
      { key: "atrLength", label: "Longueur ATR", type: "number", min: 2, max: 100, step: 1 },
      { key: "minAtrPercent", label: "ATR minimum", type: "number", min: 0.05, max: 10, step: 0.01, suffix: "%" },
      { key: "volumeFactor", label: "Facteur volume", type: "number", min: 0.5, max: 5, step: 0.01 },
      { key: "candleCloseConfirmation", label: "Confirmation clôture", type: "boolean" },
      { key: "cooldownMinutes", label: "Cooldown", type: "number", min: 0, max: 240, step: 1, suffix: "min" },
      { key: "tpPercent", label: "Take profit", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
      { key: "slPercent", label: "Stop loss", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
    ],
  },
  {
    id: "ema-vwap-rsi",
    label: "EMA VWAP RSI",
    purpose: "continuation de tendance validée par la VWAP de session et le RSI",
    defaultEnabled: true,
    configurablePerPair: true,
    paramsSchema: [
      { key: "emaFast", label: "EMA rapide", type: "number", min: 2, max: 100, step: 1 },
      { key: "emaSlow", label: "EMA lente", type: "number", min: 3, max: 400, step: 1 },
      { key: "rsiLength", label: "Longueur RSI", type: "number", min: 2, max: 50, step: 1 },
      { key: "longMinRsi", label: "RSI min. long", type: "number", min: 1, max: 99, step: 1 },
      { key: "longMaxRsi", label: "RSI max. long", type: "number", min: 1, max: 99, step: 1 },
      { key: "requireAboveVwap", label: "Prix au-dessus de la VWAP", type: "boolean" },
      { key: "maxVwapDistancePercent", label: "Écart max. à la VWAP", type: "number", min: 0.05, max: 5, step: 0.01, suffix: "%" },
      { key: "volumeFactor", label: "Facteur volume", type: "number", min: 0.5, max: 5, step: 0.01 },
      { key: "cooldownMinutes", label: "Cooldown", type: "number", min: 0, max: 240, step: 1, suffix: "min" },
      { key: "tpPercent", label: "Take profit", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
      { key: "slPercent", label: "Stop loss", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
    ],
  },
];

export const STRATEGY_IDS = STRATEGY_REGISTRY.map((s) => s.id);

export function strategyOf(id: string): StrategyDefinition | undefined {
  return STRATEGY_REGISTRY.find((s) => s.id === id);
}

export function strategyLabel(id: string): string {
  return strategyOf(id)?.label ?? id;
}

/** Paramètres par défaut d'une stratégie, hors preset spécifique à la paire. */
export const STRATEGY_DEFAULT_PARAMS: Record<string, Record<string, ParamValue>> = {
  swift: {
    trendFilterEnabled: true,
    emaFast: 9,
    emaSlow: 21,
    rsiLength: 14,
    minVolumeFactor: 1.15,
    cooldownMinutes: 20,
    tpPercent: 1.0,
    slPercent: 0.6,
    minExpectedNetProfitUsd: 0.3,
  },
  "swift-custom": {
    trendMode: "balanced",
    entryAggressiveness: 0.7,
    emaFast: 9,
    emaSlow: 21,
    rsiLength: 14,
    volumeFactor: 1.25,
    pullbackDepthPercent: 0.8,
    cooldownMinutes: 30,
    tpPercent: 1.5,
    slPercent: 0.85,
  },
  "ema-rsi-5m": {
    timeframe: "5m",
    emaFast: 9,
    emaSlow: 21,
    rsiLength: 14,
    longMinRsi: 53,
    shortMaxRsi: 47,
    minTrendGapPercent: 0.18,
    cooldownMinutes: 20,
    tpPercent: 0.9,
    slPercent: 0.55,
  },
  pullback: {
    trendTimeframe: "15m",
    executionTimeframe: "5m",
    emaFast: 9,
    emaSlow: 21,
    pullbackMaxDepthPercent: 0.6,
    candleConfirmationRequired: true,
    volumeConfirmationFactor: 1.1,
    cooldownMinutes: 25,
    tpPercent: 1.2,
    slPercent: 0.65,
  },
  "breakout-atr": {
    breakoutLookback: 12,
    atrLength: 14,
    minAtrPercent: 0.5,
    volumeFactor: 1.35,
    candleCloseConfirmation: true,
    cooldownMinutes: 32,
    tpPercent: 1.6,
    slPercent: 0.85,
  },
  "ema-vwap-rsi": {
    emaFast: 9,
    emaSlow: 21,
    rsiLength: 14,
    longMinRsi: 46,
    longMaxRsi: 66,
    requireAboveVwap: true,
    maxVwapDistancePercent: 0.35,
    volumeFactor: 1.1,
    cooldownMinutes: 4,
    tpPercent: 0.4,
    slPercent: 0.3,
  },
};

const STATIC_PAIR_STRATEGY_ASSIGNMENT: Record<string, string[]> = {
  "BTC-USDC": ["ema-rsi-5m", "pullback"],
  "ETH-USDC": ["ema-vwap-rsi", "pullback"],
  "SOL-USDC": ["pullback", "breakout-atr"],
  "BNB-USDC": ["ema-rsi-5m", "ema-vwap-rsi"],
  "LTC-USDC": ["ema-vwap-rsi", "pullback"],
};

/**
 * Affectation paire → stratégies : le JSON est prioritaire, le tableau interne
 * ne sert que de repli pour une paire absente de la configuration.
 */
export const PAIR_STRATEGY_ASSIGNMENT: Record<string, string[]> = Object.fromEntries(
  [...new Set([...Object.keys(STATIC_PAIR_STRATEGY_ASSIGNMENT), ...CONFIGURED_PAIRS])].map((pair) => {
    const fromJson = strategiesForPair(pair);
    return [pair, fromJson.length > 0 ? fromJson : (STATIC_PAIR_STRATEGY_ASSIGNMENT[pair] ?? [])];
  }),
);

export const PAIR_PRESETS: Record<string, Record<string, Record<string, ParamValue>>> = {
  "BTC-USDC": {
    "ema-rsi-5m": { timeframe: "1m", emaFast: 9, emaSlow: 21, rsiLength: 14, longMinRsi: 48, shortMaxRsi: 52, minTrendGapPercent: 0.05, cooldownMinutes: 10, tpPercent: 0.3, slPercent: 0.25 },
    pullback: { trendTimeframe: "15m", executionTimeframe: "1m", emaFast: 9, emaSlow: 21, pullbackMaxDepthPercent: 0.45, candleConfirmationRequired: true, volumeConfirmationFactor: 1.0, cooldownMinutes: 9, tpPercent: 0.25, slPercent: 0.22 },
  },
  "ETH-USDC": {
    "ema-vwap-rsi": { emaFast: 9, emaSlow: 21, rsiLength: 14, longMinRsi: 47, longMaxRsi: 66, requireAboveVwap: true, maxVwapDistancePercent: 0.35, volumeFactor: 1.1, cooldownMinutes: 12, tpPercent: 0.4, slPercent: 0.3 },
    pullback: { trendTimeframe: "15m", executionTimeframe: "1m", emaFast: 9, emaSlow: 21, pullbackMaxDepthPercent: 0.5, candleConfirmationRequired: true, volumeConfirmationFactor: 1.05, cooldownMinutes: 12, tpPercent: 0.32, slPercent: 0.28 },
  },
  "SOL-USDC": {
    pullback: { trendTimeframe: "15m", executionTimeframe: "1m", emaFast: 9, emaSlow: 21, pullbackMaxDepthPercent: 0.8, candleConfirmationRequired: true, volumeConfirmationFactor: 1.2, cooldownMinutes: 15, tpPercent: 0.6, slPercent: 0.45 },
    "breakout-atr": { breakoutLookback: 12, atrLength: 14, minAtrPercent: 0.4, volumeFactor: 1.35, candleCloseConfirmation: true, cooldownMinutes: 20, tpPercent: 0.7, slPercent: 0.5 },
  },
  "BNB-USDC": {
    "ema-rsi-5m": { timeframe: "1m", emaFast: 9, emaSlow: 21, rsiLength: 14, longMinRsi: 46, shortMaxRsi: 54, minTrendGapPercent: 0.05, cooldownMinutes: 12, tpPercent: 0.35, slPercent: 0.3 },
    "ema-vwap-rsi": { emaFast: 9, emaSlow: 21, rsiLength: 14, longMinRsi: 45, longMaxRsi: 64, requireAboveVwap: true, maxVwapDistancePercent: 0.4, volumeFactor: 1.1, cooldownMinutes: 12, tpPercent: 0.35, slPercent: 0.3 },
  },
  "LTC-USDC": {
    "ema-vwap-rsi": { emaFast: 12, emaSlow: 26, rsiLength: 14, longMinRsi: 45, longMaxRsi: 63, requireAboveVwap: true, maxVwapDistancePercent: 0.4, volumeFactor: 1.05, cooldownMinutes: 12, tpPercent: 0.3, slPercent: 0.28 },
    pullback: { trendTimeframe: "15m", executionTimeframe: "1m", emaFast: 12, emaSlow: 26, pullbackMaxDepthPercent: 0.5, candleConfirmationRequired: true, volumeConfirmationFactor: 1.0, cooldownMinutes: 12, tpPercent: 0.28, slPercent: 0.25 },
  },
};

/**
 * Preset effectif : defaults de la stratégie, surchargés par le preset interne
 * de la paire, puis par la configuration JSON (priorité absolue au JSON).
 */
export function defaultParamsFor(pair: string, strategyId: string): Record<string, ParamValue> {
  return {
    ...(STRATEGY_DEFAULT_PARAMS[strategyId] ?? {}),
    ...(PAIR_PRESETS[pair]?.[strategyId] ?? {}),
    ...jsonParamOverrides(pair),
    // Priorité absolue : configuration provider → symbole → stratégie.
    ...engineParamsOf(pair, strategyId),
  };
}

export interface PairStrategyConfig {
  pairCode: string;
  strategyId: string;
  enabled: boolean;
  priorityRank: number;
  params: Record<string, ParamValue>;
  status: string;
  updatedAt: string | null;
}

/** Matrice complète paire × stratégie, telle qu'attendue au premier boot. */
export function defaultPairStrategyMatrix(): PairStrategyConfig[] {
  const rows: PairStrategyConfig[] = [];
  for (const pair of TRACKED_PAIRS) {
    const assigned = PAIR_STRATEGY_ASSIGNMENT[pair] ?? [];
    STRATEGY_REGISTRY.forEach((strategy) => {
      const index = assigned.indexOf(strategy.id);
      rows.push({
        pairCode: pair,
        strategyId: strategy.id,
        enabled: index >= 0 && strategy.defaultEnabled,
        priorityRank: index >= 0 ? index + 1 : 99,
        params: defaultParamsFor(pair, strategy.id),
        status: index >= 0 ? "active" : "inactive",
        updatedAt: null,
      });
    });
  }
  return rows;
}
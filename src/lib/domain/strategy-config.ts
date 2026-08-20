/**
 * Configuration hiérarchique provider → symbole → stratégie.
 *
 * Source de vérité : src/config/binance-strategy-config.json (Binance Spot USDC).
 * Aucune logique USD fictive : tout est exprimé dans la devise de cotation
 * déclarée par le provider (USDC).
 */

import raw from "@/config/binance-strategy-config.json";

export type StrategyCode = "EMA_RSI" | "EMA_VWAP_RSI" | "PULLBACK" | "BREAKOUT_VOLUME";

export interface SymbolStrategyConfig {
  enabled: boolean;
  emaFast: number;
  emaSlow: number;
  rsiLongMin: number;
  rsiLongMax: number;
  rsiShortMin?: number;
  rsiShortMax?: number;
  minRelativeVolume: number;
  tpPct: number;
  slPct: number;
  cooldownWinSec: number;
  cooldownLossSec: number;
  maxSpreadPct: number;
  minQuoteVolume1m: number;
  minDepthUsd: number;
  minExpectedNetEdgePct: number;
}

export interface SymbolConfig {
  enabled: boolean;
  activeStrategies: StrategyCode[];
  strategyConfigs: Partial<Record<StrategyCode, SymbolStrategyConfig>>;
}

export interface ProviderConfig {
  label: string;
  quoteAsset: string;
  timeframes: { entry: string; confirmation: string; regime: string };
  execution: {
    dynamicExchangeInfo: boolean;
    applyFilters: string[];
    balanceSource: string;
    maxSpreadPctDefault: number;
    minExpectedNetEdgePctDefault: number;
    slippageBufferPct: number;
    feesBufferPct: number;
  };
  symbols: Record<string, SymbolConfig>;
}

const CONFIG = raw as unknown as { version: string; providers: Record<string, ProviderConfig> };

export const PROVIDER_KEY = "binanceSpotUsdc";
export const PROVIDER_CONFIG: ProviderConfig = CONFIG.providers[PROVIDER_KEY]!;
export const CONFIG_VERSION = CONFIG.version;
export const QUOTE_ASSET = PROVIDER_CONFIG.quoteAsset;
export const EXECUTION_DEFAULTS = PROVIDER_CONFIG.execution;
export const TIMEFRAMES = PROVIDER_CONFIG.timeframes;

/** Codes de configuration ↔ identifiants moteur. */
export const STRATEGY_CODE_TO_ENGINE: Record<StrategyCode, string> = {
  EMA_RSI: "ema-rsi-5m",
  EMA_VWAP_RSI: "ema-vwap-rsi",
  PULLBACK: "pullback",
  BREAKOUT_VOLUME: "breakout-atr",
};

export const ENGINE_TO_STRATEGY_CODE: Record<string, StrategyCode> = Object.fromEntries(
  Object.entries(STRATEGY_CODE_TO_ENGINE).map(([code, id]) => [id, code as StrategyCode]),
) as Record<string, StrategyCode>;

export const STRATEGY_LABELS: Record<StrategyCode, string> = {
  EMA_RSI: "EMA RSI",
  EMA_VWAP_RSI: "EMA VWAP RSI",
  PULLBACK: "Pullback",
  BREAKOUT_VOLUME: "Breakout Volume",
};

export const STRATEGY_PURPOSE: Record<StrategyCode, string> = {
  EMA_RSI: "Impulsion de tendance courte confirmée par le RSI.",
  EMA_VWAP_RSI: "Continuation validée par la VWAP de session et le RSI.",
  PULLBACK: "Reprise de tendance après un retracement contrôlé.",
  BREAKOUT_VOLUME: "Cassure confirmée par un volume relatif élevé.",
};

export const STRATEGY_CODES = Object.keys(STRATEGY_CODE_TO_ENGINE) as StrategyCode[];

/** BTCUSDC ↔ BTC-USDC : le moteur ne manipule que la forme normalisée. */
export function pairOfSymbol(symbol: string): string {
  return symbol.endsWith(QUOTE_ASSET)
    ? `${symbol.slice(0, symbol.length - QUOTE_ASSET.length)}-${QUOTE_ASSET}`
    : symbol;
}

export function symbolOfPair(pair: string): string {
  return pair.replace("-", "");
}

export const CONFIGURED_SYMBOLS = Object.keys(PROVIDER_CONFIG.symbols);
export const CONFIGURED_PAIRS_FROM_STRATEGY_CONFIG = CONFIGURED_SYMBOLS.map(pairOfSymbol);

export function symbolConfigOf(pair: string): SymbolConfig | null {
  return PROVIDER_CONFIG.symbols[symbolOfPair(pair)] ?? null;
}

export function strategyConfigOf(pair: string, engineStrategyId: string): SymbolStrategyConfig | null {
  const code = ENGINE_TO_STRATEGY_CODE[engineStrategyId];
  if (!code) return null;
  return symbolConfigOf(pair)?.strategyConfigs[code] ?? null;
}

/** Tableau (paire, stratégie) réellement activé par la configuration. */
export function activeStrategyMatrix(): { pair: string; code: StrategyCode; engineId: string; config: SymbolStrategyConfig }[] {
  const rows: { pair: string; code: StrategyCode; engineId: string; config: SymbolStrategyConfig }[] = [];
  for (const [symbol, symbolConfig] of Object.entries(PROVIDER_CONFIG.symbols)) {
    if (!symbolConfig.enabled) continue;
    for (const code of symbolConfig.activeStrategies) {
      const config = symbolConfig.strategyConfigs[code];
      if (!config?.enabled) continue;
      rows.push({ pair: pairOfSymbol(symbol), code, engineId: STRATEGY_CODE_TO_ENGINE[code], config });
    }
  }
  return rows;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[mid] ?? 0);
  return Number(value.toFixed(4));
}

const NUMERIC_KEYS = [
  "emaFast",
  "emaSlow",
  "rsiLongMin",
  "rsiLongMax",
  "minRelativeVolume",
  "tpPct",
  "slPct",
  "cooldownWinSec",
  "cooldownLossSec",
  "maxSpreadPct",
  "minQuoteVolume1m",
  "minDepthUsd",
  "minExpectedNetEdgePct",
] as const;

export type NumericConfigKey = (typeof NUMERIC_KEYS)[number];

export const NUMERIC_FIELD_LABELS: Record<NumericConfigKey, { label: string; suffix?: string; group: string }> = {
  emaFast: { label: "EMA rapide", group: "Signal" },
  emaSlow: { label: "EMA lente", group: "Signal" },
  rsiLongMin: { label: "RSI min. (long)", group: "Signal" },
  rsiLongMax: { label: "RSI max. (long)", group: "Signal" },
  minRelativeVolume: { label: "Volume relatif min.", group: "Signal" },
  tpPct: { label: "Take profit", suffix: "%", group: "Risque" },
  slPct: { label: "Stop loss", suffix: "%", group: "Risque" },
  minExpectedNetEdgePct: { label: "Edge net minimum", suffix: "%", group: "Risque" },
  cooldownWinSec: { label: "Cooldown après gain", suffix: "s", group: "Cooldowns" },
  cooldownLossSec: { label: "Cooldown après perte", suffix: "s", group: "Cooldowns" },
  maxSpreadPct: { label: "Spread max.", suffix: "%", group: "Liquidité" },
  minQuoteVolume1m: { label: "Volume 1m min.", suffix: QUOTE_ASSET, group: "Liquidité" },
  minDepthUsd: { label: "Profondeur carnet min.", suffix: QUOTE_ASSET, group: "Liquidité" },
};

export const FIELD_GROUPS = ["Signal", "Risque", "Cooldowns", "Liquidité"] as const;

/** Valeurs globales par stratégie : médiane des paires qui l'utilisent. */
export function globalDefaultsOf(code: StrategyCode): Record<NumericConfigKey, number> {
  const configs = Object.values(PROVIDER_CONFIG.symbols)
    .map((symbol) => symbol.strategyConfigs[code])
    .filter((config): config is SymbolStrategyConfig => Boolean(config));
  const out = {} as Record<NumericConfigKey, number>;
  for (const key of NUMERIC_KEYS) {
    const values = configs.map((config) => config[key]).filter((value): value is number => typeof value === "number");
    out[key] = values.length > 0 ? median(values) : 0;
  }
  return out;
}

/** Écarts d'une paire par rapport aux valeurs globales de la stratégie. */
export function overridesOf(pair: string, code: StrategyCode): { key: NumericConfigKey; global: number; pair: number }[] {
  const config = symbolConfigOf(pair)?.strategyConfigs[code];
  if (!config) return [];
  const globals = globalDefaultsOf(code);
  return NUMERIC_KEYS.filter((key) => typeof config[key] === "number" && config[key] !== globals[key]).map((key) => ({
    key,
    global: globals[key],
    pair: config[key] as number,
  }));
}

/** Traduction de la config JSON vers les paramètres attendus par le moteur. */
export function engineParamsOf(pair: string, engineStrategyId: string): Record<string, number | boolean | string> {
  const config = strategyConfigOf(pair, engineStrategyId);
  if (!config) return {};
  const cooldownMinutes = Number((config.cooldownLossSec / 60).toFixed(2));
  const common = {
    emaFast: config.emaFast,
    emaSlow: config.emaSlow,
    tpPercent: config.tpPct,
    slPercent: config.slPct,
    cooldownMinutes,
  };
  switch (engineStrategyId) {
    case "ema-rsi-5m":
      return { ...common, longMinRsi: config.rsiLongMin, shortMaxRsi: config.rsiShortMax ?? config.rsiLongMin };
    case "ema-vwap-rsi":
      return { ...common, longMinRsi: config.rsiLongMin, longMaxRsi: config.rsiLongMax, volumeFactor: config.minRelativeVolume };
    case "pullback":
      return { ...common, volumeConfirmationFactor: config.minRelativeVolume };
    case "breakout-atr":
      return { ...common, volumeFactor: config.minRelativeVolume };
    default:
      return common;
  }
}

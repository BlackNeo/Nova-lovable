/**
 * Chargeur de configuration JSON — source PRIORITAIRE au runtime.
 *
 * Le fichier `src/config/binance-pairs.json` pilote : paires activées,
 * stratégies par paire, limites d'exposition, filtres de signal et filtres de
 * liquidité. Toute valeur invalide est journalisée et remplacée par un
 * fallback sûr — la configuration ne peut jamais faire tomber le moteur.
 */

import { z } from "zod";

import rawConfig from "@/config/binance-pairs.json";

const timeframesSchema = z.object({
  entry: z.string().default("1m"),
  confirmation: z.string().default("5m"),
  context: z.string().default("15m"),
});

const limitsSchema = z.object({
  maxExposurePct: z.number().min(0).max(100).default(10),
  maxOpenPositions: z.number().int().min(0).max(20).default(1),
  profitabilityMinUsd: z.number().min(0).default(0.3),
});

const signalFiltersSchema = z.object({
  allowEarlyEntry: z.boolean().default(true),
  pullbackEnabled: z.boolean().default(true),
  pullbackDepthMaxPct: z.number().min(0.01).max(10).default(0.25),
  retestWindowCandles: z.number().int().min(1).max(40).default(5),
  minEmaSpreadPct: z.number().min(0).max(5).default(0.1),
  rsiLongMin: z.number().min(1).max(99).default(50),
  rsiLongMax: z.number().min(1).max(100).default(70),
});

const liquiditySchema = z.object({
  maxSpreadPct: z.number().min(0).max(10).default(0.3),
  minQuoteVolume1mUsd: z.number().min(0).default(0),
  minQuoteVolume5mUsd: z.number().min(0).default(0),
  minRelativeVolume1mVs5m: z.number().min(0).max(5).default(0),
  minBidAskDepthUsd: z.number().min(0).default(0),
  maxOrderSizeVs1mQuoteVolumePct: z.number().min(0).max(100).default(100),
  maxOrderSizeVsTopBookDepthPct: z.number().min(0).max(100).default(100),
});

/**
 * Paramètres d'adaptation dynamique des seuils de liquidité (pair-aware).
 * `mode: "static"` conserve le comportement historique (seuils bruts).
 */
const liquidityDynamicsSchema = z.object({
  enabled: z.boolean().default(false),
  mode: z.enum(["static", "volatility", "percentile", "hybrid"]).default("hybrid"),
  /** Percentile des volumes 1m récents servant de plancher réaliste. */
  volumePercentile: z.number().min(0).max(1).default(0.35),
  /** Percentile des profondeurs récentes. */
  depthPercentile: z.number().min(0).max(1).default(0.35),
  /** Nombre de bougies 1m analysées pour le percentile. */
  percentileLookback: z.number().int().min(5).max(500).default(60),
  /** 0 = volatilité ignorée, 1 = le seuil suit intégralement l'ATR relatif. */
  volatilitySensitivity: z.number().min(0).max(2).default(0.6),
  /** ATR 5m (%) considéré comme « régime normal » pour cette paire. */
  referenceAtrPct: z.number().min(0.01).max(10).default(0.35),
  minFactor: z.number().min(0.1).max(1).default(0.5),
  maxFactor: z.number().min(1).max(5).default(1.5),
  depthMinFactor: z.number().min(0.1).max(1).default(0.6),
  depthMaxFactor: z.number().min(1).max(5).default(1.4),
});

const pairSchema = z.object({
  enabled: z.boolean().default(true),
  strategies: z.array(z.string()).min(1),
  timeframes: timeframesSchema.default({ entry: "1m", confirmation: "5m", context: "15m" }),
  limits: limitsSchema.default({ maxExposurePct: 10, maxOpenPositions: 1, profitabilityMinUsd: 0.3 }),
  signalFilters: signalFiltersSchema.default({
    allowEarlyEntry: true,
    pullbackEnabled: true,
    pullbackDepthMaxPct: 0.25,
    retestWindowCandles: 5,
    minEmaSpreadPct: 0.1,
    rsiLongMin: 50,
    rsiLongMax: 70,
  }),
  liquidity: liquiditySchema.default({
    maxSpreadPct: 0.3,
    minQuoteVolume1mUsd: 0,
    minQuoteVolume5mUsd: 0,
    minRelativeVolume1mVs5m: 0,
    minBidAskDepthUsd: 0,
    maxOrderSizeVs1mQuoteVolumePct: 100,
    maxOrderSizeVsTopBookDepthPct: 100,
  }),
  /** Override pair-specific des règles dynamiques (fusionné avec le global). */
  liquidityDynamics: liquidityDynamicsSchema.partial().optional(),
});

const configSchema = z.object({
  provider: z.string().default("binance_spot"),
  app: z.string().default("Swift Signal Buddy"),
  locale: z.string().default("fr-FR"),
  quoteAssetPriority: z.array(z.string()).min(1).default(["USDC"]),
  capitalSource: z
    .object({
      balanceSource: z.string().default("binance_spot_wallet"),
      canonicalQuoteAsset: z.string().default("USDC"),
      forbidSyntheticUsd: z.boolean().default(true),
      requirePretradeResync: z.boolean().default(true),
      blockIfInternalProviderDriftPctAbove: z.number().min(0).max(100).default(5),
    })
    .default({
      balanceSource: "binance_spot_wallet",
      canonicalQuoteAsset: "USDC",
      forbidSyntheticUsd: true,
      requirePretradeResync: true,
      blockIfInternalProviderDriftPctAbove: 5,
    }),
  binanceExecutionFilters: z.record(z.string(), z.boolean()).default({}),
  cockpit: z.record(z.string(), z.unknown()).default({}),
  runtimeGuards: z.record(z.string(), z.boolean()).default({}),
  globalRisk: z
    .object({
      maxOpenPositions: z.number().int().min(1).max(50).default(3),
      maxPortfolioExposurePct: z.number().min(1).max(100).default(40),
      defaultProfitabilityMinUsd: z.number().min(0).default(0.35),
      blockOrderIfExpectedNetUsdBelow: z.number().min(0).default(0.25),
    })
    .default({
      maxOpenPositions: 3,
      maxPortfolioExposurePct: 40,
      defaultProfitabilityMinUsd: 0.35,
      blockOrderIfExpectedNetUsdBelow: 0.25,
    }),
  binanceLiquidityFilters: liquiditySchema
    .extend({ enabled: z.boolean().default(true) })
    .partial()
    .default({ enabled: true }),
  /** Règles globales d'adaptation dynamique des seuils de liquidité. */
  liquidityDynamics: liquidityDynamicsSchema.partial().default({}),
  pairConfigs: z.record(z.string(), pairSchema),
});

export type PairRuntimeConfig = z.infer<typeof pairSchema>;
export type LiquidityConfig = z.infer<typeof liquiditySchema>;
export type LiquidityDynamicsConfig = z.infer<typeof liquidityDynamicsSchema>;
export type BinanceRuntimeConfig = z.infer<typeof configSchema>;

/** Configuration minimale utilisée si le JSON est illisible ou invalide. */
const FALLBACK: BinanceRuntimeConfig = configSchema.parse({
  quoteAssetPriority: ["USDC"],
  pairConfigs: {
    "BTC-USDC": { enabled: true, strategies: ["swift", "ema-rsi-5m", "pullback"] },
    "ETH-USDC": { enabled: true, strategies: ["swift", "ema-rsi-5m", "pullback"] },
  },
});

export interface ConfigDiagnostics {
  source: "json" | "fallback";
  valid: boolean;
  errors: string[];
  pairCount: number;
  loadedAt: string;
}

function load(): { config: BinanceRuntimeConfig; diagnostics: ConfigDiagnostics } {
  const parsed = configSchema.safeParse(rawConfig);
  const loadedAt = new Date().toISOString();
  if (parsed.success) {
    return {
      config: parsed.data,
      diagnostics: {
        source: "json",
        valid: true,
        errors: [],
        pairCount: Object.keys(parsed.data.pairConfigs).length,
        loadedAt,
      },
    };
  }
  const errors = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(racine)"} : ${issue.message}`);
  // Journalisation claire : la configuration JSON est prioritaire, une erreur
  // doit être immédiatement visible côté serveur comme côté navigateur.
  console.error("[config JSON] configuration Binance invalide, fallback appliqué", errors);
  return {
    config: FALLBACK,
    diagnostics: {
      source: "fallback",
      valid: false,
      errors,
      pairCount: Object.keys(FALLBACK.pairConfigs).length,
      loadedAt,
    },
  };
}

const loaded = load();

export const BINANCE_CONFIG: BinanceRuntimeConfig = loaded.config;
export const CONFIG_DIAGNOSTICS: ConfigDiagnostics = loaded.diagnostics;

/** Valide un objet de configuration arbitraire (utilisé par les tests). */
export function parseBinanceConfig(input: unknown):
  | { ok: true; config: BinanceRuntimeConfig }
  | { ok: false; errors: string[] } {
  const parsed = configSchema.safeParse(input);
  if (parsed.success) return { ok: true, config: parsed.data };
  return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "(racine)"} : ${i.message}`) };
}

/** Devise canonique de règlement imposée par le JSON (USDC). */
export const CANONICAL_QUOTE = BINANCE_CONFIG.capitalSource.canonicalQuoteAsset.toUpperCase();

/** Toutes les paires déclarées, activées ou non. */
export const CONFIGURED_PAIRS = Object.keys(BINANCE_CONFIG.pairConfigs);

/** Paires réellement activées au runtime. */
export function enabledPairs(): string[] {
  return CONFIGURED_PAIRS.filter((pair) => BINANCE_CONFIG.pairConfigs[pair]?.enabled);
}

export function pairConfig(pair: string): PairRuntimeConfig | null {
  return BINANCE_CONFIG.pairConfigs[pair] ?? null;
}

export function isPairEnabled(pair: string): boolean {
  return Boolean(BINANCE_CONFIG.pairConfigs[pair]?.enabled);
}

/** Stratégies autorisées pour une paire (vide si paire inconnue/désactivée). */
export function strategiesForPair(pair: string): string[] {
  const config = BINANCE_CONFIG.pairConfigs[pair];
  return config?.enabled ? config.strategies : [];
}

export function isStrategyEnabledForPair(pair: string, strategyId: string): boolean {
  return strategiesForPair(pair).includes(strategyId);
}

/** Filtres de liquidité de la paire, fusionnés avec les valeurs globales. */
export function liquidityForPair(pair: string): LiquidityConfig & { enabled: boolean } {
  const global = BINANCE_CONFIG.binanceLiquidityFilters ?? {};
  const pairLevel = BINANCE_CONFIG.pairConfigs[pair]?.liquidity;
  const merged = liquiditySchema.parse({ ...global, ...(pairLevel ?? {}) });
  return { ...merged, enabled: global.enabled !== false };
}

/**
 * Règles dynamiques applicables à la paire : global surchargé par la paire.
 * Toujours défini — à défaut, `enabled: false` (comportement statique).
 */
export function liquidityDynamicsForPair(pair: string): LiquidityDynamicsConfig {
  const global = BINANCE_CONFIG.liquidityDynamics ?? {};
  const pairLevel = BINANCE_CONFIG.pairConfigs[pair]?.liquidityDynamics ?? {};
  return liquidityDynamicsSchema.parse({ ...global, ...pairLevel });
}

export function limitsForPair(pair: string) {
  const limits = BINANCE_CONFIG.pairConfigs[pair]?.limits;
  return (
    limits ?? {
      maxExposurePct: BINANCE_CONFIG.globalRisk.maxPortfolioExposurePct,
      maxOpenPositions: BINANCE_CONFIG.globalRisk.maxOpenPositions,
      profitabilityMinUsd: BINANCE_CONFIG.globalRisk.defaultProfitabilityMinUsd,
    }
  );
}

export function signalFiltersForPair(pair: string) {
  return BINANCE_CONFIG.pairConfigs[pair]?.signalFilters ?? null;
}

/**
 * Traduit les filtres de signal JSON en paramètres moteur, afin qu'ils
 * surchargent les presets internes (priorité au JSON).
 */
export function jsonParamOverrides(pair: string): Record<string, string | number | boolean> {
  const filters = signalFiltersForPair(pair);
  const limits = limitsForPair(pair);
  const overrides: Record<string, string | number | boolean> = {
    minExpectedNetProfitUsd: limits.profitabilityMinUsd,
  };
  if (!filters) return overrides;
  overrides["allowEarlyEntry"] = filters.allowEarlyEntry;
  overrides["earlyEntryMode"] = filters.allowEarlyEntry ? "aligned_1m_5m" : "off";
  overrides["pullbackEnabled"] = filters.pullbackEnabled;
  overrides["pullbackDepthMax"] = filters.pullbackDepthMaxPct;
  overrides["pullbackMaxDepthPercent"] = filters.pullbackDepthMaxPct;
  overrides["retestWindowCandles"] = filters.retestWindowCandles;
  overrides["minEmaSpreadPercent"] = filters.minEmaSpreadPct;
  overrides["longMinRsi"] = filters.rsiLongMin;
  overrides["longMaxRsi"] = filters.rsiLongMax;
  return overrides;
}
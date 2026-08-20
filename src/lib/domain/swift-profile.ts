/**
 * Profils Swift Trading — matrice fine **paire × stratégie**.
 *
 * Remplace les règles globales par une résolution en cascade :
 *   défaut stratégie  →  profil JSON paire × stratégie  →  override DB
 *   (`pair_strategy_config.params_json`).
 *
 * Module pur : aucune I/O, aucune dépendance serveur. Toute valeur invalide est
 * ignorée et journalisée — un profil ne peut jamais faire tomber le moteur.
 */

import { z } from "zod";

import rawConfig from "@/config/binance-pairs.json";

/** Champs configurables d'un profil (tous optionnels côté JSON / DB). */
const profileFieldsSchema = z.object({
  tradable: z.boolean().optional(),
  /** Net attendu minimum, en devise de règlement, pour autoriser l'ordre. */
  minExpectedNetUsd: z.number().min(0).max(50).optional(),
  /** Confiance minimale exigée par le Co-pilot pour émettre une offre. */
  offerMinConfidence: z.number().min(0).max(100).optional(),
  /** Écart de rentabilité toléré (%) avant rejet dur. */
  netTolerancePct: z.number().min(0).max(100).optional(),
  /** Plancher de volume relatif au minimum configuré (1 = seuil atteint). */
  volumeFloorRatio: z.number().min(0).max(2).optional(),
  /** Nombre de filtres majeurs souples tolérés simultanément. */
  allowedMajorSoft: z.number().int().min(0).max(4).optional(),
  /** Quota d'offres par cycle pour cette combinaison. */
  maxOffersPerCycle: z.number().int().min(0).max(10).optional(),
  /** Codes de blocage que le Co-pilot a le droit de relâcher. */
  relaxableCodes: z.array(z.string()).optional(),
  /** Slippage de base (% du notionnel) hors impact de profondeur. */
  baseSlippagePct: z.number().min(0).max(5).optional(),
  /** Facteur d'impact : slippage additionnel = facteur × (taille / profondeur). */
  depthImpactFactor: z.number().min(0).max(5).optional(),
  /** Plafond absolu du slippage modélisé (% du notionnel). */
  maxSlippagePct: z.number().min(0).max(5).optional(),
  /** Plancher de slippage appliqué même sur carnet très profond (% du notionnel). */
  minSlippagePct: z.number().min(0).max(5).optional(),
  /** Frais maker du provider (0.001 = 0,1 %). */
  makerFeeRate: z.number().min(0).max(0.05).optional(),
  /** Frais taker du provider (0.001 = 0,1 %). */
  takerFeeRate: z.number().min(0).max(0.05).optional(),
  /** Mode d'exécution simulé à l'entrée. */
  entryExecution: z.enum(["maker", "taker"]).optional(),
  /** Mode d'exécution simulé à la sortie. */
  exitExecution: z.enum(["maker", "taker"]).optional(),
});

const swiftProfilesSchema = z.object({
  corePairs: z.array(z.string()).default([]),
  /** Seuil de net attendu appliqué quand aucune règle paire/stratégie n'existe. */
  fallbackMinExpectedNetUsd: z.number().min(0).max(50).optional(),
  /** Modèle de coûts par défaut (frais maker/taker, slippage minimal). */
  costDefaults: profileFieldsSchema
    .pick({
      minSlippagePct: true,
      makerFeeRate: true,
      takerFeeRate: true,
      entryExecution: true,
      exitExecution: true,
    })
    .optional(),
  defaults: z.record(z.string(), profileFieldsSchema).default({}),
  pairs: z.record(z.string(), z.record(z.string(), profileFieldsSchema)).default({}),
});

export type SwiftProfileFields = z.infer<typeof profileFieldsSchema>;

/** Profil entièrement résolu : tous les champs sont garantis présents. */
export interface SwiftProfile {
  key: string;
  pair: string;
  strategy: string;
  tradable: boolean;
  minExpectedNetUsd: number;
  offerMinConfidence: number;
  netTolerancePct: number;
  volumeFloorRatio: number;
  allowedMajorSoft: number;
  maxOffersPerCycle: number;
  relaxableCodes: string[];
  baseSlippagePct: number;
  depthImpactFactor: number;
  maxSlippagePct: number;
  minSlippagePct: number;
  makerFeeRate: number;
  takerFeeRate: number;
  entryExecution: "maker" | "taker";
  exitExecution: "maker" | "taker";
  /** Origine de la valeur la plus prioritaire appliquée. */
  source: "default" | "json" | "db";
}

/** Socle appliqué quand ni la stratégie ni la paire ne déclarent de profil. */
export const BASE_PROFILE: Omit<SwiftProfile, "key" | "pair" | "strategy" | "source"> = {
  tradable: true,
  minExpectedNetUsd: 0.1,
  offerMinConfidence: 60,
  netTolerancePct: 20,
  volumeFloorRatio: 0.6,
  allowedMajorSoft: 1,
  maxOffersPerCycle: 2,
  relaxableCodes: ["rsi_block", "volume_block", "profitability", "profitability_block"],
  baseSlippagePct: 0.02,
  depthImpactFactor: 0.4,
  maxSlippagePct: 0.3,
  minSlippagePct: 0.01,
  makerFeeRate: 0.001,
  takerFeeRate: 0.001,
  entryExecution: "taker",
  exitExecution: "taker",
};

function loadProfiles(): z.infer<typeof swiftProfilesSchema> {
  const parsed = swiftProfilesSchema.safeParse((rawConfig as Record<string, unknown>)["swiftProfiles"] ?? {});
  if (parsed.success) return parsed.data;
  console.error(
    "[swift-profile] bloc swiftProfiles invalide, socle par défaut appliqué",
    parsed.error.issues.map((i) => `${i.path.join(".") || "(racine)"} : ${i.message}`),
  );
  return { corePairs: [], defaults: {}, pairs: {} };
}

const PROFILES = loadProfiles();

/** Paires du noyau Swift Trading réellement tradables. */
export const CORE_PAIRS: string[] = PROFILES.corePairs;

export function isCorePair(pair: string): boolean {
  return CORE_PAIRS.length === 0 || CORE_PAIRS.includes(pair);
}

/** Fallback configurable du seuil de rentabilité nette (JSON → socle). */
export const FALLBACK_MIN_EXPECTED_NET_USD: number =
  PROFILES.fallbackMinExpectedNetUsd ?? BASE_PROFILE.minExpectedNetUsd;

/** Modèle de coûts par défaut résolu depuis le JSON (socle en dernier recours). */
export const COST_DEFAULTS = {
  minSlippagePct: PROFILES.costDefaults?.minSlippagePct ?? BASE_PROFILE.minSlippagePct,
  makerFeeRate: PROFILES.costDefaults?.makerFeeRate ?? BASE_PROFILE.makerFeeRate,
  takerFeeRate: PROFILES.costDefaults?.takerFeeRate ?? BASE_PROFILE.takerFeeRate,
  entryExecution: PROFILES.costDefaults?.entryExecution ?? BASE_PROFILE.entryExecution,
  exitExecution: PROFILES.costDefaults?.exitExecution ?? BASE_PROFILE.exitExecution,
} as const;

/**
 * Socle complet des valeurs de coûts (frais + slippage) : sert de référence
 * pour distinguer un réglage explicite d'une valeur restée au défaut, afin que
 * le barème de l'exchange actif puisse compléter sans rien écraser.
 */
export const PROFILE_COST_BASELINE = {
  ...COST_DEFAULTS,
  baseSlippagePct: BASE_PROFILE.baseSlippagePct,
  depthImpactFactor: BASE_PROFILE.depthImpactFactor,
  maxSlippagePct: BASE_PROFILE.maxSlippagePct,
} as const;

/**
 * Extrait un jeu de champs valide d'un `params_json` libre issu de la base.
 * Les clés inconnues sont ignorées ; les valeurs invalides sont journalisées.
 */
export function profileFieldsFromDb(params: Record<string, unknown> | null | undefined): SwiftProfileFields {
  if (!params) return {};
  const candidate: Record<string, unknown> = {};
  for (const key of Object.keys(profileFieldsSchema.shape)) {
    if (params[key] !== undefined) candidate[key] = params[key];
  }
  if (Object.keys(candidate).length === 0) return {};
  const parsed = profileFieldsSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  console.warn(
    "[swift-profile] override DB ignoré (valeurs invalides)",
    parsed.error.issues.map((i) => `${i.path.join(".")} : ${i.message}`),
  );
  return {};
}

function merge(target: SwiftProfile, fields: SwiftProfileFields, source: SwiftProfile["source"]): SwiftProfile {
  let touched = false;
  const next = { ...target };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    touched = true;
    (next as Record<string, unknown>)[key] = value;
  }
  if (touched) next.source = source;
  return next;
}

/**
 * Résout le profil applicable à une combinaison paire × stratégie.
 *
 * @param dbParams contenu de `pair_strategy_config.params_json` (override).
 */
export function resolveSwiftProfile(
  pair: string,
  strategy: string,
  dbParams?: Record<string, unknown> | null,
): SwiftProfile {
  let profile: SwiftProfile = {
    ...BASE_PROFILE,
    relaxableCodes: [...BASE_PROFILE.relaxableCodes],
    key: `${pair}:${strategy}`,
    pair,
    strategy,
    minExpectedNetUsd: FALLBACK_MIN_EXPECTED_NET_USD,
    ...COST_DEFAULTS,
    tradable: isCorePair(pair),
    source: "default",
  };
  const strategyDefaults = PROFILES.defaults[strategy];
  if (strategyDefaults) profile = merge(profile, strategyDefaults, "default");
  const pairLevel = PROFILES.pairs[pair]?.[strategy];
  if (pairLevel) profile = merge(profile, pairLevel, "json");
  const dbLevel = profileFieldsFromDb(dbParams);
  profile = merge(profile, dbLevel, "db");
  // Le noyau reste la règle finale : une paire hors noyau n'est jamais tradable.
  if (!isCorePair(pair)) profile.tradable = false;
  return profile;
}

/** Code de rejet émis pour une combinaison hors noyau Swift Trading. */
export const NOT_TRADABLE_CODE = "pair_strategy_not_tradable";

/**
 * Point d'entrée unique du seuil de rentabilité nette applicable à une
 * combinaison paire × stratégie (défaut → JSON → override DB).
 */
export function minExpectedNetUsdFor(
  pair: string,
  strategy: string,
  dbParams?: Record<string, unknown> | null,
): number {
  return resolveSwiftProfile(pair, strategy, dbParams).minExpectedNetUsd;
}
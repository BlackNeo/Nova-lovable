/**
 * Sélection du provider de DONNÉES marché par environnement.
 *
 * Module PUR (aucun accès réseau / base) : il lit le bloc additif
 * `dataProviders` de `src/config/binance-pairs.json` et rend le couple
 * `{ primary, fallback }` utilisé par le prétrade pour lire ticker, depth,
 * frais et contraintes de symbole.
 *
 * Règle de sûreté : toute configuration absente, vide ou inconnue retombe sur
 * le provider ACTIF du registre. Binance n'est jamais sélectionné par défaut.
 */

import { z } from "zod";

import rawConfig from "@/config/binance-pairs.json";

/** Codes acceptés dans la configuration (identiques à `providers/types`). */
export const DATA_PROVIDER_CODES = ["bitpanda_fusion", "binance"] as const;
export type DataProviderCode = (typeof DATA_PROVIDER_CODES)[number];

const selectionSchema = z.object({
  primary: z.enum(DATA_PROVIDER_CODES).optional(),
  fallback: z.enum(DATA_PROVIDER_CODES).optional(),
});

const dataProvidersSchema = z.object({
  enabled: z.boolean().default(true),
  defaults: selectionSchema.default({}),
  environments: z.record(z.string(), selectionSchema).default({}),
});

export type DataProvidersConfig = z.infer<typeof dataProvidersSchema>;

/** Périmètre d'où provient la sélection retenue (traçabilité). */
export type DataProviderScope = "environment" | "defaults" | "active_provider";

export interface ResolvedDataProviders {
  /** Provider interrogé en premier pour les données prétrade. */
  primary: DataProviderCode;
  /** Provider de repli si le primaire ne répond pas ou ne connaît pas la donnée. */
  fallback: DataProviderCode;
  /** Origine de la sélection (config environnement, defaults, provider actif). */
  source: DataProviderScope;
  /** Environnement normalisé ayant servi à la résolution. */
  environmentCode: string;
  /** `false` quand le bloc de configuration est explicitement désactivé. */
  enabled: boolean;
}

function parseConfig(input: unknown): DataProvidersConfig {
  const parsed = dataProvidersSchema.safeParse(input ?? {});
  return parsed.success ? parsed.data : dataProvidersSchema.parse({});
}

const CONFIG: DataProvidersConfig = parseConfig(
  (rawConfig as Record<string, unknown>)["dataProviders"],
);

export function getDataProvidersConfig(): DataProvidersConfig {
  return CONFIG;
}

export function isDataProviderCode(value: unknown): value is DataProviderCode {
  return typeof value === "string" && (DATA_PROVIDER_CODES as readonly string[]).includes(value);
}

/**
 * Cascade : `environments[environmentCode]` → `defaults` → provider actif.
 * Le fallback vaut par défaut le provider actif du registre : sans
 * configuration, le comportement est strictement celui d'aujourd'hui.
 */
export function resolveDataProviders(input: {
  environmentCode?: string | null | undefined;
  activeProviderCode?: string | null | undefined;
  config?: DataProvidersConfig | undefined;
}): ResolvedDataProviders {
  const config = input.config ?? CONFIG;
  const environmentCode = (input.environmentCode ?? "").trim() || "simulation";
  const active: DataProviderCode = isDataProviderCode(input.activeProviderCode)
    ? input.activeProviderCode
    : "bitpanda_fusion";

  if (!config.enabled) {
    return { primary: active, fallback: active, source: "active_provider", environmentCode, enabled: false };
  }

  const envSelection = config.environments[environmentCode];
  const primary = envSelection?.primary ?? config.defaults.primary ?? active;
  const fallback = envSelection?.fallback ?? config.defaults.fallback ?? active;
  const source: DataProviderScope = envSelection?.primary
    ? "environment"
    : config.defaults.primary
      ? "defaults"
      : "active_provider";

  return { primary, fallback, source, environmentCode, enabled: true };
}
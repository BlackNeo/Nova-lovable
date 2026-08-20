/**
 * Bloc volume (`volume_block`) — décision en TROIS zones.
 *
 * Module pur, isolé et testable. Il ne touche ni au `profitability_block`,
 * ni au `confidence_block`, ni au `rsi_block`.
 *
 *   ratio >= softRatio (0.80)              -> "ok"                       taille pleine
 *   hardRatio (0.50) <= ratio < softRatio  -> "soft_block_reduced_size"   taille réduite
 *   ratio < hardRatio (0.50)               -> "hard_reject"               aucun ordre
 *
 * Le `ratio` est la position du volume observé par rapport au seuil de
 * référence effectif : `min(vol1m/min1m, vol5m/min5m, relVol/minRelVol)`.
 *
 * Les seuils ne sont jamais codés en dur dans le pipeline : ils sont résolus
 * depuis `volumeZones` dans `src/config/binance-pairs.json`
 * (surcharge paire × stratégie → surcharge paire → défauts stratégie →
 * défauts globaux → constantes de ce module).
 */

import { z } from "zod";

import rawConfig from "@/config/binance-pairs.json";

/** Zone haute : au-dessus, aucun blocage volume. */
export const DEFAULT_VOLUME_SOFT_RATIO = 0.8;
/** Zone basse : en dessous, rejet dur inchangé. */
export const DEFAULT_VOLUME_HARD_RATIO = 0.5;
/** Facteur de taille appliqué au bas de la zone grise (au niveau `hardRatio`). */
export const DEFAULT_VOLUME_MIN_SIZE_FACTOR = 0.5;

export type VolumeZoneStatus = "ok" | "soft_block_reduced_size" | "hard_reject";

export interface VolumeZoneConfig {
  softRatio: number;
  hardRatio: number;
  minSizeFactor: number;
  /** Origine de la configuration retenue (traçabilité). */
  source: "pair_strategy" | "pair" | "strategy" | "defaults" | "builtin";
}

export interface VolumeZoneDecision {
  status: VolumeZoneStatus;
  /** Position du volume mesuré par rapport au seuil de référence (1 = seuil). */
  ratio: number;
  /** Ratio exprimé en pourcentage entier, utilisé dans les codes/raisons. */
  ratioPct: number;
  softRatio: number;
  hardRatio: number;
  /** Multiplicateur appliqué au notionnel (1 = taille pleine, 0 = pas d'ordre). */
  sizeFactor: number;
  /** Notionnel après réduction, si un notionnel de référence a été fourni. */
  volumeAdjustedNotionalUsd: number | null;
  /** Code machine normalisé, journalisé tel quel. */
  code: string;
  reason: string;
  configSource: VolumeZoneConfig["source"];
}

const zoneSchema = z.object({
  softRatio: z.number().gt(0).max(2).optional(),
  hardRatio: z.number().gt(0).max(2).optional(),
  minSizeFactor: z.number().gt(0).max(1).optional(),
});

const volumeZonesSchema = z.object({
  defaults: zoneSchema.default({}),
  strategies: z.record(z.string(), zoneSchema).default({}),
  pairs: z
    .record(z.string(), zoneSchema.extend({ strategies: z.record(z.string(), zoneSchema).default({}) }))
    .default({}),
});

type VolumeZonesConfig = z.infer<typeof volumeZonesSchema>;

function loadZones(): VolumeZonesConfig {
  const parsed = volumeZonesSchema.safeParse((rawConfig as Record<string, unknown>)["volumeZones"] ?? {});
  if (parsed.success) return parsed.data;
  console.error(
    "[volume-decision] bloc volumeZones invalide, seuils par défaut appliqués",
    parsed.error.issues.map((i) => `${i.path.join(".") || "(racine)"} : ${i.message}`),
  );
  return { defaults: {}, strategies: {}, pairs: {} };
}

const ZONES = loadZones();

/** Résout les seuils applicables à une combinaison paire × stratégie. */
export function resolveVolumeZoneConfig(pair: string, strategy?: string): VolumeZoneConfig {
  const pairEntry = ZONES.pairs[pair];
  const pairStrategyEntry = strategy ? pairEntry?.strategies?.[strategy] : undefined;
  const strategyEntry = strategy ? ZONES.strategies[strategy] : undefined;

  const layers: { value: z.infer<typeof zoneSchema> | undefined; source: VolumeZoneConfig["source"] }[] = [
    { value: pairStrategyEntry, source: "pair_strategy" },
    { value: pairEntry, source: "pair" },
    { value: strategyEntry, source: "strategy" },
    { value: ZONES.defaults, source: "defaults" },
  ];

  let source: VolumeZoneConfig["source"] = "builtin";
  const pick = (key: "softRatio" | "hardRatio" | "minSizeFactor", fallback: number): number => {
    for (const layer of layers) {
      const raw = layer.value?.[key];
      if (typeof raw === "number" && Number.isFinite(raw)) {
        if (source === "builtin") source = layer.source;
        return raw;
      }
    }
    return fallback;
  };

  const softRatio = pick("softRatio", DEFAULT_VOLUME_SOFT_RATIO);
  const hardRatioRaw = pick("hardRatio", DEFAULT_VOLUME_HARD_RATIO);
  const minSizeFactor = Math.min(1, Math.max(0.05, pick("minSizeFactor", DEFAULT_VOLUME_MIN_SIZE_FACTOR)));
  // Garde-fou : la zone grise ne peut jamais être inversée.
  const hardRatio = Math.min(hardRatioRaw, softRatio);

  return { softRatio, hardRatio, minSizeFactor, source };
}

export interface VolumeZoneInput {
  pair: string;
  strategy?: string;
  quoteVolume1mUsd: number;
  minQuoteVolume1mUsd: number;
  quoteVolume5mUsd?: number;
  minQuoteVolume5mUsd?: number;
  relativeVolume?: number;
  minRelativeVolume?: number;
  /** Notionnel envisagé avant réduction (pour exposer la taille ajustée). */
  notionalUsd?: number;
  /** Surcharge explicite des seuils (tests, simulation). */
  config?: Partial<Omit<VolumeZoneConfig, "source">>;
}

/** Ratio du volume observé vs seuil de référence effectif (le plus contraignant). */
export function volumeRatioOf(input: VolumeZoneInput): number {
  const ratios: number[] = [];
  if (input.minQuoteVolume1mUsd > 0) ratios.push(input.quoteVolume1mUsd / input.minQuoteVolume1mUsd);
  if (input.minQuoteVolume5mUsd && input.minQuoteVolume5mUsd > 0) {
    ratios.push((input.quoteVolume5mUsd ?? 0) / input.minQuoteVolume5mUsd);
  }
  if (input.minRelativeVolume && input.minRelativeVolume > 0) {
    ratios.push((input.relativeVolume ?? 0) / input.minRelativeVolume);
  }
  const finite = ratios.filter((r) => Number.isFinite(r));
  if (finite.length === 0) return 1;
  return Math.max(0, Math.min(...finite));
}

/**
 * Réduction linéaire dans la zone grise :
 *   ratio = hardRatio -> minSizeFactor
 *   ratio = softRatio -> 1
 */
export function volumeSizeFactor(ratio: number, config: Omit<VolumeZoneConfig, "source">): number {
  if (ratio >= config.softRatio) return 1;
  if (ratio < config.hardRatio) return 0;
  const span = config.softRatio - config.hardRatio;
  if (span <= 0) return config.minSizeFactor;
  const position = (ratio - config.hardRatio) / span;
  return Number((config.minSizeFactor + (1 - config.minSizeFactor) * position).toFixed(4));
}

/** Décision volume en 3 zones. */
export function evaluateVolumeZone(input: VolumeZoneInput): VolumeZoneDecision {
  const resolved = resolveVolumeZoneConfig(input.pair, input.strategy);
  const config = {
    softRatio: input.config?.softRatio ?? resolved.softRatio,
    hardRatio: input.config?.hardRatio ?? resolved.hardRatio,
    minSizeFactor: input.config?.minSizeFactor ?? resolved.minSizeFactor,
  };
  const ratio = Number(volumeRatioOf(input).toFixed(4));
  const ratioPct = Math.round(ratio * 100);
  const sizeFactor = volumeSizeFactor(ratio, config);

  const status: VolumeZoneStatus =
    ratio >= config.softRatio ? "ok" : ratio >= config.hardRatio ? "soft_block_reduced_size" : "hard_reject";

  const notional =
    typeof input.notionalUsd === "number" && Number.isFinite(input.notionalUsd) ? input.notionalUsd : null;
  const volumeAdjustedNotionalUsd = notional !== null ? Number((notional * sizeFactor).toFixed(2)) : null;

  const code =
    status === "ok"
      ? "volume_zone_ok"
      : status === "soft_block_reduced_size"
        ? `volume_soft_block_reduced_size_${ratioPct}pct`
        : `volume_hard_reject_${ratioPct}pct`;

  const reason =
    status === "ok"
      ? `Volume à ${ratioPct} % du seuil (≥ ${Math.round(config.softRatio * 100)} %) : aucun blocage volume, taille pleine.`
      : status === "soft_block_reduced_size"
        ? `Volume à ${ratioPct} % du seuil (zone ${Math.round(config.hardRatio * 100)}–${Math.round(
            config.softRatio * 100,
          )} %) : soft block, taille réduite à ${Math.round(sizeFactor * 100)} %${
            volumeAdjustedNotionalUsd !== null ? ` (${volumeAdjustedNotionalUsd} USD)` : ""
          }.`
        : `Volume à ${ratioPct} % du seuil (< ${Math.round(config.hardRatio * 100)} %) : liquidité insuffisante, rejet dur.`;

  return {
    status,
    ratio,
    ratioPct,
    softRatio: config.softRatio,
    hardRatio: config.hardRatio,
    sizeFactor,
    volumeAdjustedNotionalUsd,
    code,
    reason,
    configSource: resolved.source,
  };
}

/** true pour tous les codes de blocage relevant du bloc volume. */
export function isVolumeBlockCode(code: string): boolean {
  return (
    code === "volume_block" || code.startsWith("binance_quote_volume") || code === "binance_relative_volume_below_min"
  );
}
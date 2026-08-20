/**
 * Seuil de confiance du `confidence_block` — résolution **paire × stratégie**.
 *
 * Ce module est purement additif : il n'altère ni le `profitability_block`,
 * ni le `volume_block`, ni le `rsi_block`. Il remplace uniquement le calcul
 * du seuil comparé à la confiance dans `copilotArbitrate`.
 *
 * Cascade de résolution (du plus prioritaire au plus général) :
 *   1. `confidenceThresholds.pairs[pair][strategy]` (config manuelle explicite)
 *   2. `confidenceThresholds.defaults[strategy]`
 *   3. `profile.offerMinConfidence` (matrice Swift existante)
 *   4. seuil de tier hérité (`tierThreshold`)
 *   5. `DEFAULT_OFFER_MIN_CONFIDENCE` (72)
 *
 * ---------------------------------------------------------------------------
 * ACTIVATION FUTURE DE L'AJUSTEMENT UCB
 * ---------------------------------------------------------------------------
 * `calculateUCBThreshold()` est écrite et testable mais **n'est branchée nulle
 * part** dans le pipeline de décision. Pour l'activer plus tard :
 *   1. charger les stats via `loadConfidenceStats(pair, strategy)`
 *      (`src/lib/domain/confidence-store.server.ts`) en amont de l'arbitrage ;
 *   2. passer le résultat à `resolveConfidenceThreshold` via l'option `stats`
 *      ET activer l'option `enableUcb: true` ;
 *   3. la valeur retournée deviendra `{ value, source: "ucb" }` dès que le
 *      nombre d'échantillons dépasse `UCB_MIN_SAMPLES`.
 * Aucun autre changement n'est nécessaire : le point d'application se trouve
 * dans le bloc `if (options.enableUcb ...)` ci-dessous.
 */

import { z } from "zod";

import rawConfig from "@/config/binance-pairs.json";

/** Fallback global exigé quand aucune configuration ne s'applique. */
export const DEFAULT_OFFER_MIN_CONFIDENCE = 72;

/** Bornes de sécurité de tout seuil ajusté automatiquement. */
export const UCB_MIN_THRESHOLD = 50;
export const UCB_MAX_THRESHOLD = 80;
/** Échantillons minimum avant qu'un ajustement UCB soit statistiquement admis. */
export const UCB_MIN_SAMPLES = 20;

const thresholdsSchema = z.object({
  default: z.number().min(0).max(100).optional(),
  defaults: z.record(z.string(), z.number().min(0).max(100)).default({}),
  pairs: z.record(z.string(), z.record(z.string(), z.number().min(0).max(100))).default({}),
});

function loadThresholds(): z.infer<typeof thresholdsSchema> {
  const parsed = thresholdsSchema.safeParse(
    (rawConfig as Record<string, unknown>)["confidenceThresholds"] ?? {},
  );
  if (parsed.success) return parsed.data;
  console.error(
    "[confidence-threshold] bloc confidenceThresholds invalide, fallback 72 appliqué",
    parsed.error.issues.map((i) => `${i.path.join(".") || "(racine)"} : ${i.message}`),
  );
  return { defaults: {}, pairs: {} };
}

const THRESHOLDS = loadThresholds();

/** Origine du seuil retenu — tracée dans la raison de décision. */
export type ConfidenceThresholdSource = "pair_strategy" | "strategy" | "profile" | "tier" | "default" | "ucb";

export interface ConfidenceThresholdResult {
  value: number;
  source: ConfidenceThresholdSource;
  /** Libellé lisible pour les logs et l'analyse ex-post. */
  label: string;
}

/** Statistiques observées pour une combinaison paire × stratégie. */
export interface ConfidencePerformanceStats {
  pair: string;
  strategy: string;
  tradesCount: number;
  winsCount: number;
  winRate: number;
  avgPnlUsd: number;
  currentThreshold: number;
}

const SOURCE_LABELS: Record<ConfidenceThresholdSource, string> = {
  pair_strategy: "config paire/stratégie",
  strategy: "config stratégie",
  profile: "profil Swift",
  tier: "tier de paire",
  default: `défaut ${DEFAULT_OFFER_MIN_CONFIDENCE}`,
  ucb: "ajustement UCB",
};

export interface ResolveConfidenceOptions {
  /** Seuil issu du profil Swift paire × stratégie (`offerMinConfidence`). */
  profileThreshold?: number | null;
  /** Seuil hérité du tier de paire (favored / standard / strict). */
  tierThreshold?: number | null;
  /** Stats de performance — utilisées uniquement si `enableUcb` est vrai. */
  stats?: ConfidencePerformanceStats | null;
  /** Interrupteur d'activation de l'ajustement UCB (désactivé en production). */
  enableUcb?: boolean;
}

/**
 * Résout le seuil de confiance applicable à une combinaison paire × stratégie.
 * Le seuil reste **piloté par configuration manuelle** tant que `enableUcb`
 * n'est pas explicitement passé à `true`.
 */
export function resolveConfidenceThreshold(
  pair: string,
  strategy: string,
  options: ResolveConfidenceOptions = {},
): ConfidenceThresholdResult {
  const pairLevel = THRESHOLDS.pairs[pair]?.[strategy];
  const strategyLevel = THRESHOLDS.defaults[strategy];

  let value: number;
  let source: ConfidenceThresholdSource;

  if (typeof pairLevel === "number") {
    value = pairLevel;
    source = "pair_strategy";
  } else if (typeof strategyLevel === "number") {
    value = strategyLevel;
    source = "strategy";
  } else if (typeof options.profileThreshold === "number") {
    value = options.profileThreshold;
    source = "profile";
  } else if (typeof options.tierThreshold === "number") {
    value = options.tierThreshold;
    source = "tier";
  } else {
    value = THRESHOLDS.default ?? DEFAULT_OFFER_MIN_CONFIDENCE;
    source = "default";
  }

  // Point d'application unique de l'ajustement automatique (désactivé par défaut).
  if (options.enableUcb && options.stats) {
    const ucb = calculateUCBThreshold(options.stats, { configuredThreshold: value });
    if (ucb.applicable) {
      return { value: ucb.suggestedThreshold, source: "ucb", label: SOURCE_LABELS.ucb };
    }
  }

  return { value, source, label: SOURCE_LABELS[source] };
}

export interface UcbResult {
  /** Seuil suggéré, borné entre `UCB_MIN_THRESHOLD` et `UCB_MAX_THRESHOLD`. */
  suggestedThreshold: number;
  /** Borne supérieure de confiance calculée (win rate + terme d'exploration). */
  bound: number;
  samples: number;
  /** true seulement si l'échantillon est suffisant pour ajuster le seuil. */
  applicable: boolean;
  /** Toujours false : la fonction n'est jamais branchée automatiquement. */
  applied: false;
  reason: string;
}

/**
 * Ajustement de type Upper Confidence Bound — **non branché** dans la décision.
 *
 * Principe : plus une combinaison est performante et échantillonnée, plus son
 * seuil de confiance peut être abaissé ; une combinaison peu performante voit
 * son seuil remonter. Le terme d'exploration `sqrt(2·ln(total)/samples)`
 * protège les combinaisons encore peu observées.
 */
export function calculateUCBThreshold(
  stats: ConfidencePerformanceStats,
  options: { configuredThreshold?: number; totalTrades?: number; minSamples?: number } = {},
): UcbResult {
  const configured = options.configuredThreshold ?? stats.currentThreshold ?? DEFAULT_OFFER_MIN_CONFIDENCE;
  const samples = Math.max(0, Math.round(stats.tradesCount));
  const minSamples = options.minSamples ?? UCB_MIN_SAMPLES;
  const total = Math.max(options.totalTrades ?? samples, samples, 1);

  if (samples < minSamples) {
    return {
      suggestedThreshold: configured,
      bound: 0,
      samples,
      applicable: false,
      applied: false,
      reason: `Échantillon insuffisant (${samples} < ${minSamples}) : seuil configuré conservé.`,
    };
  }

  const winRate = Math.min(1, Math.max(0, stats.winRate));
  const exploration = Math.sqrt((2 * Math.log(total)) / samples);
  const bound = winRate + exploration;
  // bound ≈ 0.5 → seuil neutre ; bound élevé → seuil abaissé (combinaison fiable).
  const raw = configured - (bound - 0.5) * 20;
  const suggestedThreshold = Math.round(Math.min(UCB_MAX_THRESHOLD, Math.max(UCB_MIN_THRESHOLD, raw)));

  return {
    suggestedThreshold,
    bound,
    samples,
    applicable: true,
    applied: false,
    reason: `UCB ${bound.toFixed(3)} sur ${samples} trades : seuil suggéré ${suggestedThreshold} (configuré ${configured}).`,
  };
}
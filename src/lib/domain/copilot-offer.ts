/**
 * Mode "offer" (soft-pass, tier favored) présenté comme une RECOMMANDATION.
 *
 * Purement additif : ce module ne modifie aucun block déjà refactorisé
 * (profitability, confidence, volume, RSI). Il décrit l'objet recommandation,
 * son expiration, la traduction en clair des filtres assouplis, et le point
 * d'extension unique de l'exécution automatique (`shouldAutoExecuteOffer`).
 */

export type CopilotOfferStatus = "pending" | "executed" | "dismissed" | "expired";

export interface CopilotOffer {
  id: string;
  pair: string;
  strategy: string;
  regime: string | null;
  status: CopilotOfferStatus;
  expectedNetPnlUsd: number;
  confidence: number;
  requiredConfidence: number;
  softPassed: string[];
  copilotReason: string | null;
  entryPrice: number;
  notionalUsd: number;
  sizeReductionFactor: number;
  takeProfit: number | null;
  stopLoss: number | null;
  environmentCode: string;
  expiresAt: string;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  positionId: string | null;
}

/** Durée de vie d'une recommandation : au-delà, le prix n'est plus fiable. */
export const OFFER_TTL_MINUTES = 5;

export function isOfferExpired(offer: Pick<CopilotOffer, "expiresAt">, now: Date = new Date()): boolean {
  return new Date(offer.expiresAt).getTime() <= now.getTime();
}

/** Profil de risque du mode auto favored. Désactivé tant qu'il n'est pas rempli. */
export interface AutoFavoredProfile {
  /** Interrupteur maître. Toujours faux par défaut. */
  enabled: boolean;
  /** Taille de position maximale autorisée en exécution automatique (USD). */
  maxNotionalUsd: number | null;
  /** Marge de confiance exigée EN PLUS du seuil du confidence_block. */
  extraConfidence: number | null;
  /** Nombre maximal d'exécutions automatiques par heure. */
  maxExecutionsPerHour: number | null;
}

/** Défaut produit : mode conseil uniquement. */
export const DEFAULT_AUTO_FAVORED_PROFILE: AutoFavoredProfile = {
  enabled: false,
  maxNotionalUsd: null,
  extraConfidence: null,
  maxExecutionsPerHour: null,
};

export const AUTO_FAVORED_STORAGE_KEY = "nova.copilot.autoFavored";

export function normalizeAutoFavoredProfile(raw: unknown): AutoFavoredProfile {
  if (!raw || typeof raw !== "object") return DEFAULT_AUTO_FAVORED_PROFILE;
  const value = raw as Partial<AutoFavoredProfile>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
  return {
    enabled: value.enabled === true,
    maxNotionalUsd: num(value.maxNotionalUsd),
    extraConfidence: typeof value.extraConfidence === "number" && value.extraConfidence >= 0 ? value.extraConfidence : null,
    maxExecutionsPerHour: num(value.maxExecutionsPerHour),
  };
}

/** Le profil est complet uniquement si les trois garde-fous sont renseignés. */
export function isAutoFavoredProfileComplete(profile: AutoFavoredProfile): boolean {
  return (
    profile.maxNotionalUsd !== null && profile.extraConfidence !== null && profile.maxExecutionsPerHour !== null
  );
}

export interface AutoExecuteInput {
  profile: AutoFavoredProfile;
  tier: string;
  confidence: number;
  requiredConfidence: number;
  notionalUsd: number;
  executionsLastHour: number;
}

export interface AutoExecuteVerdict {
  execute: boolean;
  reason: string;
  code:
    | "auto_mode_disabled"
    | "risk_profile_incomplete"
    | "tier_not_favored"
    | "confidence_margin_missing"
    | "notional_above_max"
    | "hourly_quota_reached"
    | "auto_execute_allowed";
}

/**
 * POINT D'EXTENSION UNIQUE de l'exécution automatique d'un "offer".
 * Tant que le toggle est désactivé ou le profil de risque incomplet, la
 * réponse est toujours "ne pas exécuter" : l'offre reste un conseil.
 */
export function shouldAutoExecuteOffer(input: AutoExecuteInput): AutoExecuteVerdict {
  const { profile } = input;
  if (!profile.enabled) {
    return { execute: false, code: "auto_mode_disabled", reason: "Mode auto favored désactivé : recommandation seulement." };
  }
  if (!isAutoFavoredProfileComplete(profile)) {
    return {
      execute: false,
      code: "risk_profile_incomplete",
      reason: "Profil de risque incomplet : aucune exécution automatique possible.",
    };
  }
  if (input.tier !== "favored") {
    return { execute: false, code: "tier_not_favored", reason: `Paire hors tier favored (${input.tier}).` };
  }
  if (input.confidence < input.requiredConfidence + (profile.extraConfidence ?? 0)) {
    return {
      execute: false,
      code: "confidence_margin_missing",
      reason: `Confiance ${input.confidence} < ${input.requiredConfidence} + marge ${profile.extraConfidence}.`,
    };
  }
  if (input.notionalUsd > (profile.maxNotionalUsd ?? 0)) {
    return {
      execute: false,
      code: "notional_above_max",
      reason: `Taille ${input.notionalUsd} USD au-dessus du maximum auto ${profile.maxNotionalUsd} USD.`,
    };
  }
  if (input.executionsLastHour >= (profile.maxExecutionsPerHour ?? 0)) {
    return {
      execute: false,
      code: "hourly_quota_reached",
      reason: `Quota horaire atteint (${input.executionsLastHour}/${profile.maxExecutionsPerHour}).`,
    };
  }
  return { execute: true, code: "auto_execute_allowed", reason: "Profil de risque respecté : exécution automatique." };
}

const SOFT_PASS_LABELS: Record<string, string> = {
  rsi_block: "RSI hors zone, toléré par le régime de marché",
  rsi_soft_pass: "RSI hors zone, toléré par le régime de marché",
  profitability_block: "Gain net attendu proche du minimum requis",
  binance_quote_volume_1m_below_min: "Volume 1 min sous le seuil de référence",
  binance_quote_volume_5m_below_min: "Volume 5 min sous le seuil de référence",
  binance_relative_volume_below_min: "Volume relatif 1 min / 5 min faible",
  binance_depth_below_min: "Profondeur du carnet légèrement insuffisante",
  binance_spread_above_max: "Spread légèrement au-dessus de la limite",
};

/** Traduction en clair d'un filtre assoupli, pour la carte de recommandation. */
export function softPassLabel(code: string): string {
  if (SOFT_PASS_LABELS[code]) return SOFT_PASS_LABELS[code]!;
  const reduced = code.match(/^volume_soft_block_reduced_size_(\d+)pct$/);
  if (reduced) return `Volume à ${reduced[1]} % du seuil — taille réduite`;
  return code.replace(/_/g, " ");
}
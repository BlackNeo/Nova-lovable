/**
 * Machine d'état explicite du cycle signal → ordre simulé → position.
 * Chaque statut appartient à une famille : technique (diagnostic), business
 * (décision de trading) ou exécution (cycle de vie de l'ordre).
 */

export type SignalStatus =
  | "detected"
  | "invalid_market_data"
  | "skipped_unfundable"
  | "skipped_exposure_locked"
  | "rejected_profitability"
  | "rejected_provider_limit"
  | "rejected_risk"
  | "approved_for_simulation"
  | "simulated_open"
  | "simulated_closed"
  | "live_ready"
  | "live_sent"
  | "live_rejected";

export type SignalFamily = "technical" | "business" | "execution";

export const SIGNAL_STATUS_FAMILY: Record<SignalStatus, SignalFamily> = {
  detected: "business",
  invalid_market_data: "technical",
  skipped_unfundable: "technical",
  skipped_exposure_locked: "technical",
  rejected_profitability: "business",
  rejected_provider_limit: "business",
  rejected_risk: "business",
  approved_for_simulation: "execution",
  simulated_open: "execution",
  simulated_closed: "execution",
  live_ready: "execution",
  live_sent: "execution",
  live_rejected: "execution",
};

export const SIGNAL_STATUS_LABELS: Record<SignalStatus, string> = {
  detected: "Signal détecté",
  invalid_market_data: "Données de marché invalides",
  skipped_unfundable: "Non finançable",
  skipped_exposure_locked: "Entrées gelées (exposition)",
  rejected_profitability: "Profitabilité insuffisante",
  rejected_provider_limit: "Contrainte Bitpanda",
  rejected_risk: "Risque trop élevé",
  approved_for_simulation: "Validé pour simulation",
  simulated_open: "Ordre simulé ouvert",
  simulated_closed: "Ordre simulé clôturé",
  live_ready: "Prêt pour envoi réel",
  live_sent: "Ordre réel envoyé",
  live_rejected: "Ordre réel refusé",
};

/** Les statuts techniques ne doivent jamais être présentés comme des rejets de trading. */
export function isTechnicalStatus(status: SignalStatus): boolean {
  return SIGNAL_STATUS_FAMILY[status] === "technical";
}

/* ------------------------------------------------------------ verrou d'exécution */

export type LockScope = "global" | "pair" | "strategy";

export interface ExecutionLock {
  reason: string;
  startedAt: string;
  scope: LockScope;
  target?: string;
  autoReleaseConditions: string[];
  skipped: number;
}

export interface AggregatedSkip {
  status: SignalStatus;
  reason: string;
  count: number;
  lastAt: string;
  pairs: string[];
}

/** Résumé lisible d'une série d'événements répétitifs. */
export function summarizeSkips(skips: readonly AggregatedSkip[]): string[] {
  return skips
    .filter((s) => s.count > 0)
    .map((s) => `${SIGNAL_STATUS_LABELS[s.status]} — ${s.reason} (${s.count} évaluation(s) ignorée(s)).`);
}
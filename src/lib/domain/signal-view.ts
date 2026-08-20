/**
 * Projection d'affichage d'un signal : tout ce qui est montré dans une card
 * Signaux dérive de cette fonction, jamais d'une valeur calculée dans le JSX.
 *
 * Règle : aucune valeur non validée ne peut atteindre l'écran. Les prix
 * invalides (0, 0.000001, NaN, absent) deviennent « indisponible » et la card
 * bascule en mode dégradé plutôt que d'afficher un plan partiel incohérent.
 */

import { isValidPrice } from "./price-guard";
import type { Signal } from "./types";

export type SignalBadgeTone = "success" | "warning" | "primary" | "neutral" | "danger";

export interface SignalBadge {
  label: string;
  tone: SignalBadgeTone;
}

export interface SignalView {
  /** Prix issus de la source canonique (moteur), déjà validés. */
  entryPrice: number | null;
  currentPrice: number | null;
  targetPrice: number | null;
  takeProfit: number | null;
  stopLoss: number | null;
  /** Horodatage moteur retenu pour la card. */
  refreshedAt: string | null;
  /** Ancienneté en secondes, null si horodatage inexploitable. */
  ageSeconds: number | null;
  /** Le plan (entrée + objectif) est-il exploitable ? */
  planUsable: boolean;
  /** Résumé lisible des données manquantes (vide si tout est valide). */
  validityIssues: string[];
  badges: SignalBadge[];
}

function pick(value: unknown): number | null {
  return isValidPrice(value) ? (value as number) : null;
}

function ageOf(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, Math.round((now - parsed) / 1000));
}

/**
 * Statut affiché : robuste aux champs qui arrivent en retard (un signal encore
 * partiel ne doit jamais apparaître comme « approuvé » par défaut).
 */
export function signalBadges(signal: Signal): SignalBadge[] {
  const badges: SignalBadge[] = [];
  if (signal.status === "rejected") {
    badges.push({ label: "Rejeté", tone: "warning" });
  } else if (signal.simulatedOrderId) {
    badges.push({ label: "Ordre simulé créé", tone: "primary" });
  } else if (signal.status === "confirmed") {
    badges.push({ label: "Approuvé", tone: "success" });
  } else {
    badges.push({ label: "En cours d'évaluation", tone: "neutral" });
  }

  if (signal.simulated === true) {
    badges.push({ label: "Simulé", tone: "neutral" });
  } else if (signal.simulated === false) {
    badges.push({ label: "Réel", tone: "danger" });
  } else {
    badges.push({ label: "Mode indisponible", tone: "neutral" });
  }
  return badges;
}

export function buildSignalView(
  signal: Signal,
  snapshot?: { price?: number | null; updatedAt?: string | null } | null,
  now: number = Date.now(),
): SignalView {
  const entryPrice = pick(signal.entryPrice);
  const currentPrice = pick(snapshot?.price) ?? pick(signal.currentPrice);
  const targetPrice = pick(signal.targetPrice);
  const takeProfit = pick(signal.takeProfit);
  const stopLoss = pick(signal.stopLoss);
  const refreshedAt = snapshot?.updatedAt ?? signal.createdAt ?? null;

  const validityIssues: string[] = [];
  if (!entryPrice) validityIssues.push("Prix d'entrée indisponible car donnée moteur manquante");
  if (!currentPrice) validityIssues.push("Prix actuel indisponible car tick moteur manquant");
  if (!targetPrice) validityIssues.push("Objectif attendu indisponible car donnée moteur manquante");
  if (!takeProfit || !stopLoss) validityIssues.push("TP/SL indisponible car donnée manquante");

  return {
    entryPrice,
    currentPrice,
    targetPrice,
    takeProfit,
    stopLoss,
    refreshedAt,
    ageSeconds: ageOf(refreshedAt, now),
    planUsable: Boolean(entryPrice && targetPrice),
    validityIssues,
    badges: signalBadges(signal),
  };
}

/** Marqueur « rafraîchi à Xs » aligné sur l'horodatage moteur. */
export function freshnessLabel(ageSeconds: number | null): string {
  if (ageSeconds === null) return "rafraîchissement indisponible";
  if (ageSeconds < 60) return `rafraîchi à ${ageSeconds}s`;
  return `rafraîchi il y a ${Math.round(ageSeconds / 60)} min`;
}
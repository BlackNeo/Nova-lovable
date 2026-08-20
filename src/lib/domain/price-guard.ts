/**
 * Garde-fous de validité des prix.
 *
 * Règle absolue : mieux vaut « marché indisponible / données invalides » que
 * générer un faux plan de trade. Aucune valeur placeholder (0, 0.000001, NaN)
 * ne doit franchir cette barrière.
 */

/** Valeur historiquement injectée comme prix de repli — désormais interdite. */
export const PLACEHOLDER_PRICE = 0.000001;

export type PriceIssue =
  | "missingTicker"
  | "missingCandles"
  | "staleCandles"
  | "staleTicker"
  | "invalidOrderbook"
  | "placeholderPriceDetected"
  | "invalidRiskDistance"
  | "invalidTpSlComputation";

export const PRICE_ISSUE_LABELS: Record<PriceIssue, string> = {
  missingTicker: "Ticker absent",
  missingCandles: "Bougies absentes",
  staleCandles: "Bougies périmées",
  staleTicker: "Ticker périmé",
  invalidOrderbook: "Carnet d'ordres invalide",
  placeholderPriceDetected: "Prix placeholder détecté",
  invalidRiskDistance: "Distance de stop invalide",
  invalidTpSlComputation: "Calcul TP/SL incohérent",
};

/** Un prix n'est exploitable que s'il est fini, strictement positif et non placeholder. */
export function isValidPrice(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (value <= 0) return false;
  if (Math.abs(value - PLACEHOLDER_PRICE) < PLACEHOLDER_PRICE / 10) return false;
  return value > PLACEHOLDER_PRICE * 10;
}

export function isFresh(timestamp: string | null | undefined, maxAgeMs: number): boolean {
  if (!timestamp) return false;
  const parsed = Date.parse(timestamp);
  if (Number.isNaN(parsed)) return false;
  return Date.now() - parsed <= maxAgeMs;
}

export interface TradePlan {
  direction: "long" | "short";
  entryPrice: number;
  takeProfit: number;
  stopLoss: number;
}

/**
 * Valide un plan de trade complet. Retourne l'anomalie détectée, ou null si le
 * plan est exécutable.
 */
export function validateTradePlan(plan: TradePlan): PriceIssue | null {
  if (!isValidPrice(plan.entryPrice) || !isValidPrice(plan.takeProfit) || !isValidPrice(plan.stopLoss)) {
    return "placeholderPriceDetected";
  }
  const longSide = plan.direction === "long";
  const tpCoherent = longSide ? plan.takeProfit > plan.entryPrice : plan.takeProfit < plan.entryPrice;
  const slCoherent = longSide ? plan.stopLoss < plan.entryPrice : plan.stopLoss > plan.entryPrice;
  if (!tpCoherent || !slCoherent) return "invalidTpSlComputation";
  const riskDistance = Math.abs(plan.entryPrice - plan.stopLoss) / plan.entryPrice;
  if (!Number.isFinite(riskDistance) || riskDistance < 0.0005 || riskDistance > 0.5) return "invalidRiskDistance";
  return null;
}
/**
 * Décision RSI contextuelle : le RSI n'est plus un verrou binaire.
 *
 * Le même RSI peut être bloquant en marché neutre et acceptable en régime
 * haussier confirmé (surtout sur un breakout ATR). Ce module est la source
 * unique de vérité : il classe la situation (`zone`), produit un statut
 * explicite (`allow | soft_block | hard_block`) et une liste de raisons
 * normalisées exploitables par le moteur, le Co-pilot et la journalisation.
 *
 * Module pur : aucune dépendance réseau / base.
 */

export type RsiDecisionStatus = "allow" | "soft_block" | "hard_block";

export type RsiZone =
  | "aligned"
  | "neutral"
  | "weak_oversold"
  | "weak_overbought"
  | "extreme_oversold"
  | "extreme_overbought";

export type RsiReasonKind = "block" | "relax" | "context";

export interface RsiDecisionReason {
  /** Code machine stable, journalisable et filtrable. */
  code: string;
  kind: RsiReasonKind;
  /** Libellé court lisible. */
  label: string;
  /** Explication chiffrée. */
  detail: string;
}

export interface RsiDecision {
  status: RsiDecisionStatus;
  zone: RsiZone;
  /** Seuil configuré (longMinRsi / shortMaxRsi). */
  threshold: number;
  /** Seuil réellement appliqué après tolérance de régime + stratégie. */
  effectiveThreshold: number;
  /** Points de tolérance accordés par le régime et la stratégie. */
  tolerancePoints: number;
  /** Écart signé en points par rapport au seuil configuré (négatif = en défaut). */
  gapPoints: number;
  /** true uniquement pour un hard_block : seul cas où le setup est refusé. */
  blocking: boolean;
  reasons: RsiDecisionReason[];
}

export type RsiRegime =
  | "BULL_RUN"
  | "BULL_RUN_SOFT"
  | "NEUTRAL"
  | "BEAR_MARKET_SOFT"
  | "BEAR_MARKET"
  | (string & {});

/** Tolérance de base (points de RSI) accordée par régime, dans le sens du trade. */
const REGIME_TOLERANCE: Record<string, { with: number; against: number }> = {
  BULL_RUN: { with: 8, against: 0 },
  BULL_RUN_SOFT: { with: 5, against: 0.5 },
  NEUTRAL: { with: 2, against: 2 },
  BEAR_MARKET_SOFT: { with: 5, against: 0.5 },
  BEAR_MARKET: { with: 8, against: 0 },
};

/** Bonus stratégie accordé uniquement quand le régime va dans le sens du trade. */
const STRATEGY_BONUS: Record<string, number> = {
  "breakout-atr": 4,
  "swift-custom": 2,
};

/** Zones extrêmes : jamais assouplies, quelle que soit la rentabilité. */
export const RSI_EXTREME_OVERBOUGHT = 78;
export const RSI_EXTREME_OVERSOLD = 22;

/** Au-delà de cet écart au seuil, l'écart RSI n'est plus considéré comme « weak ». */
const WEAK_GAP_MAX = 14;

export interface RsiDecisionInput {
  pair: string;
  strategy: string;
  direction: "long" | "short";
  rsi: number;
  /** Régime de marché de la paire (market_regime_cache). */
  regime?: RsiRegime | null;
  /** Seuil configuré pour la stratégie. */
  longMinRsi?: number;
  shortMaxRsi?: number;
  /** Plafond optionnel côté long (ema-rsi-5m). */
  longMaxRsi?: number;
  /** Net attendu et seuil pair × stratégie : autorisent la dégradation en soft. */
  expectedNetPnlUsd?: number;
  minExpectedNetUsd?: number;
}

function regimeFavors(regime: string, direction: "long" | "short"): boolean {
  const bullish = regime === "BULL_RUN" || regime === "BULL_RUN_SOFT";
  const bearish = regime === "BEAR_MARKET" || regime === "BEAR_MARKET_SOFT";
  return direction === "long" ? bullish : bearish;
}

function round(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * Évalue le RSI en contexte. Ne renvoie jamais d'exception : une entrée
 * invalide donne un `allow` neutre avec une raison de contexte.
 */
export function evaluateRsi(input: RsiDecisionInput): RsiDecision {
  const regime = (input.regime ?? "NEUTRAL") || "NEUTRAL";
  const direction = input.direction;
  const threshold = direction === "long" ? (input.longMinRsi ?? 50) : (input.shortMaxRsi ?? 50);
  const rsi = input.rsi;
  const reasons: RsiDecisionReason[] = [];

  const base: Omit<RsiDecision, "status" | "zone" | "reasons"> = {
    threshold: round(threshold),
    effectiveThreshold: round(threshold),
    tolerancePoints: 0,
    gapPoints: 0,
    blocking: false,
  };

  if (!Number.isFinite(rsi) || !Number.isFinite(threshold)) {
    return {
      ...base,
      status: "allow",
      zone: "neutral",
      reasons: [
        { code: "rsi_unavailable", kind: "context", label: "RSI indisponible", detail: "RSI ou seuil non exploitable : filtre neutralisé." },
      ],
    };
  }

  const favors = regimeFavors(regime, direction);
  const tol = REGIME_TOLERANCE[regime] ?? REGIME_TOLERANCE["NEUTRAL"]!;
  const regimeTolerance = favors ? tol.with : tol.against;
  const strategyBonus = favors ? (STRATEGY_BONUS[input.strategy] ?? 0) : 0;
  const tolerancePoints = round(regimeTolerance + strategyBonus);
  const effectiveThreshold =
    direction === "long" ? round(threshold - tolerancePoints) : round(threshold + tolerancePoints);
  const gapPoints = round(direction === "long" ? rsi - threshold : threshold - rsi);

  const common = {
    threshold: round(threshold),
    effectiveThreshold,
    tolerancePoints,
    gapPoints,
  };

  reasons.push({
    code: "rsi_regime_context",
    kind: "context",
    label: `Régime ${regime}`,
    detail: `RSI ${rsi.toFixed(1)} · seuil ${threshold.toFixed(1)} · tolérance ${tolerancePoints.toFixed(1)} pt${
      strategyBonus > 0 ? ` (dont ${strategyBonus} pt stratégie ${input.strategy})` : ""
    } → seuil effectif ${effectiveThreshold.toFixed(1)}.`,
  });

  // 1) Extrêmes : hard block inconditionnel.
  if (direction === "long" && rsi >= RSI_EXTREME_OVERBOUGHT) {
    reasons.push({
      code: "rsi_extreme_overbought",
      kind: "block",
      label: "Surachat extrême",
      detail: `RSI ${rsi.toFixed(1)} ≥ ${RSI_EXTREME_OVERBOUGHT} : entrée long trop tardive, aucun assouplissement possible.`,
    });
    return { ...common, status: "hard_block", zone: "extreme_overbought", blocking: true, reasons };
  }
  if (direction === "short" && rsi <= RSI_EXTREME_OVERSOLD) {
    reasons.push({
      code: "rsi_extreme_oversold",
      kind: "block",
      label: "Survente extrême",
      detail: `RSI ${rsi.toFixed(1)} ≤ ${RSI_EXTREME_OVERSOLD} : entrée short trop tardive, aucun assouplissement possible.`,
    });
    return { ...common, status: "hard_block", zone: "extreme_oversold", blocking: true, reasons };
  }

  // 2) Plafond optionnel côté long (ema-rsi-5m) : traité comme surchauffe.
  if (direction === "long" && Number.isFinite(input.longMaxRsi) && rsi > (input.longMaxRsi as number)) {
    reasons.push({
      code: "rsi_above_max",
      kind: "block",
      label: "RSI au-dessus du plafond",
      detail: `RSI ${rsi.toFixed(1)} > plafond ${(input.longMaxRsi as number).toFixed(1)} : momentum déjà consommé.`,
    });
    return { ...common, status: "hard_block", zone: "weak_overbought", blocking: true, reasons };
  }

  // 3) RSI conforme au seuil configuré.
  if (gapPoints >= 0) {
    reasons.push({
      code: "rsi_aligned",
      kind: "context",
      label: "RSI conforme",
      detail: `RSI ${rsi.toFixed(1)} respecte le seuil ${threshold.toFixed(1)} (marge ${gapPoints.toFixed(1)} pt).`,
    });
    return { ...common, status: "allow", zone: "aligned", blocking: false, reasons };
  }

  const shortfall = round(-gapPoints);
  const zone: RsiZone = direction === "long" ? "weak_oversold" : "weak_overbought";

  // 4) Dans la tolérance de régime : accepté, avec raison d'assouplissement.
  if (shortfall <= tolerancePoints) {
    reasons.push({
      code: favors ? "rsi_regime_relaxed" : "rsi_within_tolerance",
      kind: "relax",
      label: favors ? "Assoupli par le régime" : "Écart dans la tolérance",
      detail: `RSI ${rsi.toFixed(1)} en défaut de ${shortfall.toFixed(1)} pt mais dans la tolérance ${tolerancePoints.toFixed(
        1,
      )} pt du régime ${regime}${strategyBonus > 0 ? ` et de la stratégie ${input.strategy}` : ""}.`,
    });
    return { ...common, status: "allow", zone, blocking: false, reasons };
  }

  reasons.push({
    code: "rsi_below_threshold",
    kind: "block",
    label: direction === "long" ? "RSI sous le seuil" : "RSI au-dessus du seuil",
    detail: `RSI ${rsi.toFixed(1)} en défaut de ${shortfall.toFixed(1)} pt face au seuil effectif ${effectiveThreshold.toFixed(1)}.`,
  });

  // 5) Écart modéré : soft block (avertissement) plutôt que refus sec.
  const weak = shortfall <= WEAK_GAP_MAX;
  const netOk =
    Number.isFinite(input.expectedNetPnlUsd) &&
    Number.isFinite(input.minExpectedNetUsd) &&
    (input.expectedNetPnlUsd as number) >= (input.minExpectedNetUsd as number);

  if (weak && netOk) {
    reasons.push({
      code: "rsi_profit_override",
      kind: "relax",
      label: "Rentabilité au-dessus du seuil",
      detail: `Net attendu ${(input.expectedNetPnlUsd as number).toFixed(3)} USD ≥ seuil ${(
        input.minExpectedNetUsd as number
      ).toFixed(3)} USD : blocage RSI dégradé en avertissement.`,
    });
    return { ...common, status: "soft_block", zone, blocking: false, reasons };
  }

  if (weak && favors) {
    reasons.push({
      code: "rsi_regime_soft",
      kind: "relax",
      label: "Régime favorable",
      detail: `Régime ${regime} aligné sur le sens du trade : écart RSI ${shortfall.toFixed(1)} pt traité en avertissement.`,
    });
    return { ...common, status: "soft_block", zone, blocking: false, reasons };
  }

  reasons.push({
    code: weak ? "rsi_strict_regime" : "rsi_gap_too_large",
    kind: "block",
    label: weak ? "Régime strict" : "Écart RSI trop important",
    detail: weak
      ? `Régime ${regime} sans marge d'assouplissement et rentabilité insuffisante : blocage maintenu.`
      : `Écart ${shortfall.toFixed(1)} pt > ${WEAK_GAP_MAX} pt : le setup n'est plus statistiquement valable.`,
  });
  return { ...common, status: "hard_block", zone, blocking: true, reasons };
}

/** Résumés textuels normalisés, prêts à être journalisés / affichés. */
export function rsiDecisionReasonCodes(decision: RsiDecision): string[] {
  return decision.reasons.map((r) => r.code);
}

export function rsiDecisionSummary(decision: RsiDecision): string {
  const label =
    decision.status === "allow" ? "autorisé" : decision.status === "soft_block" ? "avertissement" : "bloqué";
  return `RSI ${label} — ${decision.reasons.map((r) => r.detail).join(" ")}`;
}

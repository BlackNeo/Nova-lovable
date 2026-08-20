/**
 * Analyse et édition d'une configuration de simulation pullback.
 *
 * Priorités : rentabilité nette après frais > qualité du signal > liquidité >
 * cohérence du régime de marché.
 */

import rawTuning from "@/config/simulation-tuning.json";

export type TuningConfig = typeof rawTuning & Record<string, unknown>;

export const DEFAULT_TUNING = rawTuning as unknown as TuningConfig;

/** Chemins éditables exposés dans le formulaire. */
export interface EditableField {
  path: string;
  label: string;
  group: "Rentabilité" | "Take profit" | "Stop loss" | "Signal" | "Liquidité" | "Notional";
  unit: "%" | "USD" | "pts" | "x";
  step: number;
  min: number;
  max: number;
  help: string;
}

export const EDITABLE_FIELDS: EditableField[] = [
  {
    path: "global.minExpectedNetPnlUsd",
    label: "PnL net minimum attendu",
    group: "Rentabilité",
    unit: "USD",
    step: 0.01,
    min: 0,
    max: 5,
    help: "Un trade est rejeté si le gain net estimé après frais et slippage passe sous ce seuil.",
  },
  {
    path: "global.minTakeProfitPctNetFloor",
    label: "Plancher TP net",
    group: "Take profit",
    unit: "%",
    step: 0.05,
    min: 0,
    max: 5,
    help: "TP minimum absolu, toutes stratégies confondues, pour rester net positif.",
  },
  {
    path: "strategies.pullback.takeProfit.minPct",
    label: "TP minimum (pullback)",
    group: "Take profit",
    unit: "%",
    step: 0.05,
    min: 0.1,
    max: 5,
    help: "Sous ce niveau, le TP est trop serré pour absorber frais + slippage.",
  },
  {
    path: "strategies.pullback.takeProfit.targetPctDefault",
    label: "TP cible (pullback)",
    group: "Take profit",
    unit: "%",
    step: 0.05,
    min: 0.1,
    max: 5,
    help: "Objectif de sortie par défaut hors régime spécifique.",
  },
  {
    path: "strategies.pullback.stopLoss.defaultPct",
    label: "SL par défaut (pullback)",
    group: "Stop loss",
    unit: "%",
    step: 0.05,
    min: 0.1,
    max: 5,
    help: "Distance de stop initiale ; doit rester cohérente avec le TP cible.",
  },
  {
    path: "strategies.pullback.filters.minConfidence",
    label: "Seuil de confiance",
    group: "Signal",
    unit: "pts",
    step: 1,
    min: 0,
    max: 100,
    help: "Score minimal du signal pour être exécutable en simulation.",
  },
  {
    path: "strategies.pullback.entry.retestTolerancePct",
    label: "Tolérance de retest",
    group: "Signal",
    unit: "%",
    step: 0.05,
    min: 0.01,
    max: 2,
    help: "Marge acceptée autour du niveau retesté avant de rejeter en failed_retest.",
  },
  {
    path: "global.liquidityFilters.binanceQuoteVolume1mMin.default",
    label: "Volume 1m minimum",
    group: "Liquidité",
    unit: "USD",
    step: 250,
    min: 0,
    max: 100_000,
    help: "Filtre de volume quote 1m par défaut (paires hors liste explicite).",
  },
  {
    path: "global.liquidityFilters.relativeVolumeMin",
    label: "Volume relatif minimum",
    group: "Liquidité",
    unit: "x",
    step: 0.05,
    min: 0,
    max: 5,
    help: "Rapport volume 1m / moyenne 5m exigé pour valider l'impulsion.",
  },
  {
    path: "global.risk.notionalUsdBase",
    label: "Notional de base",
    group: "Notional",
    unit: "USD",
    step: 0.5,
    min: 1,
    max: 500,
    help: "Taille d'ordre simulée standard, avant bonus de confiance.",
  },
  {
    path: "global.risk.notionalUsdWhenConfidenceAbove70",
    label: "Notional haute confiance",
    group: "Notional",
    unit: "USD",
    step: 0.5,
    min: 1,
    max: 500,
    help: "Taille d'ordre lorsque la confiance dépasse 70 points.",
  },
];

export function readNumber(config: unknown, path: string): number {
  const value = path.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[key];
    return undefined;
  }, config);
  return typeof value === "number" ? value : Number.NaN;
}

/** Écrit une valeur numérique en profondeur sans muter l'objet source. */
export function writeNumber<T>(config: T, path: string, value: number): T {
  const keys = path.split(".");
  const clone = structuredClone(config) as Record<string, unknown>;
  let cursor: Record<string, unknown> = clone;
  for (const key of keys.slice(0, -1)) {
    const next = cursor[key];
    if (!next || typeof next !== "object") cursor[key] = {};
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[keys[keys.length - 1]!] = value;
  return clone as T;
}

export interface Warning {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  measured: string;
  threshold: string;
}

/** Coût aller-retour estimé en % (frais + slippage). */
export function roundTripCostPercent(config: TuningConfig): number {
  const fee = readNumber(config, "global.risk.feeBufferPct");
  const slip = readNumber(config, "global.risk.slippageBufferPct");
  return Number(((Number.isFinite(fee) ? fee : 0) + (Number.isFinite(slip) ? slip : 0)).toFixed(3));
}

/** Contrôles de cohérence, orientés rentabilité nette puis qualité du signal. */
export function analyseWarnings(config: TuningConfig): Warning[] {
  const warnings: Warning[] = [];
  const cost = roundTripCostPercent(config);
  const netFloor = readNumber(config, "global.minTakeProfitPctNetFloor");

  const strategies = (config as Record<string, any>)["strategies"] as Record<string, any>;
  for (const [id, strategy] of Object.entries(strategies ?? {})) {
    const target = Number(strategy?.takeProfit?.targetPctDefault);
    const min = Number(strategy?.takeProfit?.minPct ?? target);
    const sl = Number(strategy?.stopLoss?.defaultPct);
    if (Number.isFinite(target) && target <= cost) {
      warnings.push({
        id: `${id}-tp-below-cost`,
        severity: "critical",
        title: `TP trop serré — ${id}`,
        detail:
          "Le take profit ne couvre pas les frais et le slippage : un trade gagnant en apparence se clôture net négatif.",
        measured: `TP ${target}%`,
        threshold: `coût aller-retour ${cost}%`,
      });
    } else if (Number.isFinite(target) && Number.isFinite(netFloor) && target < netFloor) {
      warnings.push({
        id: `${id}-tp-below-floor`,
        severity: "warning",
        title: `TP sous le plancher net — ${id}`,
        detail: "Marge nette trop mince après frais : la rentabilité dépend entièrement d'un slippage nul.",
        measured: `TP ${target}%`,
        threshold: `plancher ${netFloor}%`,
      });
    }
    if (Number.isFinite(min) && Number.isFinite(sl) && sl >= min) {
      warnings.push({
        id: `${id}-rr`,
        severity: "warning",
        title: `Ratio risque/rendement défavorable — ${id}`,
        detail: "Le stop est aussi large que le take profit : l'espérance devient négative dès 50 % de pertes.",
        measured: `SL ${sl}%`,
        threshold: `TP min ${min}%`,
      });
    }
  }

  const notional = readNumber(config, "global.risk.notionalUsdBase");
  const pullbackTarget = readNumber(config, "strategies.pullback.takeProfit.targetPctDefault");
  const netPnl = (notional * (pullbackTarget - cost)) / 100;
  const minNet = readNumber(config, "global.minExpectedNetPnlUsd");
  if (Number.isFinite(netPnl) && Number.isFinite(minNet) && netPnl < minNet) {
    warnings.push({
      id: "notional-too-small",
      severity: "critical",
      title: "Notional insuffisant pour le seuil de rentabilité",
      detail:
        "Avec ce notional et ce TP, le gain net attendu reste sous le minimum : tous les candidats seront rejetés en profitability_block.",
      measured: `${netPnl.toFixed(3)} USD net`,
      threshold: `${minNet} USD requis`,
    });
  }

  const confidence = readNumber(config, "strategies.pullback.filters.minConfidence");
  if (confidence >= 70) {
    warnings.push({
      id: "confidence-high",
      severity: "info",
      title: "Seuil de confiance très restrictif",
      detail: "Peu de candidats passeront le filtre ; l'échantillon de simulation risque d'être trop faible.",
      measured: `${confidence} pts`,
      threshold: "≤ 68 pts recommandé",
    });
  }

  const relVol = readNumber(config, "global.liquidityFilters.relativeVolumeMin");
  if (relVol >= 1.3) {
    warnings.push({
      id: "relvol-high",
      severity: "info",
      title: "Filtre de volume relatif agressif",
      detail: "Cause fréquente de rejets volume_block sur les altcoins hors pic d'activité.",
      measured: `${relVol}x`,
      threshold: "1,05x – 1,25x",
    });
  }

  const logging = (config as Record<string, any>)["global"]?.logging;
  if (!logging?.forceExplicitRejectionReason) {
    warnings.push({
      id: "unknown-rejections",
      severity: "critical",
      title: "Rejets « unknown » non tracés",
      detail:
        "Sans motif explicite, les rejets deviennent inexploitables pour le tuning. Activez le motif obligatoire et le payload de diagnostic.",
      measured: "forceExplicitRejectionReason = false",
      threshold: "true attendu",
    });
  }

  return warnings;
}

export interface RejectionInsight {
  code: string;
  label: string;
  cause: string;
  lever: string;
  family: "Rentabilité" | "Signal" | "Liquidité" | "Régime" | "Traçabilité";
}

/** Catalogue de lecture des rejets dominants observés en simulation. */
export const REJECTION_INSIGHTS: RejectionInsight[] = [
  {
    code: "profitability_block",
    label: "Rentabilité nette insuffisante",
    cause: "Le gain net estimé après frais et slippage est sous minExpectedNetPnlUsd.",
    lever: "Relever le TP cible ou le notional, ou abaisser le seuil de PnL net.",
    family: "Rentabilité",
  },
  {
    code: "tp_below_fee_buffer",
    label: "TP sous le coût de transaction",
    cause: "Le take profit est plus petit que frais + slippage : gain net négatif garanti.",
    lever: "Relever minPct / minTakeProfitPctNetFloor.",
    family: "Rentabilité",
  },
  {
    code: "failed_retest",
    label: "Retest non validé",
    cause: "Le prix n'est pas revenu dans la tolérance autour du niveau cassé.",
    lever: "Élargir la tolérance de retest ou autoriser le micro-retest sur impulsion de volume.",
    family: "Signal",
  },
  {
    code: "weak_rebound",
    label: "Rebond trop faible",
    cause: "L'amplitude du rebond après pullback reste sous le seuil de validation.",
    lever: "Baisser weakReboundBlockThreshold.",
    family: "Signal",
  },
  {
    code: "no_pullback",
    label: "Aucun repli détecté",
    cause: "Impulsion continue sans repli mesurable : entrée tardive risquée.",
    lever: "Autoriser l'entrée précoce alignée 1m/5m.",
    family: "Signal",
  },
  {
    code: "rsi_block",
    label: "RSI hors plage",
    cause: "Le momentum sort de la fenêtre autorisée pour le régime courant.",
    lever: "Élargir les bornes RSI par régime (rsiAdaptive).",
    family: "Régime",
  },
  {
    code: "volume_block",
    label: "Volume insuffisant",
    cause: "Volume quote 1m/5m ou volume relatif sous les minimums de liquidité.",
    lever: "Abaisser les seuils de volume ou déplacer la paire en watchlist.",
    family: "Liquidité",
  },
  {
    code: "depth_below_min",
    label: "Profondeur carnet trop faible",
    cause: "La profondeur top-of-book ne couvre pas le notional demandé.",
    lever: "Réduire le notional ou abaisser depthUsdMin.",
    family: "Liquidité",
  },
  {
    code: "insufficient_balance",
    label: "Solde disponible insuffisant",
    cause: "Le notional demandé dépasse la stack active.",
    lever: "Plafonner automatiquement le sizing au solde libre plutôt que rejeter.",
    family: "Rentabilité",
  },
  {
    code: "unknown",
    label: "Motif inconnu",
    cause: "Rejet enregistré sans motif exploitable — bruit qui fausse tout le tuning.",
    lever: "Forcer forceExplicitRejectionReason et le payload de diagnostic.",
    family: "Traçabilité",
  },
];

export interface DiffRow {
  path: string;
  label: string;
  before: number;
  after: number;
  unit: string;
}

export function diffRows(before: TuningConfig, after: TuningConfig): DiffRow[] {
  return EDITABLE_FIELDS.map((field) => ({
    path: field.path,
    label: field.label,
    unit: field.unit,
    before: readNumber(before, field.path),
    after: readNumber(after, field.path),
  })).filter((row) => row.before !== row.after);
}
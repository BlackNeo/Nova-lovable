/**
 * Timing d'entrée : impulsion → pullback → retest → rebond.
 *
 * Module pur, partagé entre le moteur front (séries de prix) et le moteur
 * backend (bougies 1m / 5m). Objectif : ne plus entrer uniquement sur cassure
 * avancée, mais attendre un léger retour du prix vers l'EMA rapide / la zone
 * de cassure, puis un rebond dans le sens du trade.
 */

export type Direction = "long" | "short";

/** Raisons exactes de blocage, journalisées telles quelles. */
export type EntryBlockCode =
  | "no_impulse"
  | "no_pullback"
  | "failed_retest"
  | "weak_rebound"
  | "too_extended"
  | "15m_opposed"
  | "rsi_block"
  | "volume_block";

export const ENTRY_BLOCK_LABELS: Record<EntryBlockCode, string> = {
  no_impulse: "Aucune impulsion exploitable en 1m / 5m",
  no_pullback: "Pas de repli : le prix n'est jamais revenu vers la zone d'entrée",
  failed_retest: "Retest échoué : le repli est trop profond ou trop tardif",
  weak_rebound: "Rebond trop faible pour confirmer la reprise",
  too_extended: "Prix trop éloigné du point d'impulsion : on attend un retest propre",
  "15m_opposed": "Tendance 15m fortement opposée",
  rsi_block: "RSI hors zone autorisée",
  volume_block: "Volume insuffisant",
};

export type ReboundConfirmationMode = "loose" | "close" | "strict";
export type EarlyEntryMode = "off" | "aligned_1m_5m" | "always";

export interface EntryTimingConfig {
  /** Active la logique pullback / retest (sinon entrée directe sur impulsion). */
  pullbackEnabled: boolean;
  /** Profondeur maximale du repli toléré, en % depuis l'extrême d'impulsion. */
  pullbackDepthMax: number;
  /** Nombre de bougies pendant lesquelles le retest reste valable. */
  retestWindowCandles: number;
  /** Exigence de confirmation du rebond. */
  reboundConfirmationMode: ReboundConfirmationMode;
  /** Entrée précoce quand 1m + 5m sont alignés et la 15m non opposée. */
  earlyEntryMode: EarlyEntryMode;
  /** Écart maximal à l'EMA rapide (%) au-delà duquel on n'entre plus. */
  maxExtensionPercent: number;
  /** Mouvement minimal (%) pour qualifier une impulsion. */
  impulseMinPercent: number;
  /** Fenêtre d'observation de l'impulsion (bougies). */
  impulseWindowCandles: number;
  /**
   * Amplitude (%) au-delà de laquelle la 15m est considérée FORTEMENT opposée.
   * En dessous, la 15m reste un simple biais souple et ne bloque jamais.
   */
  bias15mOpposedPercent: number;
}

export const ENTRY_DEFAULTS: EntryTimingConfig = {
  pullbackEnabled: true,
  pullbackDepthMax: 1.4,
  retestWindowCandles: 10,
  reboundConfirmationMode: "loose",
  earlyEntryMode: "always",
  maxExtensionPercent: 1.6,
  impulseMinPercent: 0.03,
  impulseWindowCandles: 10,
  bias15mOpposedPercent: 0.9,
};

/**
 * Tolérances appliquées aux blocages historiques les plus destructeurs
 * (no_pullback, failed_retest, weak_rebound). Objectif : garder le filtre
 * qualitatif, sans tuer la majorité des setups exploitables.
 */
export const ENTRY_TOLERANCE = {
  /** Multiplicateur appliqué à la profondeur maximale de repli. */
  depthFactor: 2.4,
  /** Multiplicateur appliqué à la fenêtre de retest (bougies). */
  retestWindowFactor: 2.2,
  /** Repli minimal (%) au-delà duquel on considère qu'un pullback existe. */
  minDepthPercent: 0.004,
  /** Rebond minimal (%) accepté en mode souple (0 = simple stabilisation). */
  minReboundPercent: -0.08,
} as const;

export function resolveEntryConfig(patch?: Partial<EntryTimingConfig> | null): EntryTimingConfig {
  return { ...ENTRY_DEFAULTS, ...(patch ?? {}) };
}

export interface EntryTimingInput {
  /** Série d'exécution 1m, la plus ancienne en premier. */
  series1m: number[];
  /** Série de validation 5m, la plus ancienne en premier. */
  series5m: number[];
  direction: Direction;
  /** Biais 15m : > 0 haussier, < 0 baissier, en % d'écart. */
  bias15mPercent: number;
  config: EntryTimingConfig;
  /** EMA rapide de la série d'exécution (facultatif, recalculée sinon). */
  emaFast?: number;
}

export interface EntryTimingResult {
  allowed: boolean;
  mode: "pullback" | "early" | "impulse" | "none";
  code: EntryBlockCode | null;
  detail: string;
  impulsePercent: number;
  pullbackDepthPercent: number;
  extensionPercent: number;
}

export function emaOf(series: number[], length: number): number {
  if (!series.length) return 0;
  const k = 2 / (length + 1);
  let acc = series[0]!;
  for (let i = 1; i < series.length; i += 1) acc = series[i]! * k + acc * (1 - k);
  return acc;
}

/** Écart directionnel en % entre deux prix (positif = favorable au trade). */
function movePercent(from: number, to: number, direction: Direction): number {
  if (!(from > 0)) return 0;
  const raw = ((to - from) / from) * 100;
  return direction === "long" ? raw : -raw;
}

/** Tendance simple d'une série : % entre le premier et le dernier point. */
export function seriesBiasPercent(series: number[], window = 8): number {
  const slice = series.slice(-window);
  const first = slice[0];
  const last = slice[slice.length - 1];
  if (!first || !last || first <= 0) return 0;
  return Number((((last - first) / first) * 100).toFixed(4));
}

function block(
  code: EntryBlockCode,
  detail: string,
  metrics: { impulsePercent: number; pullbackDepthPercent: number; extensionPercent: number },
): EntryTimingResult {
  return { allowed: false, mode: "none", code, detail, ...metrics };
}

/**
 * Évalue le timing d'entrée.
 *
 * 1m = timing d'entrée, 5m = validation principale, 15m = biais de contexte
 * (filtre souple : bloquant seulement s'il est fortement opposé).
 */
export function evaluateEntryTiming(input: EntryTimingInput): EntryTimingResult {
  const cfg = input.config;
  const { direction } = input;
  const s1 = input.series1m.filter((v) => Number.isFinite(v) && v > 0);
  const s5 = input.series5m.filter((v) => Number.isFinite(v) && v > 0);
  const exec = s1.length >= 5 ? s1 : s5;
  const last = exec[exec.length - 1] ?? 0;
  const zero = { impulsePercent: 0, pullbackDepthPercent: 0, extensionPercent: 0 };

  if (exec.length < 5 || last <= 0) {
    return block("no_impulse", "série de prix insuffisante pour qualifier une impulsion", zero);
  }

  // Filtre souple de contexte : seule une 15m FORTEMENT opposée bloque.
  const oppositionLimit = Math.abs(cfg.bias15mOpposedPercent ?? ENTRY_DEFAULTS.bias15mOpposedPercent);
  const opposed15m =
    direction === "long" ? input.bias15mPercent <= -oppositionLimit : input.bias15mPercent >= oppositionLimit;
  if (opposed15m) {
    return block("15m_opposed", `biais 15m ${input.bias15mPercent.toFixed(2)} % contre le trade`, zero);
  }

  // --- impulsion : origine du mouvement sur la fenêtre d'observation
  const window = exec.slice(-Math.max(3, Math.round(cfg.impulseWindowCandles) + 1));
  const origin = direction === "long" ? Math.min(...window) : Math.max(...window);
  const extremeIndex =
    direction === "long"
      ? window.reduce((best, v, i) => (v >= window[best]! ? i : best), 0)
      : window.reduce((best, v, i) => (v <= window[best]! ? i : best), 0);
  const extreme = window[extremeIndex]!;
  const impulsePercent = Number(movePercent(origin, extreme, direction).toFixed(4));
  const bias5m = seriesBiasPercent(s5, 6);
  const aligned5m = direction === "long" ? bias5m >= 0 : bias5m <= 0;

  if (impulsePercent < cfg.impulseMinPercent) {
    return block("no_impulse", `impulsion ${impulsePercent.toFixed(3)} % sous ${cfg.impulseMinPercent} %`, {
      ...zero,
      impulsePercent,
    });
  }

  // --- extension : trop loin du point d'impulsion, on attend un retest propre
  const emaFast = input.emaFast && input.emaFast > 0 ? input.emaFast : emaOf(exec.slice(-30), 9);
  const extensionPercent = Number(Math.abs(((last - emaFast) / (emaFast || last)) * 100).toFixed(4));
  const metrics = { impulsePercent, pullbackDepthPercent: 0, extensionPercent };

  if (extensionPercent > cfg.maxExtensionPercent) {
    return block(
      "too_extended",
      `prix à ${extensionPercent.toFixed(3)} % de l'EMA rapide (max ${cfg.maxExtensionPercent} %)`,
      metrics,
    );
  }

  if (!cfg.pullbackEnabled) {
    return {
      allowed: true,
      mode: "impulse",
      code: null,
      detail: "mode pullback désactivé : entrée directe sur impulsion validée",
      ...metrics,
    };
  }

  // --- pullback / retest depuis l'extrême de l'impulsion
  const since = window.slice(extremeIndex);
  const retracement = direction === "long" ? Math.min(...since) : Math.max(...since);
  const depthPercent = Number(Math.abs(((extreme - retracement) / extreme) * 100).toFixed(4));
  const barsSinceExtreme = since.length - 1;
  const withMetrics = { ...metrics, pullbackDepthPercent: depthPercent };

  const earlyAllowed =
    cfg.earlyEntryMode === "always" || (cfg.earlyEntryMode === "aligned_1m_5m" && aligned5m && !opposed15m);

  if (depthPercent < 0.02) {
    // Aucun repli : entrée précoce autorisée si 1m + 5m sont alignés.
    if (earlyAllowed || !cfg.pullbackEnabled) {
      return {
        allowed: true,
        mode: "early",
        code: null,
        detail: "entrée précoce : 1m et 5m alignés, 15m non opposée",
        ...withMetrics,
      };
    }
    // Micro-repli toléré : on n'exige plus un retour franc vers la zone.
    if (depthPercent >= ENTRY_TOLERANCE.minDepthPercent) {
      return {
        allowed: true,
        mode: "pullback",
        code: null,
        detail: `micro-repli toléré (${depthPercent.toFixed(3)} %)`,
        ...withMetrics,
      };
    }
    return block(
      "no_pullback",
      `aucun retour du prix vers la zone d'entrée (repli ${depthPercent.toFixed(3)} % < min ${ENTRY_TOLERANCE.minDepthPercent} %)`,
      withMetrics,
    );
  }

  const depthLimit = cfg.pullbackDepthMax * ENTRY_TOLERANCE.depthFactor;
  if (depthPercent > depthLimit) {
    return block(
      "failed_retest",
      `repli ${depthPercent.toFixed(3)} % au-delà du maximum toléré ${depthLimit.toFixed(3)} % (cible ${cfg.pullbackDepthMax} %)`,
      withMetrics,
    );
  }

  const retestLimit = Math.max(2, Math.round(cfg.retestWindowCandles * ENTRY_TOLERANCE.retestWindowFactor));
  if (barsSinceExtreme > retestLimit) {
    return block(
      "failed_retest",
      `retest hors fenêtre (${barsSinceExtreme} bougies > ${retestLimit} tolérées, cible ${cfg.retestWindowCandles})`,
      withMetrics,
    );
  }

  // --- rebond : le prix doit repartir dans le sens du trade
  const previous = exec[exec.length - 2] ?? last;
  const reboundPercent = Number(movePercent(retracement, last, direction).toFixed(4));
  const goingRight = movePercent(previous, last, direction) > 0;
  const beyondEma = direction === "long" ? last >= emaFast : last <= emaFast;

  const reboundOk =
    cfg.reboundConfirmationMode === "loose"
      ? reboundPercent >= ENTRY_TOLERANCE.minReboundPercent
      : cfg.reboundConfirmationMode === "close"
        ? reboundPercent >= 0
        : reboundPercent > 0 && goingRight && beyondEma;

  if (!reboundOk) {
    return block(
      "weak_rebound",
      `rebond ${reboundPercent.toFixed(3)} % < minimum ${ENTRY_TOLERANCE.minReboundPercent} % (mode ${cfg.reboundConfirmationMode}, dernier tick ${goingRight ? "favorable" : "défavorable"})`,
      withMetrics,
    );
  }

  return {
    allowed: true,
    mode: "pullback",
    code: null,
    detail: `retest tenu (repli ${depthPercent.toFixed(3)} %) puis rebond confirmé`,
    ...withMetrics,
  };
}

/** Filtres RSI / volume assouplis, avec code de blocage explicite. */
export function momentumBlock(input: {
  rsi: number;
  direction: Direction;
  longMinRsi: number;
  shortMaxRsi: number;
  volumeFactor: number;
  minVolumeFactor: number;
}): EntryBlockCode | null {
  const rsiOk = input.direction === "long" ? input.rsi >= input.longMinRsi : input.rsi <= input.shortMaxRsi;
  if (!rsiOk) return "rsi_block";
  if (input.volumeFactor < input.minVolumeFactor) return "volume_block";
  return null;
}

/** Assouplissement global des seuils historiques trop stricts. */
export const THRESHOLD_RELAX = {
  /** Points de RSI retirés aux seuils long / ajoutés aux seuils short. */
  rsiPoints: 16,
  /** Coefficient appliqué au facteur de volume minimal. */
  volumeFactor: 0.35,
  /** Coefficient appliqué à l'écart d'EMA minimal. */
  emaSpread: 0.3,
  /** Coefficient appliqué au score de structure minimal. */
  structure: 0.45,
} as const;

/**
 * Surcharges de timing d'entrée portées par les paramètres d'une paire.
 * Chaque paire Binance peut donc avoir son propre réglage 1m/5m/15m,
 * au lieu d'une configuration globale unique.
 */
export function entryConfigFromParams(
  params: Record<string, string | number | boolean>,
): Partial<EntryTimingConfig> {
  const num = (key: string): number | undefined => {
    const value = params[key];
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  };
  const patch: Partial<EntryTimingConfig> = {};
  if (typeof params["pullbackEnabled"] === "boolean") patch.pullbackEnabled = params["pullbackEnabled"];
  const depth = num("entryPullbackDepthMax") ?? num("pullbackMaxDepthPercent") ?? num("pullbackDepthPercent");
  if (depth !== undefined) patch.pullbackDepthMax = depth;
  const depthJson = num("pullbackDepthMax");
  if (depthJson !== undefined) patch.pullbackDepthMax = depthJson;
  const retest = num("entryRetestWindowCandles") ?? num("retestWindowCandles");
  if (retest !== undefined) patch.retestWindowCandles = retest;
  const extension = num("entryMaxExtensionPercent");
  if (extension !== undefined) patch.maxExtensionPercent = extension;
  const impulse = num("entryImpulseMinPercent");
  if (impulse !== undefined) patch.impulseMinPercent = impulse;
  const window = num("entryImpulseWindowCandles");
  if (window !== undefined) patch.impulseWindowCandles = window;
  const bias = num("entryBias15mOpposedPercent");
  if (bias !== undefined) patch.bias15mOpposedPercent = bias;
  const rebound = params["entryReboundMode"];
  if (rebound === "loose" || rebound === "close" || rebound === "strict") patch.reboundConfirmationMode = rebound;
  const early = params["entryEarlyMode"] ?? params["earlyEntryMode"];
  if (early === "off" || early === "aligned_1m_5m" || early === "always") patch.earlyEntryMode = early;
  if (typeof params["allowEarlyEntry"] === "boolean" && params["entryEarlyMode"] === undefined) {
    patch.earlyEntryMode = params["allowEarlyEntry"] ? "aligned_1m_5m" : "off";
  }
  return patch;
}
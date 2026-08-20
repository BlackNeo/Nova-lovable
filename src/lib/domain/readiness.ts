/**
 * Moteur de préparation des déclencheurs (trigger readiness).
 * Fonctions pures : mêmes entrées côté backend et côté page courbes.
 */

import type { Candle, IndicatorSet, MarketConstants } from "./indicators";
import { isValidPrice } from "./price-guard";
import { DEFAULT_FEE_RATE } from "./strategies";
import { estimateTradeCosts, type TradeCostProfile, type TradeCosts } from "./trade-costs";
import { COST_DEFAULTS, PROFILE_COST_BASELINE } from "./swift-profile";
import type { ExchangeCostModel } from "./exchange-costs";
import {
  evaluateRsi,
  rsiDecisionReasonCodes,
  type RsiDecision,
  type RsiDecisionStatus,
} from "./rsi-decision";
import {
  ENTRY_BLOCK_LABELS,
  THRESHOLD_RELAX,
  entryConfigFromParams,
  evaluateEntryTiming,
  resolveEntryConfig,
  type EntryBlockCode,
  type EntryTimingConfig,
  type EntryTimingResult,
} from "./entry-timing";

export type ParamMap = Record<string, string | number | boolean>;

export interface ReadinessFlags {
  trendReady: boolean;
  momentumReady: boolean;
  volumeReady: boolean;
  spreadReady: boolean;
  profitabilityReady: boolean;
  structureReady: boolean;
  orderbookReady: boolean;
  /** Timing d'entrée : pullback / retest / rebond validés. */
  entryReady: boolean;
  finalReady: boolean;
}

export interface Readiness extends ReadinessFlags {
  pair: string;
  strategy: string;
  /** Régime de marché appliqué à la décision (contexte RSI). */
  regime: string;
  /** Valeur RSI 5m réellement évaluée (null si indisponible). */
  rsiValue: number | null;
  checks: { key: keyof ReadinessFlags; label: string; ok: boolean; detail: string }[];
  blockingReason: string | null;
  /** Code machine du blocage (no_pullback, failed_retest, ...). */
  blockingCode: EntryBlockCode | "data" | "profitability" | "spread" | null;
  entryMode: EntryTimingResult["mode"];
  expectedNetProfitUsd: number;
  /** Décision RSI contextuelle (régime + stratégie + rentabilité). */
  rsiDecision: RsiDecision;
  /** Statut de décision agrégé : allow | soft_block | hard_block. */
  decisionStatus: RsiDecisionStatus;
  /** Raisons normalisées exploitables (codes machine). */
  decisionReasons: string[];
  /** Décomposition explicite des coûts attendus (source unique). */
  expectedGrossPnlUsd: number;
  expectedFeesUsd: number;
  expectedSlippageUsd: number;
  expectedSpreadUsd: number;
  expectedNetPnlUsd: number;
}

const EMPTY: ReadinessFlags = {
  trendReady: false,
  momentumReady: false,
  volumeReady: false,
  spreadReady: false,
  profitabilityReady: false,
  structureReady: false,
  orderbookReady: false,
  entryReady: false,
  finalReady: false,
};

function n(params: ParamMap, key: string, fallback: number): number {
  const value = params[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function b(params: ParamMap, key: string, fallback: boolean): boolean {
  const value = params[key];
  return typeof value === "boolean" ? value : fallback;
}

export interface ExpectedOutcomeInput {
  entryAmountUsd: number;
  tpPercent: number;
  constants: MarketConstants;
  /** Taux réel du compte provider ; prime sur maker/taker quand fourni. */
  feeRate?: number;
  /** Profil de coûts paire × stratégie (maker/taker, slippage min/max). */
  profile?: TradeCostProfile;
  /** Profondeur exploitable du carnet, si connue (sinon impact désactivé). */
  depthUsd?: number;
  /** Modèle de coûts de l'exchange actif (additif, optionnel). */
  costModel?: ExchangeCostModel | null;
}

/**
 * Décomposition attendue d'un setup : brut, frais, slippage, spread, net.
 * Source unique — le même modèle est utilisé à l'exécution simulée.
 */
export function estimatedTradeOutcome(input: ExpectedOutcomeInput): TradeCosts {
  const gross = input.entryAmountUsd * (input.tpPercent / 100);
  const knownDepth = Number.isFinite(input.depthUsd) && (input.depthUsd as number) > 0;
  // Slippage observé sur le carnet (taux) converti en % du notionnel : il sert
  // de plancher au slippage de base quand la profondeur n'est pas connue.
  const observedPct = Math.max(0, input.constants.estimatedSlippageRate * 100);
  const base = input.profile?.baseSlippagePct ?? 0;
  const profile: TradeCostProfile = {
    baseSlippagePct: knownDepth ? base : Math.max(base, observedPct),
    depthImpactFactor: knownDepth ? (input.profile?.depthImpactFactor ?? 0) : 0,
    maxSlippagePct: input.profile?.maxSlippagePct ?? Math.max(observedPct, base, COST_DEFAULTS.minSlippagePct),
    minSlippagePct: input.profile?.minSlippagePct ?? COST_DEFAULTS.minSlippagePct,
    makerFeeRate: input.profile?.makerFeeRate ?? COST_DEFAULTS.makerFeeRate,
    takerFeeRate: input.profile?.takerFeeRate ?? COST_DEFAULTS.takerFeeRate,
    entryExecution: input.profile?.entryExecution ?? COST_DEFAULTS.entryExecution,
    exitExecution: input.profile?.exitExecution ?? COST_DEFAULTS.exitExecution,
  };
  return estimateTradeCosts({
    notionalUsd: input.entryAmountUsd,
    exitNotionalUsd: input.entryAmountUsd + gross,
    spreadPercent: input.constants.currentSpreadPercent,
    depthUsd: knownDepth ? (input.depthUsd as number) : 0,
    ...(input.feeRate === undefined ? {} : { feeRate: input.feeRate }),
    profile,
    costModel: input.costModel ?? null,
    profileDefaults: PROFILE_COST_BASELINE,
  });
}

/** Net attendu (compat) — délègue au modèle de coûts unique. */
export function estimatedNetProfitUsd(input: ExpectedOutcomeInput): number {
  return estimatedTradeOutcome(input).expectedNetPnlUsd;
}

export function pullbackDetected(candles5m: Candle[], indicators: IndicatorSet, params: ParamMap): boolean {
  const maxDepth = n(params, "pullbackMaxDepthPercent", n(params, "pullbackDepthPercent", 0.6));
  const slice = candles5m.slice(-12);
  if (slice.length < 5) return false;
  const swingHigh = Math.max(...slice.map((c) => c.h));
  if (swingHigh <= 0) return false;
  const depth = ((swingHigh - indicators.lastPrice) / swingHigh) * 100;
  return depth > 0.05 && depth <= maxDepth;
}

export function confirmationCandleDetected(candles5m: Candle[], params: ParamMap): boolean {
  if (!b(params, "candleConfirmationRequired", true)) return true;
  const last = candles5m[candles5m.length - 1];
  const prev = candles5m[candles5m.length - 2];
  if (!last || !prev) return false;
  return last.c > last.o && last.c > prev.h * 0.999;
}

export function breakoutDetected(candles5m: Candle[], indicators: IndicatorSet, params: ParamMap): boolean {
  const lookback = Math.round(n(params, "breakoutLookback", 12));
  const slice = candles5m.slice(-(lookback + 1), -1);
  if (slice.length < 3) return false;
  const highest = Math.max(...slice.map((c) => c.h));
  const closeConfirm = b(params, "candleCloseConfirmation", true);
  const last = candles5m[candles5m.length - 1];
  if (!last) return false;
  const reference = closeConfirm ? last.c : indicators.lastPrice;
  return reference > highest;
}

export function atrExpansionDetected(constants: MarketConstants, params: ParamMap): boolean {
  // Seuil assoupli : l'ATR ne doit plus interdire à lui seul toute entrée.
  return constants.currentAtr5mPercent >= n(params, "minAtrPercent", 0.5) * 0.7;
}

export function orderbookSupportsBreakout(indicators: IndicatorSet): boolean {
  return indicators.orderbookImbalance >= 1;
}

export interface ReadinessInput {
  pair: string;
  strategy: string;
  params: ParamMap;
  indicators: IndicatorSet;
  constants: MarketConstants;
  candles5m: Candle[];
  /** Bougies 1m : timing d'entrée (pullback / retest / rebond). */
  candles1m?: Candle[];
  /** Configuration globale du timing d'entrée. */
  entryConfig?: Partial<EntryTimingConfig> | null;
  entryAmountUsd: number;
  feeRate?: number;
  /** Régime de marché de la paire (market_regime_cache) : contextualise le RSI. */
  regime?: string | null;
  /** Seuil net pair × stratégie : autorise la dégradation d'un blocage RSI. */
  minExpectedNetUsd?: number;
  /** Profil de coûts paire × stratégie (maker/taker, slippage min/max). */
  costProfile?: TradeCostProfile;
  /** Profondeur exploitable du carnet, si connue. */
  depthUsd?: number;
  /** Modèle de coûts de l'exchange actif (additif, optionnel). */
  costModel?: ExchangeCostModel | null;
}

/**
 * Contrôle strict de disponibilité des données avant toute évaluation.
 * Retourne la raison technique bloquante, ou null si le marché est exploitable.
 */
export function marketDataIssue(input: {
  indicators: IndicatorSet;
  constants: MarketConstants;
  candles5m: Candle[];
}): string | null {
  if (!isValidPrice(input.indicators.lastPrice)) return "prix live invalide ou indisponible";
  if (!input.candles5m.length) return "bougies 5m absentes";
  if (input.candles5m.slice(-3).some((c) => !isValidPrice(c.c) || !isValidPrice(c.h) || !isValidPrice(c.l)))
    return "bougies 5m invalides";
  if (!Number.isFinite(input.constants.currentSpreadPercent) || input.constants.currentSpreadPercent < 0)
    return "carnet d'ordres invalide";
  if (!isValidPrice(input.indicators.ema21_5m)) return "indicateurs incomplets";
  return null;
}

export function computeTriggerReadiness(input: ReadinessInput): Readiness {
  const { params, indicators, constants, candles5m, strategy } = input;
  const flags: ReadinessFlags = { ...EMPTY };

  // Données de marché invalides : aucune évaluation de stratégie n'est autorisée.
  const dataIssue = marketDataIssue(input);
  if (dataIssue) {
    const neutralDecision = evaluateRsi({
      pair: input.pair,
      strategy,
      direction: "long",
      rsi: Number.NaN,
    });
    return {
      pair: input.pair,
      strategy,
      regime: input.regime ?? "NEUTRAL",
      rsiValue: null,
      ...flags,
      checks: [
        { key: "trendReady", label: "Données de marché", ok: false, detail: dataIssue },
      ],
      blockingReason: dataIssue,
      blockingCode: "data",
      entryMode: "none",
      expectedNetProfitUsd: 0,
      rsiDecision: neutralDecision,
      decisionStatus: "hard_block",
      decisionReasons: ["data_invalid"],
      expectedGrossPnlUsd: 0,
      expectedFeesUsd: 0,
      expectedSlippageUsd: 0,
      expectedSpreadUsd: 0,
      expectedNetPnlUsd: 0,
    };
  }

  const maxSpread = n(params, "maxSpreadPercent", 0.15);
  // Seuils volontairement assouplis : les valeurs historiques bloquaient tous
  // les setups. Le pullback / retest reprend le rôle de filtre de qualité.
  const minVolume = Number(
    (
      n(params, "minVolumeFactor", n(params, "volumeFactor", n(params, "volumeConfirmationFactor", 1.1))) *
      THRESHOLD_RELAX.volumeFactor
    ).toFixed(3),
  );
  const minStructure = n(params, "minStructureScore", 0.45) * THRESHOLD_RELAX.structure;
  const tpPercent = n(params, "tpPercent", 1);
  const minProfit = n(params, "minExpectedNetProfitUsd", 0.15);
  const relaxRsi = (value: number) => value - THRESHOLD_RELAX.rsiPoints;

  const outcome = estimatedTradeOutcome({
    entryAmountUsd: input.entryAmountUsd,
    tpPercent,
    constants,
    ...(input.feeRate === undefined ? {} : { feeRate: input.feeRate }),
    ...(input.costProfile ? { profile: input.costProfile } : {}),
    ...(input.depthUsd === undefined ? {} : { depthUsd: input.depthUsd }),
    costModel: input.costModel ?? null,
  });
  const expectedNetProfitUsd = outcome.expectedNetPnlUsd;

  const volumeOk = constants.volumeFactor5m >= minVolume;
  const spreadOk = constants.currentSpreadPercent <= maxSpread;
  const profitOk = expectedNetProfitUsd >= minProfit;

  // --- Décision RSI contextuelle (régime × stratégie × rentabilité).
  // Le seuil de base reste le seuil historique assoupli : la tolérance de
  // régime s'ajoute par-dessus, elle ne remplace rien.
  const rsiThreshold =
    strategy === "ema-rsi-5m"
      ? relaxRsi(n(params, "longMinRsi", 53))
      : strategy === "swift-custom"
        ? relaxRsi(50 + (1 - n(params, "entryAggressiveness", 0.7)) * 8)
        : relaxRsi(n(params, "longMinRsi", 52));
  const rsiDecision = evaluateRsi({
    pair: input.pair,
    strategy,
    direction: "long",
    rsi: indicators.rsi14_5m,
    regime: input.regime ?? "NEUTRAL",
    longMinRsi: rsiThreshold,
    ...(strategy === "ema-rsi-5m" ? { longMaxRsi: n(params, "longMaxRsi", 82) } : {}),
    expectedNetPnlUsd: expectedNetProfitUsd,
    minExpectedNetUsd: input.minExpectedNetUsd ?? minProfit,
  });
  // allow ET soft_block laissent passer ; seul hard_block coupe le momentum.
  const rsiMomentumOk = !rsiDecision.blocking;

  // La 15m devient un filtre SOUPLE de contexte : elle n'est plus un verrou.
  const bias15mPercent =
    indicators.ema21_15m > 0
      ? Number((((indicators.ema9_15m - indicators.ema21_15m) / indicators.ema21_15m) * 100).toFixed(4))
      : 0;
  // Réglage d'entrée propre à la paire : les paramètres de pair_strategy_config
  // surchargent la configuration globale (aucune config unique pour tout).
  const entryConfig = resolveEntryConfig({ ...(input.entryConfig ?? {}), ...entryConfigFromParams(params) });
  const trendSoft15m = bias15mPercent > -Math.abs(entryConfig.bias15mOpposedPercent);
  const timing = evaluateEntryTiming({
    series1m: (input.candles1m ?? []).map((c) => c.c),
    series5m: candles5m.map((c) => c.c),
    direction: "long",
    bias15mPercent,
    config: entryConfig,
    emaFast: indicators.ema9_5m,
  });
  flags.entryReady = timing.allowed;
  // Sévérité réduite : l'absence de repli parfait ou un rebond mou ne tuent
  // plus le signal. Seuls no_impulse / too_extended / 15m_opposed restent
  // réellement bloquants, le reste devient un simple avertissement.
  const SOFT_ENTRY_CODES = ["no_pullback", "weak_rebound", "failed_retest"] as const;
  const softEntryReady =
    timing.allowed || (timing.code !== null && (SOFT_ENTRY_CODES as readonly string[]).includes(timing.code));
  // Le timing souple s'applique à TOUTES les stratégies : le filtre dur reste
  // l'extension et la 15m fortement opposée.
  flags.entryReady = softEntryReady;

  if (strategy === "swift") {
    flags.trendReady = indicators.ema9_5m > indicators.ema21_5m || trendSoft15m;
    flags.momentumReady = rsiMomentumOk;
    flags.volumeReady = volumeOk;
    flags.spreadReady = spreadOk;
    flags.structureReady = constants.marketStructureScore >= minStructure;
    flags.profitabilityReady = profitOk;
    flags.orderbookReady = true;
    // Sur-filtrage retiré : la structure devient indicative, le timing
    // pullback / retest reste le vrai filtre de qualité.
    flags.finalReady =
      flags.trendReady && flags.momentumReady && flags.volumeReady && flags.spreadReady && flags.entryReady;
  } else if (strategy === "ema-rsi-5m") {
    flags.trendReady = indicators.ema9_5m > indicators.ema21_5m * (1 - 0.0005 * THRESHOLD_RELAX.emaSpread) || trendSoft15m;
    flags.momentumReady = rsiMomentumOk;
    flags.volumeReady = volumeOk;
    flags.spreadReady = spreadOk;
    flags.structureReady = true;
    flags.orderbookReady = true;
    flags.profitabilityReady = profitOk;
    flags.finalReady = flags.trendReady && flags.momentumReady && flags.volumeReady && flags.spreadReady && flags.entryReady;
  } else if (strategy === "pullback") {
    flags.trendReady = trendSoft15m;
    flags.momentumReady = timing.allowed || pullbackDetected(candles5m, indicators, params);
    flags.volumeReady = volumeOk;
    flags.structureReady = confirmationCandleDetected(candles5m, params);
    flags.spreadReady = spreadOk;
    flags.orderbookReady = true;
    flags.profitabilityReady = profitOk;
    flags.entryReady = softEntryReady;
    flags.finalReady = flags.trendReady && flags.momentumReady && flags.volumeReady && flags.entryReady;
  } else if (strategy === "swift-custom") {
    const mode = String(params["trendMode"] ?? "balanced");
    const aggressiveness = n(params, "entryAggressiveness", 0.7);
    const trendGate =
      mode === "aggressive"
        ? indicators.ema9_5m > indicators.ema21_5m || trendSoft15m
        : mode === "conservative"
          ? trendSoft15m && indicators.ema50_1h > indicators.ema200_1h
          : indicators.ema9_5m > indicators.ema21_5m || trendSoft15m;
    flags.trendReady = trendGate;
    flags.momentumReady = rsiMomentumOk;
    flags.volumeReady = volumeOk;
    flags.spreadReady = spreadOk;
    flags.structureReady = constants.marketStructureScore >= minStructure * (1 - aggressiveness * 0.3);
    flags.orderbookReady = indicators.orderbookImbalance >= 0.6;
    flags.profitabilityReady = profitOk;
    flags.finalReady =
      flags.trendReady && flags.momentumReady && flags.volumeReady && flags.spreadReady && flags.entryReady;
  } else if (strategy === "breakout-atr") {
    // Plus d'entrée sur cassure avancée seule : un retest propre est exigé,
    // sauf entrée précoce explicitement autorisée par la configuration.
    flags.trendReady =
      breakoutDetected(candles5m, indicators, params) || timing.mode === "pullback" || timing.mode === "early";
    flags.momentumReady = atrExpansionDetected(constants, params);
    flags.volumeReady = volumeOk;
    flags.orderbookReady = indicators.orderbookImbalance >= 0.6;
    flags.spreadReady = spreadOk;
    flags.structureReady = true;
    flags.profitabilityReady = profitOk;
    flags.entryReady = softEntryReady;
    flags.finalReady = flags.trendReady && flags.momentumReady && flags.volumeReady && flags.orderbookReady && flags.entryReady;
  }

  const checks: Readiness["checks"] = [
    { key: "trendReady", label: "Tendance", ok: flags.trendReady, detail: `biais 15m ${constants.trendBias15m}` },
    {
      key: "momentumReady",
      label: "Momentum",
      ok: flags.momentumReady,
      detail: `RSI 5m ${indicators.rsi14_5m.toFixed(1)} · ${rsiDecision.status} — ${
        rsiDecision.reasons[rsiDecision.reasons.length - 1]?.detail ?? ""
      }`,
    },
    { key: "volumeReady", label: "Volume", ok: flags.volumeReady, detail: `facteur ${constants.volumeFactor5m.toFixed(2)} / min ${minVolume}` },
    { key: "spreadReady", label: "Spread", ok: flags.spreadReady, detail: `${constants.currentSpreadPercent.toFixed(3)}% / max ${maxSpread}%` },
    { key: "structureReady", label: "Structure", ok: flags.structureReady, detail: `score ${constants.marketStructureScore.toFixed(2)}` },
    { key: "orderbookReady", label: "Carnet", ok: flags.orderbookReady, detail: `déséquilibre ${indicators.orderbookImbalance.toFixed(2)}` },
    { key: "profitabilityReady", label: "Rentabilité", ok: flags.profitabilityReady, detail: `${expectedNetProfitUsd.toFixed(2)} USD net / min ${minProfit}` },
    {
      key: "entryReady",
      label: "Timing d'entrée",
      ok: flags.entryReady,
      detail: timing.allowed ? `${timing.mode} — ${timing.detail}` : `${timing.code} : ${timing.detail}`,
    },
  ];

  const blocking = checks.find((c) => !c.ok);
  const blockingCode: Readiness["blockingCode"] = flags.finalReady
    ? null
    : !flags.entryReady && timing.code
      ? timing.code
      : !flags.momentumReady
        ? "rsi_block"
        : !flags.volumeReady
          ? "volume_block"
          : !flags.trendReady
            ? "15m_opposed"
            : !flags.spreadReady
              ? "spread"
              : !flags.profitabilityReady
                ? "profitability"
                : null;

  return {
    pair: input.pair,
    strategy,
    regime: input.regime ?? "NEUTRAL",
    rsiValue: Number.isFinite(indicators.rsi14_5m) ? Number(indicators.rsi14_5m.toFixed(2)) : null,
    ...flags,
    checks,
    blockingReason: flags.finalReady
      ? null
      : blockingCode && blockingCode in ENTRY_BLOCK_LABELS
        ? `${ENTRY_BLOCK_LABELS[blockingCode as EntryBlockCode]} · ${
            !flags.entryReady && timing.code ? timing.detail : (blocking?.detail ?? "")
          }`
        : blocking
          ? `${blocking.label} : ${blocking.detail}`
          : null,
    blockingCode,
    entryMode: timing.mode,
    expectedNetProfitUsd,
    rsiDecision,
    // hard_block dès qu'un filtre coupe réellement le setup ; soft_block quand
    // seul le RSI est en défaut mais reste statistiquement acceptable.
    decisionStatus: !flags.finalReady
      ? "hard_block"
      : rsiDecision.status === "soft_block"
        ? "soft_block"
        : "allow",
    decisionReasons: [
      ...(flags.finalReady ? [] : [`block:${blockingCode ?? "unknown"}`]),
      ...rsiDecisionReasonCodes(rsiDecision),
    ],
    expectedGrossPnlUsd: outcome.expectedGrossPnlUsd,
    expectedFeesUsd: outcome.expectedFeesUsd,
    expectedSlippageUsd: outcome.expectedSlippageUsd,
    expectedSpreadUsd: outcome.expectedSpreadUsd,
    expectedNetPnlUsd: outcome.expectedNetPnlUsd,
  };
}

// Protection du stop loss et adaptation du take profit — fonctions PURES,
// mêmes entrées côté moteur backend et côté UI (aucune donnée simulée locale).

import type { Candle, IndicatorSet, MarketConstants } from "./indicators";
import type { ParamMap } from "./readiness";

export type ProtectionPhase = "sl_initial" | "break_even" | "trailing" | "tp_extended" | "early_exit_ready";

export const PROTECTION_LABELS: Record<ProtectionPhase, string> = {
  sl_initial: "SL initial",
  break_even: "Break-even activé",
  trailing: "Trailing actif",
  tp_extended: "TP étendu",
  early_exit_ready: "Sortie anticipée possible",
};

export interface ProtectionParams {
  breakEvenTriggerPercent: number;
  breakEvenBufferUsd: number;
  trailingEnabled: boolean;
  trailingMode: "atr" | "structure";
  trailingTriggerPercent: number;
  trailingAtrMultiplier: number;
  tpExtensionEnabled: boolean;
  tpExtensionFactor: number;
  weakMomentumExitEnabled: boolean;
  weakMomentumThreshold: number;
}

export const DEFAULT_PROTECTION_PARAMS: ProtectionParams = {
  breakEvenTriggerPercent: 0.35,
  breakEvenBufferUsd: 0.05,
  trailingEnabled: true,
  trailingMode: "atr",
  trailingTriggerPercent: 0.7,
  trailingAtrMultiplier: 1.2,
  tpExtensionEnabled: true,
  tpExtensionFactor: 1.5,
  weakMomentumExitEnabled: true,
  weakMomentumThreshold: 45,
};

// Champs de configuration exposés dans l'UI Stratégies / Configuration.
export const PROTECTION_PARAM_FIELDS = [
  { key: "breakEvenTriggerPercent", label: "Seuil break-even", type: "number", min: 0.05, max: 10, step: 0.05, suffix: "%" },
  { key: "breakEvenBufferUsd", label: "Buffer break-even", type: "number", min: 0, max: 50, step: 0.01, suffix: "USD" },
  { key: "trailingEnabled", label: "Trailing stop", type: "boolean" },
  { key: "trailingMode", label: "Mode trailing", type: "select", options: ["atr", "structure"] },
  { key: "trailingTriggerPercent", label: "Seuil trailing", type: "number", min: 0.05, max: 20, step: 0.05, suffix: "%" },
  { key: "trailingAtrMultiplier", label: "Multiplicateur ATR", type: "number", min: 0.2, max: 6, step: 0.1 },
  { key: "tpExtensionEnabled", label: "Extension du TP", type: "boolean" },
  { key: "tpExtensionFactor", label: "Facteur d'extension TP", type: "number", min: 1, max: 4, step: 0.05 },
  { key: "weakMomentumExitEnabled", label: "Sortie momentum faible", type: "boolean" },
  { key: "weakMomentumThreshold", label: "Seuil momentum faible", type: "number", min: 1, max: 99, step: 1, suffix: "RSI" },
] as const;

function num(params: ParamMap, key: string, fallback: number): number {
  const raw = params[key];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
}

function bool(params: ParamMap, key: string, fallback: boolean): boolean {
  const raw = params[key];
  return typeof raw === "boolean" ? raw : fallback;
}

// Fusionne les paramètres par paire/stratégie avec les valeurs par défaut.
export function resolveProtectionParams(params: ParamMap): ProtectionParams {
  const mode = String(params["trailingMode"] ?? DEFAULT_PROTECTION_PARAMS.trailingMode);
  return {
    breakEvenTriggerPercent: num(params, "breakEvenTriggerPercent", DEFAULT_PROTECTION_PARAMS.breakEvenTriggerPercent),
    breakEvenBufferUsd: num(params, "breakEvenBufferUsd", DEFAULT_PROTECTION_PARAMS.breakEvenBufferUsd),
    trailingEnabled: bool(params, "trailingEnabled", DEFAULT_PROTECTION_PARAMS.trailingEnabled),
    trailingMode: mode === "structure" ? "structure" : "atr",
    trailingTriggerPercent: num(params, "trailingTriggerPercent", DEFAULT_PROTECTION_PARAMS.trailingTriggerPercent),
    trailingAtrMultiplier: num(params, "trailingAtrMultiplier", DEFAULT_PROTECTION_PARAMS.trailingAtrMultiplier),
    tpExtensionEnabled: bool(params, "tpExtensionEnabled", DEFAULT_PROTECTION_PARAMS.tpExtensionEnabled),
    tpExtensionFactor: num(params, "tpExtensionFactor", DEFAULT_PROTECTION_PARAMS.tpExtensionFactor),
    weakMomentumExitEnabled: bool(params, "weakMomentumExitEnabled", DEFAULT_PROTECTION_PARAMS.weakMomentumExitEnabled),
    weakMomentumThreshold: num(params, "weakMomentumThreshold", DEFAULT_PROTECTION_PARAMS.weakMomentumThreshold),
  };
}

export interface ProtectedPosition {
  pair: string;
  strategyId: string;
  direction: "long" | "short";
  entryPrice: number;
  takeProfit: number;
  stopLoss: number;
  initialTakeProfit: number;
  initialStopLoss: number;
  notionalUsd: number;
  feeRate: number;
  peakPrice: number;
  troughPrice: number;
  protectionPhase: ProtectionPhase;
}

export interface ProtectionMarketData {
  price: number;
  indicators: IndicatorSet;
  constants: MarketConstants;
  candles5m: Candle[];
}

export interface ProtectionDecision {
  phase: ProtectionPhase;
  stopLoss: number;
  takeProfit: number;
  gainPercent: number;
  reasons: string[];
  changed: boolean;
  events: { type: "break_even" | "trailing" | "tp_extended" | "tp_reduced" | "early_exit"; message: string }[];
}

const PHASE_RANK: Record<ProtectionPhase, number> = {
  sl_initial: 0,
  break_even: 1,
  trailing: 2,
  tp_extended: 3,
  early_exit_ready: 4,
};

function sign(direction: "long" | "short"): 1 | -1 {
  return direction === "long" ? 1 : -1;
}

// Gain latent en % (positif = favorable, quel que soit le sens).
export function latentGainPercent(position: ProtectedPosition, price: number): number {
  if (position.entryPrice <= 0) return 0;
  return ((price - position.entryPrice) / position.entryPrice) * 100 * sign(position.direction);
}

function breakEvenLevel(position: ProtectedPosition, params: ProtectionParams): number {
  // Break-even = entrée + coûts (frais aller/retour) + buffer configuré, dans le sens du trade.
  const unit = position.notionalUsd > 0 ? position.entryPrice / position.notionalUsd : 0;
  const feeCostUsd = position.notionalUsd * position.feeRate * 2;
  const bufferPrice = (feeCostUsd + params.breakEvenBufferUsd) * unit;
  return position.entryPrice + sign(position.direction) * bufferPrice;
}

function recentSwing(candles5m: Candle[], direction: "long" | "short"): number | null {
  const slice = candles5m.slice(-8);
  if (slice.length < 3) return null;
  return direction === "long" ? Math.min(...slice.map((c) => c.l)) : Math.max(...slice.map((c) => c.h));
}

// Nouveau stop loss protecteur, ou null si aucun déplacement n'est justifié.
export function maybeMoveStopLoss(
  position: ProtectedPosition,
  market: ProtectionMarketData,
  params: ProtectionParams,
): { stopLoss: number; phase: ProtectionPhase; reason: string } | null {
  const gain = latentGainPercent(position, market.price);
  const dir = sign(position.direction);
  const better = (candidate: number) => (dir === 1 ? candidate > position.stopLoss : candidate < position.stopLoss);

  if (gain >= params.trailingTriggerPercent && params.trailingEnabled) {
    let candidate: number | null = null;
    if (params.trailingMode === "structure") candidate = recentSwing(market.candles5m, position.direction);
    if (candidate === null) {
      const atr = market.indicators.atr14_5m > 0 ? market.indicators.atr14_5m : market.price * 0.002;
      const extreme =
        position.direction === "long"
          ? Math.max(position.peakPrice, market.price)
          : Math.min(position.troughPrice > 0 ? position.troughPrice : market.price, market.price);
      candidate = extreme - dir * atr * params.trailingAtrMultiplier;
    }
    if (candidate !== null && better(candidate)) {
      return { stopLoss: candidate, phase: "trailing", reason: `trailing ${params.trailingMode} activé (gain latent ${gain.toFixed(2)}%)` };
    }
  }

  if (gain >= params.breakEvenTriggerPercent) {
    const be = breakEvenLevel(position, params);
    if (better(be)) return { stopLoss: be, phase: "break_even", reason: `break-even + frais (gain latent ${gain.toFixed(2)}%)` };
  }

  return null;
}

function regimeAligned(position: ProtectedPosition, regime: string): boolean {
  return position.direction === "long" ? regime.startsWith("BULL") : regime.startsWith("BEAR");
}

function momentumStrong(position: ProtectedPosition, market: ProtectionMarketData): boolean {
  const rsi = market.indicators.rsi14_5m;
  const structureOk = market.constants.marketStructureScore >= 0.5;
  const volumeOk = market.constants.volumeFactor5m >= 1;
  const atrOk = market.constants.currentAtr5mPercent >= 0.15;
  const htf = position.direction === "long" ? market.constants.trendBias1h === "bullish" : market.constants.trendBias1h === "bearish";
  const momentum = position.direction === "long" ? rsi >= 55 : rsi <= 45;
  return structureOk && volumeOk && atrOk && htf && momentum;
}

function momentumWeak(position: ProtectedPosition, market: ProtectionMarketData, params: ProtectionParams): boolean {
  const rsi = market.indicators.rsi14_5m;
  return position.direction === "long" ? rsi < params.weakMomentumThreshold : rsi > 100 - params.weakMomentumThreshold;
}

// Étend le TP si le régime et la structure confirment la tendance.
export function maybeExtendTakeProfit(
  position: ProtectedPosition,
  market: ProtectionMarketData,
  params: ProtectionParams,
  regime: string,
): { takeProfit: number; reason: string } | null {
  if (!params.tpExtensionEnabled) return null;
  if (!regimeAligned(position, regime)) return null;
  if (!momentumStrong(position, market)) return null;

  const dir = sign(position.direction);
  const initialDistance = Math.abs(position.initialTakeProfit - position.entryPrice);
  const maxTp = position.entryPrice + dir * initialDistance * params.tpExtensionFactor;
  const nextTp = position.entryPrice + dir * Math.abs(position.takeProfit - position.entryPrice) * 1.2;
  const candidate = dir === 1 ? Math.min(nextTp, maxTp) : Math.max(nextTp, maxTp);
  const improves = dir === 1 ? candidate > position.takeProfit * 1.0001 : candidate < position.takeProfit * 0.9999;
  if (!improves) return null;
  return { takeProfit: candidate, reason: `tendance ${regime} confirmée, TP étendu` };
}

// Réduit le TP (ou prépare une sortie anticipée) si le momentum se dégrade.
export function maybeReduceTakeProfit(
  position: ProtectedPosition,
  market: ProtectionMarketData,
  params: ProtectionParams,
): { takeProfit: number; earlyExit: boolean; reason: string } | null {
  if (!params.weakMomentumExitEnabled) return null;
  if (!momentumWeak(position, market, params)) return null;

  const dir = sign(position.direction);
  const gain = latentGainPercent(position, market.price);
  const midway = position.entryPrice + dir * Math.abs(position.takeProfit - position.entryPrice) * 0.6;
  const reduces = dir === 1 ? midway < position.takeProfit : midway > position.takeProfit;
  return {
    takeProfit: reduces ? midway : position.takeProfit,
    earlyExit: gain > 0,
    reason: `momentum faible (RSI 5m ${market.indicators.rsi14_5m.toFixed(1)})`,
  };
}

// computeProtectionState : protection du SL, puis extension du TP, puis réduction du TP.
export function computeProtectionState(
  position: ProtectedPosition,
  market: ProtectionMarketData,
  regime: string,
  rawParams: ParamMap = {},
): ProtectionDecision {
  const params = resolveProtectionParams(rawParams);
  const decision: ProtectionDecision = {
    phase: position.protectionPhase,
    stopLoss: position.stopLoss,
    takeProfit: position.takeProfit,
    gainPercent: latentGainPercent(position, market.price),
    reasons: [],
    changed: false,
    events: [],
  };

  const stop = maybeMoveStopLoss(position, market, params);
  if (stop) {
    decision.stopLoss = stop.stopLoss;
    decision.reasons.push(stop.reason);
    decision.changed = true;
    if (PHASE_RANK[stop.phase] > PHASE_RANK[decision.phase] || decision.phase === "early_exit_ready") decision.phase = stop.phase;
    decision.events.push({ type: stop.phase === "trailing" ? "trailing" : "break_even", message: stop.reason });
  }

  const extended = maybeExtendTakeProfit({ ...position, takeProfit: decision.takeProfit }, market, params, regime);
  if (extended) {
    decision.takeProfit = extended.takeProfit;
    decision.reasons.push(extended.reason);
    decision.changed = true;
    decision.phase = "tp_extended";
    decision.events.push({ type: "tp_extended", message: extended.reason });
  }

  const reduced = maybeReduceTakeProfit({ ...position, takeProfit: decision.takeProfit }, market, params);
  if (reduced) {
    if (reduced.takeProfit !== decision.takeProfit) {
      decision.takeProfit = reduced.takeProfit;
      decision.events.push({ type: "tp_reduced", message: reduced.reason });
      decision.changed = true;
    }
    decision.reasons.push(reduced.reason);
    if (reduced.earlyExit) {
      decision.phase = "early_exit_ready";
      decision.changed = true;
      decision.events.push({ type: "early_exit", message: reduced.reason });
    }
  }

  return decision;
}

// Progression entre l'entrée et le TP/SL, en % (0 = entrée, 100 = TP, -100 = SL).
export function progressPercent(position: ProtectedPosition, price: number): number {
  const dir = sign(position.direction);
  const move = (price - position.entryPrice) * dir;
  const target = move >= 0 ? Math.abs(position.takeProfit - position.entryPrice) : Math.abs(position.entryPrice - position.stopLoss);
  if (target <= 0) return 0;
  return Math.max(-100, Math.min(100, Number(((move / target) * 100).toFixed(1))));
}
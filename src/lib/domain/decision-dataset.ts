/**
 * Couche de journalisation "dataset" des décisions de trade.
 *
 * Objectif : produire, pour CHAQUE décision (`hard_reject`, `soft_pass_reject`,
 * `offer`), une ligne homogène et complète, exportable en JSON structuré pour
 * l'entraînement futur d'un modèle statistique prédisant `should_execute`.
 *
 * Contraintes respectées :
 * - purement additif : aucune logique de décision, aucun champ existant modifié ;
 * - aucun champ protégé (`hard_reject`, `soft_pass_reject`, `offer`,
 *   `confidence`, `softPassed`) n'est renommé, supprimé ni retypé ;
 * - module pur : aucune dépendance réseau / base.
 */

import type { TradeDecision } from "./trade-decision";

export const DECISION_DATASET_SCHEMA_VERSION = 1;

/** Label cible du futur modèle. Reste `null` tant qu'aucun résultat n'est connu. */
export type ShouldExecuteLabel = "executed_profitable" | "executed_losing" | "never_executed";

export interface DecisionDatasetRow {
  schemaVersion: number;
  loggedAt: string;
  /* ---------------------------------------------------------- identité */
  pair: string;
  strategy: string;
  regime: string;
  stage: string;
  /* ---------------------------------------------------------- features */
  expectedGrossPnlUsd: number;
  expectedFeesUsd: number;
  expectedSlippageUsd: number;
  expectedSpreadUsd: number;
  expectedNetPnlUsd: number;
  minExpectedNetUsd: number;
  confidence: number | null;
  confidenceThreshold: number | null;
  rsiValue: number | null;
  rsiZone: string;
  rsiStatus: string;
  rsiThreshold: number;
  rsiEffectiveThreshold: number;
  rsiGapPoints: number;
  volumeOk: boolean | null;
  volumeStatus: string | null;
  volumeRatio: number | null;
  sizeReductionFactor: number | null;
  volumeAdjustedNotionalUsd: number | null;
  quoteVolume1mUsd: number | null;
  quoteVolume5mUsd: number | null;
  relativeVolume: number | null;
  depthOk: boolean | null;
  bidDepthUsd: number | null;
  askDepthUsd: number | null;
  spreadPercent: number | null;
  notionalUsd: number | null;
  /* --------------------------------- contraintes de symbole (exchange) */
  constraintStatus: string | null;
  constraintCode: string | null;
  constraintAdjustments: string[];
  normalizedPrice: number | null;
  normalizedQuantity: number | null;
  normalizedNotionalUsd: number | null;
  tickSize: number | null;
  stepSize: number | null;
  minQty: number | null;
  minNotional: number | null;
  /* ------------------------------- risque (exchange / paire / stratégie) */
  riskStatus: string | null;
  riskCode: string | null;
  riskScope: string | null;
  riskAllowedNotionalUsd: number | null;
  riskMaxBudgetUsd: number | null;
  riskMaxExposureUsd: number | null;
  riskExchangeExposureUsd: number | null;
  riskPairExposureUsd: number | null;
  riskStrategyExposureUsd: number | null;
  riskDailyRealizedPnlUsd: number | null;
  riskReasons: string[];
  /* --------------------------------------- mode d'exécution (additif) */
  executionMode: string | null;
  executionPath: string | null;
  /* ------------------------------- provider de données prétrade (additif) */
  dataProviderPrimary: string | null;
  dataProviderFallback: string | null;
  dataProviderUsed: string | null;
  tickerSource: string | null;
  depthSource: string | null;
  feesSource: string | null;
  constraintsSource: string | null;
  dataFallbackReason: string | null;
  /* ------------------------------------------------------------ sortie */
  decisionStatus: string;
  blockingCode: string | null;
  decisionReasonCodes: string[];
  decisionReasons: string[];
  /** Label cible — volontairement vide pour l'instant. */
  should_execute: ShouldExecuteLabel | null;
}

export interface DecisionDatasetExtras {
  /** Statut métier journalisé (`hard_reject` / `soft_pass_reject` / `offer`). */
  decisionStatusOverride?: string | undefined;
  loggedAt?: string | undefined;
}

/** Construit la ligne dataset à partir d'une décision de trade complète. */
export function buildDecisionDatasetRow(
  decision: TradeDecision,
  extras: DecisionDatasetExtras = {},
): DecisionDatasetRow {
  return {
    schemaVersion: DECISION_DATASET_SCHEMA_VERSION,
    loggedAt: extras.loggedAt ?? new Date().toISOString(),
    pair: decision.pair,
    strategy: decision.strategy,
    regime: decision.regime,
    stage: decision.stage,
    expectedGrossPnlUsd: decision.expectedGrossPnlUsd,
    expectedFeesUsd: decision.expectedFeesUsd,
    expectedSlippageUsd: decision.expectedSlippageUsd,
    expectedSpreadUsd: decision.expectedSpreadUsd,
    expectedNetPnlUsd: decision.expectedNetPnlUsd,
    minExpectedNetUsd: decision.minExpectedNetUsd,
    confidence: decision.confidence ?? null,
    confidenceThreshold: decision.confidenceThreshold ?? null,
    rsiValue: decision.rsiState.value,
    rsiZone: decision.rsiState.zone,
    rsiStatus: decision.rsiState.status,
    rsiThreshold: decision.rsiState.threshold,
    rsiEffectiveThreshold: decision.rsiState.effectiveThreshold,
    rsiGapPoints: decision.rsiState.gapPoints,
    volumeOk: decision.volumeContext?.ok ?? null,
    volumeStatus: decision.volumeStatus ?? null,
    volumeRatio: decision.volumeRatio ?? null,
    sizeReductionFactor: decision.sizeReductionFactor ?? null,
    volumeAdjustedNotionalUsd: decision.volumeAdjustedNotionalUsd ?? null,
    quoteVolume1mUsd: decision.quoteVolume1mUsd ?? null,
    quoteVolume5mUsd: decision.quoteVolume5mUsd ?? null,
    relativeVolume: decision.relativeVolume ?? null,
    depthOk: decision.depthContext?.ok ?? null,
    bidDepthUsd: decision.bidDepthUsd ?? null,
    askDepthUsd: decision.askDepthUsd ?? null,
    spreadPercent: decision.spreadPercent ?? null,
    notionalUsd: decision.notionalUsd ?? null,
    constraintStatus: decision.constraintStatus ?? null,
    constraintCode: decision.constraintCode ?? null,
    constraintAdjustments: decision.constraintAdjustments ?? [],
    normalizedPrice: decision.normalizedPrice ?? null,
    normalizedQuantity: decision.normalizedQuantity ?? null,
    normalizedNotionalUsd: decision.normalizedNotionalUsd ?? null,
    tickSize: decision.tickSize ?? null,
    stepSize: decision.stepSize ?? null,
    minQty: decision.minQty ?? null,
    minNotional: decision.minNotional ?? null,
    riskStatus: decision.riskStatus ?? null,
    riskCode: decision.riskCode ?? null,
    riskScope: decision.riskScope ?? null,
    riskAllowedNotionalUsd: decision.riskAllowedNotionalUsd ?? null,
    riskMaxBudgetUsd: decision.riskMaxBudgetUsd ?? null,
    riskMaxExposureUsd: decision.riskMaxExposureUsd ?? null,
    riskExchangeExposureUsd: decision.riskExchangeExposureUsd ?? null,
    riskPairExposureUsd: decision.riskPairExposureUsd ?? null,
    riskStrategyExposureUsd: decision.riskStrategyExposureUsd ?? null,
    riskDailyRealizedPnlUsd: decision.riskDailyRealizedPnlUsd ?? null,
    riskReasons: decision.riskReasons ?? [],
    executionMode: decision.executionMode ?? null,
    executionPath: decision.executionPath ?? null,
    dataProviderPrimary: decision.dataProviderPrimary ?? null,
    dataProviderFallback: decision.dataProviderFallback ?? null,
    dataProviderUsed: decision.dataProviderUsed ?? null,
    tickerSource: decision.tickerSource ?? null,
    depthSource: decision.depthSource ?? null,
    feesSource: decision.feesSource ?? null,
    constraintsSource: decision.constraintsSource ?? null,
    dataFallbackReason: decision.dataFallbackReason ?? null,
    decisionStatus: extras.decisionStatusOverride ?? decision.decisionStatus,
    blockingCode: decision.blockingCode,
    decisionReasonCodes: decision.decisionReasons.map((r) => `${r.source}:${r.code}`),
    decisionReasons: decision.decisionReasons.map((r) => `${r.source}:${r.code} — ${r.detail}`),
    should_execute: decision.shouldExecute ?? null,
  };
}

export type FlatDatasetPayload = Record<string, string | number | boolean | null>;

/**
 * Version plate (scalaires uniquement) stockée dans `order_events.payload_json`.
 * Toutes les clés sont préfixées `ds_`, sauf `should_execute` qui reste lisible tel quel.
 */
export function flattenDatasetRow(row: DecisionDatasetRow): FlatDatasetPayload {
  const flat: FlatDatasetPayload = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === "should_execute") continue;
    flat[`ds_${key}`] = Array.isArray(value) ? value.join(" | ") : (value as string | number | boolean | null);
  }
  flat["should_execute"] = row.should_execute;
  return flat;
}

/** Relit une ligne dataset depuis un payload d'événement journalisé. */
export function parseDatasetRow(payload: Record<string, unknown> | null | undefined): DecisionDatasetRow | null {
  if (!payload || typeof payload["ds_schemaVersion"] !== "number") return null;
  const num = (key: string): number | null => {
    const v = payload[`ds_${key}`];
    return typeof v === "number" ? v : null;
  };
  const str = (key: string): string | null => {
    const v = payload[`ds_${key}`];
    return typeof v === "string" ? v : null;
  };
  const bool = (key: string): boolean | null => {
    const v = payload[`ds_${key}`];
    return typeof v === "boolean" ? v : null;
  };
  const list = (key: string): string[] => (str(key) ?? "").split(" | ").filter(Boolean);
  const label = payload["should_execute"];
  return {
    schemaVersion: payload["ds_schemaVersion"] as number,
    loggedAt: str("loggedAt") ?? "",
    pair: str("pair") ?? "",
    strategy: str("strategy") ?? "",
    regime: str("regime") ?? "",
    stage: str("stage") ?? "",
    expectedGrossPnlUsd: num("expectedGrossPnlUsd") ?? 0,
    expectedFeesUsd: num("expectedFeesUsd") ?? 0,
    expectedSlippageUsd: num("expectedSlippageUsd") ?? 0,
    expectedSpreadUsd: num("expectedSpreadUsd") ?? 0,
    expectedNetPnlUsd: num("expectedNetPnlUsd") ?? 0,
    minExpectedNetUsd: num("minExpectedNetUsd") ?? 0,
    confidence: num("confidence"),
    confidenceThreshold: num("confidenceThreshold"),
    rsiValue: num("rsiValue"),
    rsiZone: str("rsiZone") ?? "",
    rsiStatus: str("rsiStatus") ?? "",
    rsiThreshold: num("rsiThreshold") ?? 0,
    rsiEffectiveThreshold: num("rsiEffectiveThreshold") ?? 0,
    rsiGapPoints: num("rsiGapPoints") ?? 0,
    volumeOk: bool("volumeOk"),
    volumeStatus: str("volumeStatus"),
    volumeRatio: num("volumeRatio"),
    sizeReductionFactor: num("sizeReductionFactor"),
    volumeAdjustedNotionalUsd: num("volumeAdjustedNotionalUsd"),
    quoteVolume1mUsd: num("quoteVolume1mUsd"),
    quoteVolume5mUsd: num("quoteVolume5mUsd"),
    relativeVolume: num("relativeVolume"),
    depthOk: bool("depthOk"),
    bidDepthUsd: num("bidDepthUsd"),
    askDepthUsd: num("askDepthUsd"),
    spreadPercent: num("spreadPercent"),
    notionalUsd: num("notionalUsd"),
    constraintStatus: str("constraintStatus"),
    constraintCode: str("constraintCode"),
    constraintAdjustments: list("constraintAdjustments"),
    normalizedPrice: num("normalizedPrice"),
    normalizedQuantity: num("normalizedQuantity"),
    normalizedNotionalUsd: num("normalizedNotionalUsd"),
    tickSize: num("tickSize"),
    stepSize: num("stepSize"),
    minQty: num("minQty"),
    minNotional: num("minNotional"),
    riskStatus: str("riskStatus"),
    riskCode: str("riskCode"),
    riskScope: str("riskScope"),
    riskAllowedNotionalUsd: num("riskAllowedNotionalUsd"),
    riskMaxBudgetUsd: num("riskMaxBudgetUsd"),
    riskMaxExposureUsd: num("riskMaxExposureUsd"),
    riskExchangeExposureUsd: num("riskExchangeExposureUsd"),
    riskPairExposureUsd: num("riskPairExposureUsd"),
    riskStrategyExposureUsd: num("riskStrategyExposureUsd"),
    riskDailyRealizedPnlUsd: num("riskDailyRealizedPnlUsd"),
    riskReasons: list("riskReasons"),
    executionMode: str("executionMode"),
    executionPath: str("executionPath"),
    dataProviderPrimary: str("dataProviderPrimary"),
    dataProviderFallback: str("dataProviderFallback"),
    dataProviderUsed: str("dataProviderUsed"),
    tickerSource: str("tickerSource"),
    depthSource: str("depthSource"),
    feesSource: str("feesSource"),
    constraintsSource: str("constraintsSource"),
    dataFallbackReason: str("dataFallbackReason"),
    decisionStatus: str("decisionStatus") ?? "",
    blockingCode: str("blockingCode"),
    decisionReasonCodes: list("decisionReasonCodes"),
    decisionReasons: list("decisionReasons"),
    should_execute: typeof label === "string" ? (label as ShouldExecuteLabel) : null,
  };
}
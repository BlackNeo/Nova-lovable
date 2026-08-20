/**
 * Structure de sortie UNIQUE d'une décision de trade.
 *
 * Chaque étape du pipeline (readiness → co-pilot → pretrade → exécution)
 * produit ou enrichit le même objet : coûts décomposés, contexte volume /
 * profondeur, état RSI, statut explicite et raisons normalisées.
 *
 * Module pur : aucune dépendance réseau / base.
 */

import { buildDecisionDatasetRow, flattenDatasetRow } from "./decision-dataset";
import type { DepthContext, LiquidityVerdict, VolumeContext } from "./liquidity";
import type { ShouldExecuteLabel } from "./decision-dataset";
import type { ConstraintStatus } from "./binance-rules";
import type { Readiness } from "./readiness";
import type { RsiDecision, RsiDecisionStatus, RsiZone } from "./rsi-decision";
import type { RiskStatus } from "./risk-limits";
import type { ExecutionMode, ExecutionPath } from "./execution-mode";
import type { VolumeZoneDecision, VolumeZoneStatus } from "./volume-decision";

export type DecisionStatus = RsiDecisionStatus; // allow | soft_block | hard_block

export type DecisionStage = "readiness" | "copilot" | "pretrade" | "execution";

export type DecisionReasonSource =
  | "data"
  | "rsi"
  | "volume"
  | "depth"
  | "spread"
  | "profitability"
  | "entry_timing"
  | "trend"
  | "structure"
  | "orderbook"
  | "copilot"
  | "engine";

export type DecisionReasonKind = "block" | "relax" | "context";

export interface DecisionReason {
  /** Code machine stable (rsi_below_threshold, binance_depth_below_min, …). */
  code: string;
  kind: DecisionReasonKind;
  source: DecisionReasonSource;
  /** Libellé court lisible. */
  label: string;
  /** Explication chiffrée. */
  detail: string;
}

export interface RsiState {
  value: number | null;
  zone: RsiZone;
  status: DecisionStatus;
  threshold: number;
  effectiveThreshold: number;
  tolerancePoints: number;
  gapPoints: number;
}

export interface TradeDecision {
  pair: string;
  strategy: string;
  regime: string;
  stage: DecisionStage;
  expectedGrossPnlUsd: number;
  expectedFeesUsd: number;
  expectedSlippageUsd: number;
  expectedSpreadUsd: number;
  expectedNetPnlUsd: number;
  minExpectedNetUsd: number;
  volumeContext: VolumeContext | null;
  depthContext: DepthContext | null;
  rsiState: RsiState;
  decisionStatus: DecisionStatus;
  decisionReasons: DecisionReason[];
  /** Code du premier blocage réel, null quand la décision est `allow`. */
  blockingCode: string | null;
  /**
   * Bloc volume — trois zones. Champs additifs optionnels : les décisions
   * déjà journalisées sans ces champs restent valides.
   */
  volumeStatus?: VolumeZoneStatus;
  volumeRatio?: number;
  sizeReductionFactor?: number;
  volumeAdjustedNotionalUsd?: number | null;
  /**
   * Champs additifs de journalisation (dataset ML). Optionnels : aucune
   * décision existante n'est invalidée s'ils sont absents.
   */
  confidence?: number | null;
  confidenceThreshold?: number | null;
  spreadPercent?: number | null;
  notionalUsd?: number | null;
  quoteVolume1mUsd?: number | null;
  quoteVolume5mUsd?: number | null;
  relativeVolume?: number | null;
  bidDepthUsd?: number | null;
  askDepthUsd?: number | null;
  /** Label cible du futur modèle statistique — toujours null aujourd'hui. */
  shouldExecute?: ShouldExecuteLabel | null;
  /**
   * Conformité aux contraintes de symbole de l'exchange (Binance Spot).
   * Strictement additif : absent sur les décisions historiques.
   */
  constraintStatus?: ConstraintStatus | null;
  constraintCode?: string | null;
  constraintAdjustments?: string[];
  normalizedPrice?: number | null;
  normalizedQuantity?: number | null;
  normalizedNotionalUsd?: number | null;
  tickSize?: number | null;
  stepSize?: number | null;
  minQty?: number | null;
  minNotional?: number | null;
  /**
   * Gestion du risque par exchange / paire / stratégie.
   * Strictement additif : absent sur les décisions historiques.
   */
  riskStatus?: RiskStatus | null;
  riskCode?: string | null;
  riskScope?: string | null;
  riskAllowedNotionalUsd?: number | null;
  riskMaxBudgetUsd?: number | null;
  riskMaxExposureUsd?: number | null;
  riskExchangeExposureUsd?: number | null;
  riskPairExposureUsd?: number | null;
  riskStrategyExposureUsd?: number | null;
  riskDailyRealizedPnlUsd?: number | null;
  riskReasons?: string[];
  /**
   * Séparation simulation / live. Strictement additif : absent sur les
   * décisions historiques, jamais renseigné en live tant que Binance
   * n'est pas activé.
   */
  executionMode?: ExecutionMode | null;
  executionPath?: ExecutionPath | null;
  /**
   * Provider ayant servi les données prétrade (ticker / depth / frais /
   * contraintes). Strictement additif : absent des décisions historiques.
   */
  dataProviderPrimary?: string | null;
  dataProviderFallback?: string | null;
  dataProviderUsed?: string | null;
  tickerSource?: string | null;
  depthSource?: string | null;
  feesSource?: string | null;
  constraintsSource?: string | null;
  dataFallbackReason?: string | null;
}

const SEVERITY: Record<DecisionStatus, number> = { allow: 0, soft_block: 1, hard_block: 2 };

export function worstStatus(a: DecisionStatus, b: DecisionStatus): DecisionStatus {
  return SEVERITY[a] >= SEVERITY[b] ? a : b;
}

/** Source déduite d'un code de blocage historique (rétro-compatible). */
export function reasonSourceOf(code: string): DecisionReasonSource {
  if (code.startsWith("rsi")) return "rsi";
  if (code.includes("depth")) return "depth";
  if (code.includes("volume")) return "volume";
  if (code.includes("spread")) return "spread";
  if (code.startsWith("copilot")) return "copilot";
  if (code === "profitability") return "profitability";
  if (code === "data" || code === "data_invalid") return "data";
  if (code.includes("pullback") || code.includes("retest") || code.includes("rebound") || code.includes("impulse"))
    return "entry_timing";
  if (code.includes("extended") || code.includes("15m")) return "trend";
  return "engine";
}

function rsiStateOf(decision: RsiDecision, rsi: number | null): RsiState {
  return {
    value: rsi !== null && Number.isFinite(rsi) ? Number(rsi.toFixed(2)) : null,
    zone: decision.zone,
    status: decision.status,
    threshold: decision.threshold,
    effectiveThreshold: decision.effectiveThreshold,
    tolerancePoints: decision.tolerancePoints,
    gapPoints: decision.gapPoints,
  };
}

function rsiReasons(decision: RsiDecision): DecisionReason[] {
  return decision.reasons.map((r) => ({
    code: r.code,
    kind: r.kind,
    source: "rsi" as const,
    label: r.label,
    detail: r.detail,
  }));
}

/** Raisons issues des checks de readiness (hors RSI, déjà couvert). */
function readinessReasons(readiness: Readiness): DecisionReason[] {
  return readiness.checks
    .filter((check) => check.key !== "momentumReady")
    .map((check) => {
      const source: DecisionReasonSource =
        check.key === "volumeReady"
          ? "volume"
          : check.key === "spreadReady"
            ? "spread"
            : check.key === "profitabilityReady"
              ? "profitability"
              : check.key === "entryReady"
                ? "entry_timing"
                : check.key === "trendReady"
                  ? "trend"
                  : check.key === "structureReady"
                    ? "structure"
                    : check.key === "orderbookReady"
                      ? "orderbook"
                      : "engine";
      return {
        code: check.ok ? `${source}_ok` : (readiness.blockingCode ?? `${source}_block`),
        kind: (check.ok ? "context" : "block") as DecisionReasonKind,
        source,
        label: check.label,
        detail: check.detail,
      };
    });
}

export interface BuildTradeDecisionInput {
  readiness: Readiness;
  regime?: string | null;
  minExpectedNetUsd?: number;
  stage?: DecisionStage;
  /** Valeur RSI brute (5m) quand elle est connue. */
  rsiValue?: number | null;
  liquidity?: LiquidityVerdict | null;
  extraReasons?: DecisionReason[];
}

/** Constructeur unique : une readiness devient une décision complète. */
export function buildTradeDecision(input: BuildTradeDecisionInput): TradeDecision {
  const r = input.readiness;
  const reasons: DecisionReason[] = [
    ...rsiReasons(r.rsiDecision),
    ...readinessReasons(r),
    ...(input.extraReasons ?? []),
  ];
  const base: TradeDecision = {
    pair: r.pair,
    strategy: r.strategy,
    regime: input.regime ?? "NEUTRAL",
    stage: input.stage ?? "readiness",
    expectedGrossPnlUsd: r.expectedGrossPnlUsd,
    expectedFeesUsd: r.expectedFeesUsd,
    expectedSlippageUsd: r.expectedSlippageUsd,
    expectedSpreadUsd: r.expectedSpreadUsd,
    expectedNetPnlUsd: r.expectedNetPnlUsd,
    minExpectedNetUsd: input.minExpectedNetUsd ?? 0,
    volumeContext: null,
    depthContext: null,
    rsiState: rsiStateOf(r.rsiDecision, input.rsiValue ?? null),
    decisionStatus: r.decisionStatus,
    decisionReasons: dedupe(reasons),
    blockingCode: r.finalReady ? null : (r.blockingCode ?? "unknown"),
  };
  return input.liquidity ? applyLiquidity(base, input.liquidity) : base;
}

/** Rattache un verdict de liquidité (contextes + éventuel blocage) à la décision. */
export function applyLiquidity(decision: TradeDecision, verdict: LiquidityVerdict): TradeDecision {
  const reasons: DecisionReason[] = [
    {
      code: verdict.volumeContext.ok ? "volume_ok" : (verdict.code ?? "volume_block"),
      kind: verdict.volumeContext.ok ? "context" : "block",
      source: "volume",
      label: "Volume",
      detail: verdict.volumeContext.reason,
    },
    {
      code: verdict.depthContext.ok ? "depth_ok" : (verdict.code ?? "depth_block"),
      kind: verdict.depthContext.ok ? "context" : "block",
      source: "depth",
      label: "Profondeur",
      detail: verdict.depthContext.reason,
    },
    ...(verdict.ok
      ? []
      : [
          {
            code: verdict.code ?? "liquidity_block",
            kind: "block" as const,
            source: reasonSourceOf(verdict.code ?? ""),
            label: "Liquidité",
            detail: verdict.detail,
          },
        ]),
  ];
  return mergeDecision(decision, {
    stage: "pretrade",
    volumeContext: verdict.volumeContext,
    depthContext: verdict.depthContext,
    ...(verdict.ok ? {} : { decisionStatus: "hard_block" as const, blockingCode: verdict.code ?? "liquidity_block" }),
    decisionReasons: reasons,
  });
}

export interface DecisionPatch extends Partial<Omit<TradeDecision, "decisionReasons">> {
  /** Raisons ajoutées (jamais remplacées). */
  decisionReasons?: DecisionReason[];
  /**
   * Relaxation explicite (Co-pilot) : autorise l'abaissement de la sévérité.
   * Sans ce drapeau, le statut le plus sévère l'emporte toujours.
   */
  relax?: boolean;
}

/**
 * Rattache la décision du bloc volume (trois zones) à la décision de trade.
 * Purement additif : aucun champ existant n'est modifié.
 */
export function applyVolumeZone(
  decision: TradeDecision,
  zone: VolumeZoneDecision,
  options: { notionalUsd?: number } = {},
): TradeDecision {
  const adjusted =
    zone.volumeAdjustedNotionalUsd ??
    (typeof options.notionalUsd === "number" ? Number((options.notionalUsd * zone.sizeFactor).toFixed(2)) : null);
  return mergeDecision(decision, {
    volumeStatus: zone.status,
    volumeRatio: zone.ratio,
    sizeReductionFactor: zone.sizeFactor,
    volumeAdjustedNotionalUsd: adjusted,
    decisionReasons: [
      {
        code: zone.code,
        kind: zone.status === "hard_reject" ? "block" : zone.status === "ok" ? "context" : "relax",
        source: "volume",
        label: "Volume (zones)",
        detail: zone.reason,
      },
    ],
  });
}

/** Enrichit une décision existante sans jamais perdre de raison. */
export function mergeDecision(base: TradeDecision, patch: DecisionPatch): TradeDecision {
  const { decisionReasons, relax, decisionStatus, blockingCode, ...rest } = patch;
  const nextStatus = decisionStatus
    ? relax
      ? decisionStatus
      : worstStatus(base.decisionStatus, decisionStatus)
    : base.decisionStatus;
  const nextBlocking =
    nextStatus === "allow"
      ? null
      : blockingCode !== undefined && (relax || base.blockingCode === null)
        ? blockingCode
        : (base.blockingCode ?? blockingCode ?? null);
  return {
    ...base,
    ...rest,
    decisionStatus: nextStatus,
    blockingCode: nextBlocking,
    decisionReasons: dedupe([...base.decisionReasons, ...(decisionReasons ?? [])]),
  };
}

function dedupe(reasons: DecisionReason[]): DecisionReason[] {
  const seen = new Set<string>();
  const out: DecisionReason[] = [];
  for (const reason of reasons) {
    const key = `${reason.source}:${reason.code}:${reason.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(reason);
  }
  return out;
}

/** Codes machine exploitables (logs, filtres UI, simulation). */
export function decisionReasonCodes(decision: TradeDecision): string[] {
  return decision.decisionReasons.map((r) => `${r.source}:${r.code}`);
}

/** Raisons bloquantes uniquement. */
export function blockingReasons(decision: TradeDecision): DecisionReason[] {
  return decision.decisionReasons.filter((r) => r.kind === "block");
}

/** Ligne texte normalisée, lisible dans les logs comme dans le cockpit. */
export function formatTradeDecision(decision: TradeDecision): string {
  const net = decision.expectedNetPnlUsd.toFixed(3);
  const blocks = blockingReasons(decision).map((r) => r.code);
  return [
    `${decision.pair}/${decision.strategy}`,
    `regime=${decision.regime}`,
    `stage=${decision.stage}`,
    `status=${decision.decisionStatus}`,
    `net=${net}USD (brut ${decision.expectedGrossPnlUsd.toFixed(3)} − frais ${decision.expectedFeesUsd.toFixed(
      3,
    )} − slippage ${decision.expectedSlippageUsd.toFixed(3)} − spread ${decision.expectedSpreadUsd.toFixed(3)})`,
    `rsi=${decision.rsiState.value ?? "n/a"}/${decision.rsiState.effectiveThreshold} (${decision.rsiState.zone})`,
    `volume=${decision.volumeContext ? (decision.volumeContext.ok ? "ok" : "ko") : "n/a"}`,
    `depth=${decision.depthContext ? (decision.depthContext.ok ? "ok" : "ko") : "n/a"}`,
    blocks.length ? `blocks=[${blocks.join("|")}]` : "blocks=[]",
  ].join(" · ");
}

/**
 * Payload plat (scalaires uniquement) pour order_events / journalisation :
 * les événements n'acceptent que string | number | boolean | null.
 */
export function decisionPayload(decision: TradeDecision): Record<string, string | number | boolean | null> {
  return {
    decisionPair: decision.pair,
    decisionStrategy: decision.strategy,
    decisionRegime: decision.regime,
    decisionPipelineStage: decision.stage,
    expectedGrossPnlUsd: decision.expectedGrossPnlUsd,
    expectedFeesUsd: decision.expectedFeesUsd,
    expectedSlippageUsd: decision.expectedSlippageUsd,
    expectedSpreadUsd: decision.expectedSpreadUsd,
    expectedNetPnlUsd: decision.expectedNetPnlUsd,
    minExpectedNetUsd: decision.minExpectedNetUsd,
    volumeContext: decision.volumeContext?.reason ?? null,
    volumeContextOk: decision.volumeContext?.ok ?? null,
    volumeStatus: decision.volumeStatus ?? null,
    volumeRatio: decision.volumeRatio ?? null,
    sizeReductionFactor: decision.sizeReductionFactor ?? null,
    volumeAdjustedNotionalUsd: decision.volumeAdjustedNotionalUsd ?? null,
    depthContext: decision.depthContext?.reason ?? null,
    depthContextOk: decision.depthContext?.ok ?? null,
    rsiState: `${decision.rsiState.value ?? "n/a"} / seuil ${decision.rsiState.effectiveThreshold} (${
      decision.rsiState.zone
    }, ${decision.rsiState.status})`,
    rsiValue: decision.rsiState.value,
    rsiZone: decision.rsiState.zone,
    decisionStatus: decision.decisionStatus,
    decisionReasons: decision.decisionReasons.map((r) => `${r.source}:${r.code} — ${r.detail}`).join(" · "),
    decisionReasonCodes: decisionReasonCodes(decision).join(" | "),
    blockingCode: decision.blockingCode,
    decisionSummary: formatTradeDecision(decision),
    // Bloc dataset additif (préfixe ds_) + label cible vide.
    ...flattenDatasetRow(buildDecisionDatasetRow(decision)),
  };
}
/**
 * Source unique des événements d'ordres.
 * Toute opportunité détectée produit un événement, même filtrée ou rejetée :
 * cockpit, logs et historique lisent exclusivement cette taxonomie.
 */

export const ORDER_EVENT_STATUSES = [
  "detected",
  "filtered",
  "rejected",
  "ignored",
  "simulated",
  "submitted",
  "partially_filled",
  "filled",
  "closed",
  "cancelled",
] as const;

export type OrderEventStatus = (typeof ORDER_EVENT_STATUSES)[number];

export type OrderEventStage = "detection" | "pretrade" | "execution" | "lifecycle";

export const ORDER_EVENT_STAGES: OrderEventStage[] = ["detection", "pretrade", "execution", "lifecycle"];

export const ORDER_STAGE_LABELS: Record<OrderEventStage, string> = {
  detection: "Détection",
  pretrade: "Pré-trade",
  execution: "Exécution",
  lifecycle: "Cycle de vie",
};

export const ORDER_STATUS_LABELS: Record<OrderEventStatus, string> = {
  detected: "Détecté",
  filtered: "Filtré",
  rejected: "Rejeté",
  ignored: "Ignoré",
  simulated: "Simulé",
  submitted: "Envoyé",
  partially_filled: "Partiellement exécuté",
  filled: "Exécuté",
  closed: "Clôturé",
  cancelled: "Annulé",
};

export type OrderTone = "neutral" | "primary" | "success" | "warning" | "danger" | "info";

export const ORDER_STATUS_TONES: Record<OrderEventStatus, OrderTone> = {
  detected: "info",
  filtered: "warning",
  rejected: "danger",
  ignored: "neutral",
  simulated: "primary",
  submitted: "primary",
  partially_filled: "warning",
  filled: "success",
  closed: "neutral",
  cancelled: "danger",
};

/** Statuts pour lesquels aucun ordre n'a été exécuté. */
export const NON_EXECUTED_STATUSES: OrderEventStatus[] = ["detected", "filtered", "rejected", "ignored", "cancelled"];

export function isNonExecuted(status: OrderEventStatus): boolean {
  return NON_EXECUTED_STATUSES.includes(status);
}

/* ------------------------------------------------------------- raisons */

export const REJECTION_REASON_CODES = [
  "rsi",
  "volume",
  "range",
  "spread",
  "trend",
  "structure",
  "orderbook",
  "cooldown",
  "profitability",
  "exposure",
  "capacity",
  "config",
  "no_pullback",
  "failed_retest",
  "weak_rebound",
  "too_extended",
  "15m_opposed",
  "market_data",
  "provider_limit",
  "funding",
  "duplicate_position",
  "engine_stopped",
  "trading_blocked",
  "invalid_plan",
  "binance_min_notional_failure",
  "binance_lot_size_failure",
  "binance_market_lot_size_failure",
  "binance_price_filter_failure",
  "binance_percent_price_failure",
  "insufficient_balance",
  "provider_sync_mismatch",
  "binance_quote_volume_1m_below_min",
  "binance_quote_volume_5m_below_min",
  "binance_relative_volume_below_min",
  "binance_spread_above_max",
  "binance_depth_below_min",
  "binance_order_too_large_for_liquidity",
  "rsi_block",
  "volume_block",
  "profitability_block",
  "unknown",
] as const;

export type RejectionReasonCode = (typeof REJECTION_REASON_CODES)[number];

export const REJECTION_REASON_LABELS: Record<RejectionReasonCode, string> = {
  rsi: "RSI hors zone",
  volume: "Volume insuffisant",
  range: "Marché en range / structure faible",
  spread: "Spread trop large",
  trend: "Tendance opposée",
  structure: "Structure de marché insuffisante",
  orderbook: "Carnet d'ordres défavorable",
  cooldown: "Cooldown actif sur la paire",
  profitability: "Profitabilité nette insuffisante",
  exposure: "Exposition maximale atteinte",
  capacity: "Capacité d'ordres simultanés atteinte",
  config: "Bloqué par la configuration",
  no_pullback: "Aucun pullback détecté",
  failed_retest: "Retest échoué",
  weak_rebound: "Rebond trop faible",
  too_extended: "Mouvement déjà trop étendu",
  "15m_opposed": "Biais 15m opposé",
  market_data: "Données de marché indisponibles",
  provider_limit: "Contrainte provider",
  funding: "Capital non finançable",
  duplicate_position: "Position déjà ouverte",
  engine_stopped: "Moteur arrêté",
  trading_blocked: "Trading bloqué (désynchronisation provider)",
  invalid_plan: "Plan TP/SL invalide",
  binance_min_notional_failure: "Notionnel sous le minimum Binance (MIN_NOTIONAL / NOTIONAL)",
  binance_lot_size_failure: "Quantité hors LOT_SIZE Binance",
  binance_market_lot_size_failure: "Quantité hors MARKET_LOT_SIZE Binance",
  binance_price_filter_failure: "Prix non conforme au PRICE_FILTER Binance",
  binance_percent_price_failure: "Prix hors PERCENT_PRICE_BY_SIDE Binance",
  insufficient_balance: "Solde Spot insuffisant",
  provider_sync_mismatch: "Divergence entre exposition interne et Binance",
  binance_quote_volume_1m_below_min: "Volume notionnel 1m sous le minimum",
  binance_quote_volume_5m_below_min: "Volume notionnel 5m sous le minimum",
  binance_relative_volume_below_min: "Volume relatif 1m/5m sous le minimum",
  binance_spread_above_max: "Spread au-dessus du maximum autorisé",
  binance_depth_below_min: "Profondeur du carnet insuffisante",
  binance_order_too_large_for_liquidity: "Ordre trop gros pour la liquidité disponible",
  rsi_block: "RSI bloquant",
  volume_block: "Volume bloquant",
  profitability_block: "Profitabilité nette insuffisante",
  unknown: "Raison non catégorisée",
};

const REASON_MATCHERS: [RegExp, RejectionReasonCode][] = [
  [/percent_price/i, "binance_percent_price_failure"],
  [/market_lot_size/i, "binance_market_lot_size_failure"],
  [/lot_size/i, "binance_lot_size_failure"],
  [/min_notional|max_notional/i, "binance_min_notional_failure"],
  [/tick_size|price_filter|invalid_price/i, "binance_price_filter_failure"],
  [/insufficient_balance|solde/i, "insufficient_balance"],
  [/drift|désynchron|desynchron|mismatch/i, "provider_sync_mismatch"],
  [/rsi/i, "rsi"],
  [/volume/i, "volume"],
  [/range/i, "range"],
  [/spread/i, "spread"],
  [/pullback/i, "no_pullback"],
  [/retest/i, "failed_retest"],
  [/rebond|rebound/i, "weak_rebound"],
  [/étendu|extended/i, "too_extended"],
  [/15m/i, "15m_opposed"],
  [/tendance|trend/i, "trend"],
  [/structure/i, "structure"],
  [/carnet|orderbook/i, "orderbook"],
  [/cooldown/i, "cooldown"],
  [/profit/i, "profitability"],
  [/exposition|exposure/i, "exposure"],
  [/capacit|freeze/i, "capacity"],
  [/config/i, "config"],
  [/prix|bougie|indicateur|donnée|placeholder|synchronisation/i, "market_data"],
  [/minimum|maximum|provider|paire inactive|devise/i, "provider_limit"],
  [/capital|finan/i, "funding"],
  [/déjà ouverte/i, "duplicate_position"],
  [/arrêt|stopp/i, "engine_stopped"],
  [/bloqu/i, "trading_blocked"],
  [/plan|tp\/sl/i, "invalid_plan"],
];

/** Normalise une raison libre (ou un code moteur) vers un code canonique. */
export function normalizeRejectionReason(input: string | null | undefined): RejectionReasonCode {
  if (!input) return "unknown";
  const raw = input.trim();
  if ((REJECTION_REASON_CODES as readonly string[]).includes(raw)) return raw as RejectionReasonCode;
  for (const [pattern, code] of REASON_MATCHERS) {
    if (pattern.test(raw)) return code;
  }
  return "unknown";
}

export function reasonLabel(code: string | null | undefined): string {
  return REJECTION_REASON_LABELS[normalizeRejectionReason(code)];
}

/* --------------------------------------------------------------- modèle */

export type OrderEventPayloadValue = string | number | boolean | null;
export type OrderEventPayload = Record<string, OrderEventPayloadValue>;

export interface OrderEventDto {
  id: string;
  eventKey: string;
  cycleId: string | null;
  pair: string;
  strategyId: string;
  side: "long" | "short";
  status: OrderEventStatus;
  stage: OrderEventStage;
  rejectionReason: RejectionReasonCode | null;
  reasonDetail: string | null;
  positionId: string | null;
  environmentCode: string;
  simulated: boolean;
  entryPrice: number | null;
  takeProfit: number | null;
  stopLoss: number | null;
  notionalUsd: number | null;
  confidence: number | null;
  expectedNetPnlUsd: number | null;
  regime: string | null;
  payload: OrderEventPayload;
  occurrenceCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface OrderEventCounters {
  total: number;
  byStatus: Record<OrderEventStatus, number>;
  byStage: Record<OrderEventStage, number>;
  /** Santé par paire : détections, blocages, exécutions. */
  byPair: HealthRow[];
  /** Santé par stratégie : mêmes métriques, même source d'événements. */
  byStrategy: HealthRow[];
  byReason: { code: RejectionReasonCode; label: string; count: number; lastAt: string; pairs: string[] }[];
  nonExecuted: number;
  executed: number;
}

export interface HealthRow {
  key: string;
  total: number;
  detected: number;
  blocked: number;
  executed: number;
  /** Ratio d'exécution (0-1) : exécutés / total. */
  healthScore: number;
  topReason: RejectionReasonCode | null;
  lastAt: string;
}

export function emptyCounters(): OrderEventCounters {
  const byStatus = Object.fromEntries(ORDER_EVENT_STATUSES.map((s) => [s, 0])) as Record<OrderEventStatus, number>;
  const byStage = Object.fromEntries(ORDER_EVENT_STAGES.map((s) => [s, 0])) as Record<OrderEventStage, number>;
  return { total: 0, byStatus, byStage, byPair: [], byStrategy: [], byReason: [], nonExecuted: 0, executed: 0 };
}

const BLOCKED_STATUSES: OrderEventStatus[] = ["filtered", "rejected", "ignored", "cancelled"];

function buildHealth(events: readonly OrderEventDto[], key: (event: OrderEventDto) => string): HealthRow[] {
  const map = new Map<string, HealthRow & { reasons: Map<RejectionReasonCode, number> }>();
  for (const event of events) {
    const id = key(event);
    const weight = Math.max(1, event.occurrenceCount);
    const row =
      map.get(id) ??
      {
        key: id,
        total: 0,
        detected: 0,
        blocked: 0,
        executed: 0,
        healthScore: 0,
        topReason: null,
        lastAt: event.lastSeenAt,
        reasons: new Map<RejectionReasonCode, number>(),
      };
    row.total += weight;
    if (event.status === "detected") row.detected += weight;
    if (BLOCKED_STATUSES.includes(event.status)) row.blocked += weight;
    if (!isNonExecuted(event.status)) row.executed += weight;
    if (event.lastSeenAt > row.lastAt) row.lastAt = event.lastSeenAt;
    if (event.rejectionReason) {
      row.reasons.set(event.rejectionReason, (row.reasons.get(event.rejectionReason) ?? 0) + weight);
    }
    map.set(id, row);
  }
  return [...map.values()]
    .map(({ reasons, ...row }) => ({
      ...row,
      healthScore: row.total > 0 ? Number((row.executed / row.total).toFixed(3)) : 0,
      topReason: [...reasons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    }))
    .sort((a, b) => b.total - a.total);
}

/** Compteurs dérivés — utilisés à l'identique par le cockpit, les logs et l'historique. */
export function computeCounters(events: readonly OrderEventDto[]): OrderEventCounters {
  const counters = emptyCounters();
  const reasons = new Map<RejectionReasonCode, { count: number; lastAt: string; pairs: Set<string> }>();

  for (const event of events) {
    const weight = Math.max(1, event.occurrenceCount);
    counters.total += weight;
    if (counters.byStatus[event.status] === undefined) counters.byStatus[event.status] = 0;
    counters.byStatus[event.status] += weight;
    if (counters.byStage[event.stage] === undefined) counters.byStage[event.stage] = 0;
    counters.byStage[event.stage] += weight;
    if (isNonExecuted(event.status)) counters.nonExecuted += weight;
    else counters.executed += weight;
    if (event.rejectionReason) {
      const bucket = reasons.get(event.rejectionReason) ?? { count: 0, lastAt: event.lastSeenAt, pairs: new Set<string>() };
      bucket.count += weight;
      if (event.lastSeenAt > bucket.lastAt) bucket.lastAt = event.lastSeenAt;
      bucket.pairs.add(event.pair);
      reasons.set(event.rejectionReason, bucket);
    }
  }

  counters.byReason = [...reasons.entries()]
    .map(([code, bucket]) => ({
      code,
      label: REJECTION_REASON_LABELS[code],
      count: bucket.count,
      lastAt: bucket.lastAt,
      pairs: [...bucket.pairs],
    }))
    .sort((a, b) => b.count - a.count);

  counters.byPair = buildHealth(events, (event) => event.pair);
  counters.byStrategy = buildHealth(events, (event) => event.strategyId);

  return counters;
}

/* ---------------------------------------------------------------- export */

export const ORDER_EVENT_CSV_COLUMNS = [
  "lastSeenAt",
  "firstSeenAt",
  "cycleId",
  "pair",
  "strategyId",
  "side",
  "status",
  "stage",
  "rejectionReason",
  "reasonDetail",
  "occurrenceCount",
  "entryPrice",
  "takeProfit",
  "stopLoss",
  "notionalUsd",
  "confidence",
  "expectedNetPnlUsd",
  "regime",
  "environmentCode",
  "simulated",
  "positionId",
  "payload",
] as const;

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",;\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function orderEventsToCsv(events: readonly OrderEventDto[]): string {
  const header = ORDER_EVENT_CSV_COLUMNS.join(",");
  const lines = events.map((event) =>
    ORDER_EVENT_CSV_COLUMNS.map((column) =>
      csvCell(column === "payload" ? JSON.stringify(event.payload ?? {}) : (event as unknown as Record<string, unknown>)[column]),
    ).join(","),
  );
  return [header, ...lines].join("\n");
}

export function orderEventsToJson(events: readonly OrderEventDto[]): string {
  return JSON.stringify(events, null, 2);
}
/* -------------------------------------------- phases moteur (entonnoir) */

/**
 * Étapes lisibles du pipeline moteur, dérivées du couple statut/stage.
 * detected → qualified → sized → sent → filled, avec rejected en sortie.
 */
export const ENGINE_PHASES = ["detected", "qualified", "sized", "sent", "filled", "rejected"] as const;

export type EnginePhase = (typeof ENGINE_PHASES)[number];

export const ENGINE_PHASE_LABELS: Record<EnginePhase, string> = {
  detected: "Détecté",
  qualified: "Qualifié",
  sized: "Dimensionné",
  sent: "Envoyé",
  filled: "Exécuté",
  rejected: "Rejeté",
};

export const ENGINE_PHASE_HINTS: Record<EnginePhase, string> = {
  detected: "Signal brut produit par une stratégie active.",
  qualified: "Filtres marché, liquidité et régime validés.",
  sized: "Quantité conforme aux filtres Binance et au capital libre.",
  sent: "Ordre transmis au provider, en attente d'exécution.",
  filled: "Ordre exécuté (totalement) puis suivi jusqu'à clôture.",
  rejected: "Signal filtré, rejeté ou annulé avant exécution.",
};

export const ENGINE_PHASE_TONES: Record<EnginePhase, OrderTone> = {
  detected: "info",
  qualified: "primary",
  sized: "primary",
  sent: "warning",
  filled: "success",
  rejected: "danger",
};

export function phaseOf(event: { status: OrderEventStatus; stage: OrderEventStage }): EnginePhase {
  switch (event.status) {
    case "detected":
      return event.stage === "detection" ? "detected" : "qualified";
    case "simulated":
      return "sized";
    case "submitted":
    case "partially_filled":
      return "sent";
    case "filled":
    case "closed":
      return "filled";
    default:
      return "rejected";
  }
}

export function countByPhase(events: { status: OrderEventStatus; stage: OrderEventStage }[]): Record<EnginePhase, number> {
  const out = Object.fromEntries(ENGINE_PHASES.map((phase) => [phase, 0])) as Record<EnginePhase, number>;
  for (const event of events) out[phaseOf(event)] += 1;
  return out;
}

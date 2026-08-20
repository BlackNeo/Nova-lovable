/**
 * Agrégation pure des rejets journalisés (`order_events`).
 *
 * Lecture seule : ce module ne décide rien, n'écrit rien et n'influence aucun
 * bloc Copilot. Il transforme des événements déjà journalisés en statistiques
 * `paire × stratégie × raison`, pour repérer d'un coup d'œil les blocs trop
 * agressifs (typiquement `volume_block`).
 */

import { REJECTION_REASON_LABELS, type OrderEventDto, type RejectionReasonCode } from "./order-events";

/** Décision Copilot telle que journalisée dans `payload_json.copilotAction`. */
export type CopilotOutcome = "hard_reject" | "soft_pass_reject" | "offer" | "other" | "unclassified";

/** Part des signaux au-delà de laquelle un bloc est signalé comme dominant. */
export const DOMINANT_BLOCK_THRESHOLD = 0.35;

export interface RejectionFilters {
  pair?: string | undefined;
  strategy?: string | undefined;
  environment?: string | undefined;
  provider?: string | undefined;
  reason?: string | undefined;
}

export interface RejectionEvent {
  pair: string;
  strategy: string;
  /** Code normalisé ; null quand l'événement n'est pas un rejet. */
  reason: RejectionReasonCode | null;
  status: string;
  stage: string;
  environment: string;
  /** Provider de données ; null tant que les logs ne le portent pas. */
  provider: string | null;
  outcome: CopilotOutcome;
  /** Nombre d'occurrences agrégées sous ce même événement (≥ 1). */
  occurrences: number;
  lastSeenAt: string;
}

const OUTCOMES: CopilotOutcome[] = ["hard_reject", "soft_pass_reject", "offer", "other", "unclassified"];

function readString(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function toOutcome(action: string | null): CopilotOutcome {
  if (action === null) return "unclassified";
  if (action === "hard_reject" || action === "soft_pass_reject" || action === "offer") return action;
  return "other";
}

/**
 * Projette un événement d'ordre en ligne d'analyse. Aucun champ n'est modifié
 * en base : on se contente de lire des clés additives déjà présentes.
 */
export function toRejectionEvent(event: OrderEventDto): RejectionEvent {
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  return {
    pair: event.pair,
    strategy: event.strategyId,
    reason: event.rejectionReason,
    status: event.status,
    stage: event.stage,
    environment: event.environmentCode,
    provider:
      readString(payload, "ds_dataProviderUsed") ??
      readString(payload, "dataProviderUsed") ??
      readString(payload, "providerCode"),
    outcome: toOutcome(readString(payload, "copilotAction")),
    occurrences: Math.max(1, Number(event.occurrenceCount) || 1),
    lastSeenAt: event.lastSeenAt,
  };
}

export function applyRejectionFilters(
  events: readonly RejectionEvent[],
  filters: RejectionFilters = {},
): RejectionEvent[] {
  return events.filter(
    (event) =>
      (filters.pair === undefined || event.pair === filters.pair) &&
      (filters.strategy === undefined || event.strategy === filters.strategy) &&
      (filters.environment === undefined || event.environment === filters.environment) &&
      (filters.provider === undefined || event.provider === filters.provider) &&
      (filters.reason === undefined || event.reason === filters.reason),
  );
}

export interface ReasonRow {
  pair: string;
  strategy: string;
  reason: RejectionReasonCode;
  label: string;
  /** Occurrences cumulées (un événement agrégé compte pour son occurrenceCount). */
  count: number;
  /** Événements distincts derrière ce count. */
  events: number;
  /** Part du total des signaux de la sélection. */
  pctOfSignals: number;
  lastSeenAt: string;
}

export interface ReasonTotal {
  reason: RejectionReasonCode;
  label: string;
  count: number;
  pctOfSignals: number;
  /** Part des signaux au-dessus du seuil : bloc probablement trop agressif. */
  dominant: boolean;
  pairs: string[];
}

export interface MatrixCell {
  pair: string;
  strategy: string;
  signals: number;
  rejected: number;
  /** rejected / signals, dans [0, 1]. */
  rejectionRate: number;
  topReason: RejectionReasonCode | null;
  topReasonLabel: string | null;
}

export interface RejectionAnalytics {
  /** Occurrences totales de la sélection (rejets et non-rejets confondus). */
  totalSignals: number;
  totalEvents: number;
  rejectedSignals: number;
  rejectionRate: number;
  /** Répartition en occurrences par décision Copilot. */
  outcomeCounts: Record<CopilotOutcome, number>;
  outcomeShares: Record<CopilotOutcome, number>;
  /** Part des signaux portant une décision Copilot exploitable. */
  outcomeCoverage: number;
  topReason: ReasonTotal | null;
  reasonTotals: ReasonTotal[];
  rows: ReasonRow[];
  matrix: MatrixCell[];
  pairs: string[];
  strategies: string[];
  dominantReasons: ReasonTotal[];
  lastSeenAt: string | null;
}

const share = (part: number, total: number): number => (total <= 0 ? 0 : Number((part / total).toFixed(4)));

const reasonLabelOf = (reason: RejectionReasonCode): string => REJECTION_REASON_LABELS[reason] ?? reason;

/**
 * Agrège les événements filtrés. Les pourcentages sont calculés sur le total
 * des signaux de la sélection, pas sur les seuls rejets : « volume_block à 42 % »
 * se lit donc « 42 % de tous les signaux ont été stoppés par le volume ».
 */
export function aggregateRejections(
  events: readonly RejectionEvent[],
  filters: RejectionFilters = {},
): RejectionAnalytics {
  const scoped = applyRejectionFilters(events, filters);

  const empty = OUTCOMES.reduce(
    (acc, outcome) => ({ ...acc, [outcome]: 0 }),
    {} as Record<CopilotOutcome, number>,
  );
  const outcomeCounts: Record<CopilotOutcome, number> = { ...empty };

  let totalSignals = 0;
  let rejectedSignals = 0;
  let lastSeenAt: string | null = null;

  const rowMap = new Map<string, ReasonRow>();
  const reasonMap = new Map<RejectionReasonCode, { count: number; pairs: Set<string> }>();
  const cellMap = new Map<string, { cell: MatrixCell; reasons: Map<RejectionReasonCode, number> }>();
  const pairs = new Set<string>();
  const strategies = new Set<string>();

  for (const event of scoped) {
    totalSignals += event.occurrences;
    outcomeCounts[event.outcome] += event.occurrences;
    pairs.add(event.pair);
    strategies.add(event.strategy);
    if (lastSeenAt === null || event.lastSeenAt > lastSeenAt) lastSeenAt = event.lastSeenAt;

    const cellKey = `${event.pair}|${event.strategy}`;
    const cellEntry = cellMap.get(cellKey) ?? {
      cell: {
        pair: event.pair,
        strategy: event.strategy,
        signals: 0,
        rejected: 0,
        rejectionRate: 0,
        topReason: null,
        topReasonLabel: null,
      },
      reasons: new Map<RejectionReasonCode, number>(),
    };
    cellEntry.cell.signals += event.occurrences;
    cellMap.set(cellKey, cellEntry);

    if (event.reason === null) continue;

    rejectedSignals += event.occurrences;
    cellEntry.cell.rejected += event.occurrences;
    cellEntry.reasons.set(event.reason, (cellEntry.reasons.get(event.reason) ?? 0) + event.occurrences);

    const rowKey = `${event.pair}|${event.strategy}|${event.reason}`;
    const row = rowMap.get(rowKey);
    if (row) {
      row.count += event.occurrences;
      row.events += 1;
      if (event.lastSeenAt > row.lastSeenAt) row.lastSeenAt = event.lastSeenAt;
    } else {
      rowMap.set(rowKey, {
        pair: event.pair,
        strategy: event.strategy,
        reason: event.reason,
        label: reasonLabelOf(event.reason),
        count: event.occurrences,
        events: 1,
        pctOfSignals: 0,
        lastSeenAt: event.lastSeenAt,
      });
    }

    const reasonEntry = reasonMap.get(event.reason) ?? { count: 0, pairs: new Set<string>() };
    reasonEntry.count += event.occurrences;
    reasonEntry.pairs.add(event.pair);
    reasonMap.set(event.reason, reasonEntry);
  }

  const rows = [...rowMap.values()]
    .map((row) => ({ ...row, pctOfSignals: share(row.count, totalSignals) }))
    .sort((a, b) => b.count - a.count);

  const reasonTotals: ReasonTotal[] = [...reasonMap.entries()]
    .map(([reason, entry]) => {
      const pctOfSignals = share(entry.count, totalSignals);
      return {
        reason,
        label: reasonLabelOf(reason),
        count: entry.count,
        pctOfSignals,
        dominant: pctOfSignals >= DOMINANT_BLOCK_THRESHOLD,
        pairs: [...entry.pairs].sort(),
      };
    })
    .sort((a, b) => b.count - a.count);

  const matrix = [...cellMap.values()]
    .map(({ cell, reasons }) => {
      const top = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0];
      return {
        ...cell,
        rejectionRate: share(cell.rejected, cell.signals),
        topReason: top ? top[0] : null,
        topReasonLabel: top ? reasonLabelOf(top[0]) : null,
      };
    })
    .sort((a, b) => b.rejectionRate - a.rejectionRate || b.signals - a.signals);

  const outcomeShares = OUTCOMES.reduce(
    (acc, outcome) => ({ ...acc, [outcome]: share(outcomeCounts[outcome], totalSignals) }),
    {} as Record<CopilotOutcome, number>,
  );

  return {
    totalSignals,
    totalEvents: scoped.length,
    rejectedSignals,
    rejectionRate: share(rejectedSignals, totalSignals),
    outcomeCounts,
    outcomeShares,
    outcomeCoverage: share(totalSignals - outcomeCounts.unclassified, totalSignals),
    topReason: reasonTotals[0] ?? null,
    reasonTotals,
    rows,
    matrix,
    pairs: [...pairs].sort(),
    strategies: [...strategies].sort(),
    dominantReasons: reasonTotals.filter((entry) => entry.dominant),
    lastSeenAt,
  };
}

/** Valeurs distinctes disponibles pour alimenter les listes de filtres. */
export function rejectionFacets(events: readonly RejectionEvent[]): {
  pairs: string[];
  strategies: string[];
  environments: string[];
  providers: string[];
  reasons: RejectionReasonCode[];
} {
  const pairs = new Set<string>();
  const strategies = new Set<string>();
  const environments = new Set<string>();
  const providers = new Set<string>();
  const reasons = new Set<RejectionReasonCode>();
  for (const event of events) {
    pairs.add(event.pair);
    strategies.add(event.strategy);
    environments.add(event.environment);
    if (event.provider) providers.add(event.provider);
    if (event.reason) reasons.add(event.reason);
  }
  return {
    pairs: [...pairs].sort(),
    strategies: [...strategies].sort(),
    environments: [...environments].sort(),
    providers: [...providers].sort(),
    reasons: [...reasons].sort(),
  };
}

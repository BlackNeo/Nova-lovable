// Pipeline unique d'événements d'ordres : détection, filtrage, rejet, exécution.
// TOUT passe par recordOrderEvent — aucun filtre ne doit court-circuiter
// l'écriture en base : la journalisation précède toujours la décision.

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import {
  computeCounters,
  normalizeRejectionReason,
  reasonLabel,
  type OrderEventCounters,
  type OrderEventDto,
  type OrderEventPayload,
  type OrderEventStage,
  type OrderEventStatus,
} from "./domain/order-events";
import { runtimeLog } from "./rbac.server";
import {
  executionModeTrace,
  isSimulated,
  resolveExecutionMode,
  type ExecutionPath,
} from "./domain/execution-mode";

export interface RecordOrderEventInput {
  pair: string;
  strategyId: string;
  status: OrderEventStatus;
  stage?: OrderEventStage;
  side?: "long" | "short";
  rejectionReason?: string | null;
  reasonDetail?: string | null;
  positionId?: string | null;
  environmentCode?: string;
  simulated?: boolean;
  entryPrice?: number | null;
  takeProfit?: number | null;
  stopLoss?: number | null;
  notionalUsd?: number | null;
  confidence?: number | null;
  expectedNetPnlUsd?: number | null;
  regime?: string | null;
  cycleId?: string | null;
  payload?: OrderEventPayload;
  /** Chemin d'exécution explicite (additif) ; dérivé du statut sinon. */
  executionPath?: ExecutionPath;
  /** Force une ligne distincte (événements d'exécution). */
  unique?: boolean;
}

type Row = Record<string, unknown>;

function toDto(row: Row): OrderEventDto {
  const num = (key: string): number | null => {
    const value = row[key];
    return value === null || value === undefined ? null : Number(value);
  };
  return {
    id: String(row["id"]),
    eventKey: String(row["event_key"]),
    cycleId: (row["cycle_id"] as string | null) ?? null,
    pair: String(row["pair"]),
    strategyId: String(row["strategy_id"]),
    side: row["side"] === "short" ? "short" : "long",
    status: String(row["status"]) as OrderEventStatus,
    stage: (String(row["stage"]) as OrderEventStage) ?? "detection",
    rejectionReason: row["rejection_reason"] ? normalizeRejectionReason(String(row["rejection_reason"])) : null,
    reasonDetail: (row["reason_detail"] as string | null) ?? null,
    positionId: (row["position_id"] as string | null) ?? null,
    environmentCode: String(row["environment_code"] ?? "simulation"),
    simulated: Boolean(row["simulated"]),
    entryPrice: num("entry_price"),
    takeProfit: num("take_profit"),
    stopLoss: num("stop_loss"),
    notionalUsd: num("notional_usd"),
    confidence: num("confidence"),
    expectedNetPnlUsd: num("expected_net_pnl_usd"),
    regime: (row["regime"] as string | null) ?? null,
    payload: (row["payload_json"] as OrderEventPayload | null) ?? {},
    occurrenceCount: Number(row["occurrence_count"] ?? 1),
    firstSeenAt: String(row["first_seen_at"]),
    lastSeenAt: String(row["last_seen_at"]),
  };
}

function hourBucket(date = new Date()): string {
  return date.toISOString().slice(0, 13);
}

function buildEventKey(input: RecordOrderEventInput, reason: string | null): string {
  if (input.unique || input.positionId) {
    return `${input.status}:${input.positionId ?? input.pair}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  }
  return `${input.status}:${input.pair}:${input.strategyId}:${reason ?? "none"}:${hourBucket()}`;
}

const LOG_LEVEL: Partial<Record<OrderEventStatus, "info" | "warn" | "error">> = {
  rejected: "warn",
  filtered: "warn",
  cancelled: "warn",
};

/**
 * Enregistre un événement d'ordre ET son log runtime associé.
 * Les événements récurrents (même paire / stratégie / statut / raison dans
 * l'heure) sont agrégés via occurrence_count, jamais supprimés.
 */
/** Statuts correspondant à une exécution effective (simulée ou réelle). */
const EXECUTED_STATUSES: ReadonlySet<string> = new Set(["simulated", "filled", "closed"]);

function buildRow(input: RecordOrderEventInput, reason: string | null, eventKey: string, now: string) {
  const environmentCode = input.environmentCode ?? "simulation";
  const mode = resolveExecutionMode(environmentCode);
  // Traçabilité additive : aucun champ existant n'est renommé ni retypé.
  const trace = executionModeTrace({
    environmentCode,
    mode,
    path: input.executionPath,
    executed: EXECUTED_STATUSES.has(input.status),
  });
  return {
    event_key: eventKey,
    cycle_id: input.cycleId ?? null,
    pair: input.pair,
    strategy_id: input.strategyId,
    side: input.side ?? "long",
    status: input.status,
    stage: input.stage ?? "detection",
    rejection_reason: reason,
    reason_detail: input.reasonDetail ?? (input.rejectionReason ? reasonLabel(input.rejectionReason) : null),
    position_id: input.positionId ?? null,
    environment_code: environmentCode,
    // Valeur explicite prioritaire ; sinon dérivée de la politique d'environnement.
    simulated: input.simulated ?? isSimulated(mode),
    entry_price: input.entryPrice ?? null,
    take_profit: input.takeProfit ?? null,
    stop_loss: input.stopLoss ?? null,
    notional_usd: input.notionalUsd ?? null,
    confidence: input.confidence ?? null,
    expected_net_pnl_usd: input.expectedNetPnlUsd ?? null,
    regime: input.regime ?? null,
    payload_json: { ...(input.payload ?? {}), ...trace } as never,
    last_seen_at: now,
    updated_at: now,
  };
}

export async function recordOrderEvent(input: RecordOrderEventInput): Promise<OrderEventDto | null> {
  const reason = input.rejectionReason ? normalizeRejectionReason(input.rejectionReason) : null;
  const eventKey = buildEventKey(input, reason);
  const now = new Date().toISOString();
  const base = buildRow(input, reason, eventKey, now);

  const { data: existing } = await supabaseAdmin
    .from("order_events")
    .select("id, occurrence_count")
    .eq("event_key", eventKey)
    .maybeSingle();

  let row: Row | null = null;
  if (existing) {
    const { data } = await supabaseAdmin
      .from("order_events")
      .update({ ...base, occurrence_count: Number(existing.occurrence_count ?? 1) + 1 } as never)
      .eq("id", existing.id)
      .select("*")
      .maybeSingle();
    row = (data as Row) ?? null;
  } else {
    const { data } = await supabaseAdmin
      .from("order_events")
      .insert({ ...base, occurrence_count: 1, first_seen_at: now } as never)
      .select("*")
      .maybeSingle();
    row = (data as Row) ?? null;
  }

  // Journalisation systématique : un événement d'ordre est toujours traçable
  // dans les logs, avec timestamp, paire, stratégie, sens, statut et raison.
  await runtimeLog({
    level: LOG_LEVEL[input.status] ?? "info",
    category: "signals",
    eventCode: `order_event.${input.status}`,
    message: `${input.pair} / ${input.strategyId} · ${input.side ?? "long"} · ${input.status}${
      reason ? ` — ${reasonLabel(reason)}` : ""
    }`,
    payload: {
      pair: input.pair,
      strategy: input.strategyId,
      side: input.side ?? "long",
      status: input.status,
      rejectionReason: reason,
      entryPrice: input.entryPrice ?? null,
      takeProfit: input.takeProfit ?? null,
      stopLoss: input.stopLoss ?? null,
      notionalUsd: input.notionalUsd ?? null,
      positionId: input.positionId ?? null,
      at: now,
    },
  });

  return row ? toDto(row) : null;
}

/** Enregistre en lot (un cycle moteur complet). */
export async function recordOrderEvents(inputs: RecordOrderEventInput[]): Promise<number> {
  if (inputs.length === 0) return 0;
  const now = new Date().toISOString();

  // Déduplication intra-cycle : un même couple (statut, paire, stratégie,
  // raison) ne produit qu'une ligne, avec son compteur d'occurrences.
  const grouped = new Map<string, { input: RecordOrderEventInput; reason: string | null; count: number }>();
  for (const input of inputs) {
    const reason = input.rejectionReason ? normalizeRejectionReason(input.rejectionReason) : null;
    const key = buildEventKey(input, reason);
    const current = grouped.get(key);
    if (current) current.count += 1;
    else grouped.set(key, { input, reason, count: 1 });
  }

  const keys = [...grouped.keys()];
  const { data: existingRows } = await supabaseAdmin
    .from("order_events")
    .select("id, event_key, occurrence_count")
    .in("event_key", keys);
  const existing = new Map((existingRows ?? []).map((row) => [String(row.event_key), row]));

  const inserts: Record<string, unknown>[] = [];
  const updates: Promise<unknown>[] = [];

  for (const [key, group] of grouped) {
    const row = { ...buildRow(group.input, group.reason, key, now) };
    const found = existing.get(key);
    if (found) {
      const occurrence = Number(found.occurrence_count ?? 1) + group.count;
      updates.push(
        (async () => {
          await supabaseAdmin
            .from("order_events")
            .update({ ...row, occurrence_count: occurrence } as never)
            .eq("id", found.id);
        })(),
      );
    } else {
      inserts.push({ ...row, occurrence_count: group.count, first_seen_at: now });
    }
  }

  if (inserts.length > 0) await supabaseAdmin.from("order_events").insert(inserts as never);
  if (updates.length > 0) await Promise.all(updates);

  // Journal runtime : un enregistrement par cause, avec les couples concernés.
  const byCause = new Map<string, { status: OrderEventStatus; reason: string | null; keys: string[] }>();
  for (const group of grouped.values()) {
    const causeKey = `${group.input.status}::${group.reason ?? "none"}`;
    const bucket = byCause.get(causeKey) ?? { status: group.input.status, reason: group.reason, keys: [] };
    bucket.keys.push(`${group.input.pair}:${group.input.strategyId}`);
    byCause.set(causeKey, bucket);
  }
  for (const cause of byCause.values()) {
    await runtimeLog({
      level: LOG_LEVEL[cause.status] ?? "info",
      category: "signals",
      eventCode: `order_event.${cause.status}`,
      message: `${cause.keys.length} ordre(s) · ${cause.status}${cause.reason ? ` — ${reasonLabel(cause.reason)}` : ""} (${cause.keys.slice(0, 8).join(", ")})`,
      payload: { status: cause.status, rejectionReason: cause.reason, count: cause.keys.length, keys: cause.keys, at: now },
    });
  }

  return grouped.size;
}

export interface OrderEventQuery {
  statuses?: OrderEventStatus[] | undefined;
  pair?: string | undefined;
  strategyId?: string | undefined;
  reason?: string | undefined;
  limit?: number | undefined;
  sinceHours?: number | undefined;
}

export async function listOrderEvents(query: OrderEventQuery = {}): Promise<OrderEventDto[]> {
  let request = supabaseAdmin.from("order_events").select("*").order("last_seen_at", { ascending: false });
  if (query.statuses?.length) request = request.in("status", query.statuses);
  if (query.pair) request = request.eq("pair", query.pair);
  if (query.strategyId) request = request.eq("strategy_id", query.strategyId);
  if (query.reason) request = request.eq("rejection_reason", normalizeRejectionReason(query.reason));
  if (query.sinceHours) {
    request = request.gte("last_seen_at", new Date(Date.now() - query.sinceHours * 3_600_000).toISOString());
  }
  const { data } = await request.limit(query.limit ?? 300);
  return (data ?? []).map((row) => toDto(row as Row));
}

export interface OrderEventFeed {
  generatedAt: string;
  events: OrderEventDto[];
  counters: OrderEventCounters;
}

/** Vue unique consommée par le cockpit, les logs et l'historique. */
export async function buildOrderEventFeed(query: OrderEventQuery = {}): Promise<OrderEventFeed> {
  const events = await listOrderEvents(query);
  return { generatedAt: new Date().toISOString(), events, counters: computeCounters(events) };
}

/** Purge des événements d'ordres (logs de signaux) — ciblée ou globale. */
export async function purgeOrderEventRows(params: {
  ids?: string[] | undefined;
  statuses?: OrderEventStatus[] | undefined;
  olderThanHours?: number | undefined;
}): Promise<number> {
  let request = supabaseAdmin.from("order_events").delete();
  if (params.ids?.length) request = request.in("id", params.ids);
  if (params.statuses?.length) request = request.in("status", params.statuses);
  if (params.olderThanHours) {
    request = request.lt("last_seen_at", new Date(Date.now() - params.olderThanHours * 3_600_000).toISOString());
  }
  if (!params.ids?.length && !params.statuses?.length && !params.olderThanHours) {
    request = request.gte("last_seen_at", "1970-01-01T00:00:00.000Z");
  }
  const { data } = await request.select("id");
  return (data ?? []).length;
}
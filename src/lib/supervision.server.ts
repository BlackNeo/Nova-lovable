/**
 * Supervision du moteur en mode « CRON applicatif ».
 *
 * Le moteur tourne tant que l'utilisateur ne l'a pas explicitement arrêté, mais
 * il s'arrête automatiquement si plus personne ne le supervise (pas de
 * heartbeat depuis N heures) ou si un garde-fou global se déclenche
 * (perte journalière maximale atteinte).
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import { runtimeLog } from "./rbac.server";

export type EngineRunState = "running" | "paused" | "stopped" | "stale";

export interface CooldownDto {
  pair: string;
  strategyId: string;
  untilAt: string;
  reason: string | null;
}

export interface SupervisionDto {
  runState: EngineRunState;
  requestedState: "running" | "paused" | "stopped";
  heartbeatAt: string | null;
  pausedAt: string | null;
  autoStopHours: number;
  autoStopAt: string | null;
  dailyLossLimitUsd: number;
  dailyRealizedPnlUsd: number;
  dailyLossBreached: boolean;
  defaultCooldownMinutes: number;
  guardReason: string | null;
  cooldowns: CooldownDto[];
}

type ControlRow = Record<string, unknown>;

async function readRow(): Promise<ControlRow> {
  const { data } = await supabaseAdmin.from("engine_control").select("*").eq("singleton", true).maybeSingle();
  return (data ?? {}) as ControlRow;
}

async function patchRow(patch: Record<string, unknown>): Promise<void> {
  await supabaseAdmin
    .from("engine_control")
    .update({ ...patch, updated_at: new Date().toISOString() } as never)
    .eq("singleton", true);
}

function num(row: ControlRow, key: string, fallback: number): number {
  const value = Number(row[key]);
  return Number.isFinite(value) ? value : fallback;
}

/** PnL réalisé depuis minuit UTC (positions clôturées). */
export async function dailyRealizedPnlUsd(): Promise<number> {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const { data } = await supabaseAdmin
    .from("positions")
    .select("realized_pnl_usd")
    .eq("status", "closed")
    .gte("closed_at", since.toISOString());
  return Number(
    ((data ?? []) as { realized_pnl_usd: number | null }[])
      .reduce((sum, row) => sum + (row.realized_pnl_usd ?? 0), 0)
      .toFixed(2),
  );
}

/** Cooldowns encore actifs (couple crypto / stratégie). */
export async function activeCooldowns(): Promise<CooldownDto[]> {
  const { data } = await supabaseAdmin
    .from("engine_cooldowns")
    .select("pair, strategy_id, until_at, reason")
    .gt("until_at", new Date().toISOString())
    .order("until_at", { ascending: true });
  return ((data ?? []) as { pair: string; strategy_id: string; until_at: string; reason: string | null }[]).map(
    (row) => ({ pair: row.pair, strategyId: row.strategy_id, untilAt: row.until_at, reason: row.reason }),
  );
}

export async function isCooldownActive(pair: string, strategyId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("engine_cooldowns")
    .select("until_at")
    .eq("pair", pair)
    .eq("strategy_id", strategyId)
    .gt("until_at", new Date().toISOString())
    .maybeSingle();
  return (data as { until_at: string } | null)?.until_at ?? null;
}

/** Démarre (ou prolonge) un cooldown sur un couple crypto / stratégie. */
export async function startCooldown(pair: string, strategyId: string, minutes: number, reason: string): Promise<void> {
  const untilAt = new Date(Date.now() + Math.max(1, minutes) * 60_000).toISOString();
  await supabaseAdmin
    .from("engine_cooldowns")
    .upsert({ pair, strategy_id: strategyId, until_at: untilAt, reason } as never, { onConflict: "pair,strategy_id" });
}

export async function clearCooldowns(): Promise<number> {
  const { data } = await supabaseAdmin
    .from("engine_cooldowns")
    .delete()
    .gt("until_at", "1970-01-01T00:00:00.000Z")
    .select("id");
  return (data ?? []).length;
}

function requestedStateOf(row: ControlRow): "running" | "paused" | "stopped" {
  const raw = String(row["run_state"] ?? "stopped");
  return raw === "running" || raw === "paused" ? raw : "stopped";
}

/** Lecture complète de l'état de supervision + garde-fous. */
export async function readSupervision(): Promise<SupervisionDto> {
  const row = await readRow();
  const requested = requestedStateOf(row);
  const heartbeatAt = (row["heartbeat_at"] as string | null) ?? null;
  const autoStopHours = num(row, "auto_stop_hours", 4);
  const dailyLossLimitUsd = num(row, "daily_loss_limit_usd", 25);
  const pnl = await dailyRealizedPnlUsd();

  let runState: EngineRunState = requested;
  if (requested === "running" && heartbeatAt) {
    const age = Date.now() - Date.parse(heartbeatAt);
    if (age > 3 * 60_000) runState = "stale";
  }

  return {
    runState,
    requestedState: requested,
    heartbeatAt,
    pausedAt: (row["paused_at"] as string | null) ?? null,
    autoStopHours,
    autoStopAt: heartbeatAt ? new Date(Date.parse(heartbeatAt) + autoStopHours * 3_600_000).toISOString() : null,
    dailyLossLimitUsd,
    dailyRealizedPnlUsd: pnl,
    dailyLossBreached: pnl <= -Math.abs(dailyLossLimitUsd),
    defaultCooldownMinutes: num(row, "default_cooldown_minutes", 20),
    guardReason: (row["guard_reason"] as string | null) ?? null,
    cooldowns: await activeCooldowns(),
  };
}

/** Arrêt piloté par un garde-fou : coupe détection et ordres, sans liquider. */
export async function guardStop(reason: string): Promise<void> {
  await patchRow({
    run_state: "stopped",
    guard_reason: reason,
    state_reason: reason,
    detection_enabled: false,
    orders_enabled: false,
  });
  await runtimeLog({ level: "error", category: "production", eventCode: "engine_guard_stop", message: reason });
}

/**
 * Battement de cœur applicatif : prouve que l'utilisateur supervise encore
 * l'application. Déclenche l'arrêt automatique après `auto_stop_hours` sans
 * relance, et applique le garde-fou de perte journalière.
 */
export async function heartbeat(): Promise<SupervisionDto> {
  const row = await readRow();
  const requested = requestedStateOf(row);
  const autoStopHours = num(row, "auto_stop_hours", 4);
  const heartbeatAt = (row["heartbeat_at"] as string | null) ?? null;

  if (requested === "running" && heartbeatAt && Date.now() - Date.parse(heartbeatAt) > autoStopHours * 3_600_000) {
    await guardStop(`Arrêt automatique : aucune supervision depuis plus de ${autoStopHours} h.`);
    await patchRow({ heartbeat_at: new Date().toISOString() });
    return readSupervision();
  }

  if (requested === "running") {
    const limit = Math.abs(num(row, "daily_loss_limit_usd", 25));
    const pnl = await dailyRealizedPnlUsd();
    if (pnl <= -limit) {
      await guardStop(`Seuil de perte journalière atteint : ${pnl.toFixed(2)} USD (limite ${limit} USD).`);
      await patchRow({ heartbeat_at: new Date().toISOString() });
      return readSupervision();
    }
  }

  await patchRow({ heartbeat_at: new Date().toISOString() });
  return readSupervision();
}

/** Changement d'état explicite demandé par l'utilisateur. */
export async function setRunState(
  next: "running" | "paused" | "stopped",
  actorUserId?: string | null,
): Promise<SupervisionDto> {
  const now = new Date().toISOString();
  await patchRow({
    run_state: next,
    heartbeat_at: now,
    paused_at: next === "paused" ? now : null,
    guard_reason: next === "running" ? null : ((await readRow())["guard_reason"] ?? null),
    updated_by: actorUserId ?? null,
  });
  await runtimeLog({
    level: "warn",
    category: "production",
    eventCode: `engine_run_state.${next}`,
    message: `État de supervision : ${next}.`,
  });
  return readSupervision();
}

/** Mise à jour des garde-fous globaux. */
export async function updateGuardrails(patch: {
  autoStopHours?: number | undefined;
  dailyLossLimitUsd?: number | undefined;
  defaultCooldownMinutes?: number | undefined;
}): Promise<SupervisionDto> {
  await patchRow({
    ...(patch.autoStopHours === undefined ? {} : { auto_stop_hours: patch.autoStopHours }),
    ...(patch.dailyLossLimitUsd === undefined ? {} : { daily_loss_limit_usd: patch.dailyLossLimitUsd }),
    ...(patch.defaultCooldownMinutes === undefined ? {} : { default_cooldown_minutes: patch.defaultCooldownMinutes }),
  });
  return readSupervision();
}
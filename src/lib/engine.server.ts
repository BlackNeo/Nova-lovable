// Contrôle du moteur : détection de signaux, ouverture d'ordres, arrêt d'urgence.
// Règle : un arrêt "normal" laisse les positions ouvertes se terminer ;
// seul l'arrêt d'urgence liquide immédiatement toutes les positions.

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import { emitNotification } from "./notifications.server";
import { runtimeLog } from "./rbac.server";

export interface EngineControlState {
  detectionEnabled: boolean;
  ordersEnabled: boolean;
  emergencyStopped: boolean;
  stateReason: string | null;
  updatedAt: string | null;
  lastCapacity: number | null;
  lastCycleAt: string | null;
  frozenSince: string | null;
}

const FALLBACK: EngineControlState = {
  detectionEnabled: true,
  ordersEnabled: true,
  emergencyStopped: false,
  stateReason: null,
  updatedAt: null,
  lastCapacity: null,
  lastCycleAt: null,
  frozenSince: null,
};

/** Durée maximale d'un freeze avant libération automatique (ms). */
const FREEZE_MAX_MS = 15 * 60 * 1000;

/** Indicateur d'état global du moteur exposé à l'UI. */
export type EnginePhase = "live" | "freeze" | "stop";

/** Raisons machine interdisant le démarrage du moteur. */
export type EngineStartBlockCode =
  | "provider_disconnected"
  | "rules_missing"
  | "balance_not_synced"
  | "warmup_in_progress"
  | "balance_drift"
  | "trading_blocked";

export interface EngineStartCheck {
  startable: boolean;
  code: EngineStartBlockCode | null;
  reason: string | null;
}

/**
 * Pré-requis stricts avant tout démarrage : provider connecté, règles
 * d'échange chargées, balance Spot synchronisée, warmup terminé et aucune
 * divergence entre le solde API et le solde interne.
 */
export async function checkEngineStartable(): Promise<EngineStartCheck> {
  const { readCanonicalState } = await import("./providers/sync.server");
  const state = await readCanonicalState();
  const block = (code: EngineStartBlockCode, reason: string): EngineStartCheck => ({ startable: false, code, reason });

  if (state.connectionState !== "connected") {
    return block("provider_disconnected", "Provider actif non connecté : synchronisation requise avant démarrage.");
  }
  if (state.rules.length === 0) {
    return block("rules_missing", "Règles d'échange (tickSize, lotSize, minNotional) non chargées.");
  }
  if (state.balances.length === 0 || !state.lastSyncAt) {
    return block("balance_not_synced", "Balance Spot non synchronisée avec le provider actif.");
  }
  if (Date.now() - Date.parse(state.lastSyncAt) > 5 * 60_000) {
    return block("balance_not_synced", "Dernière synchronisation Spot trop ancienne (> 5 min).");
  }
  if (state.tradingBlocked) {
    return block("trading_blocked", state.blockReason ?? "Trading bloqué par le garde-fou provider.");
  }
  if (Math.abs(state.driftPct) > 1) {
    return block(
      "balance_drift",
      `Divergence de ${state.driftPct.toFixed(2)} % entre le solde API et le solde interne : resynchronisation requise.`,
    );
  }

  // Warmup : les indicateurs doivent exister pour au moins une paire suivie.
  const { count } = await supabaseAdmin
    .from("market_indicators_cache")
    .select("id", { count: "exact", head: true });
  if (!count) return block("warmup_in_progress", "Warmup marché en cours : indicateurs 1m/5m/15m indisponibles.");

  return { startable: true, code: null, reason: null };
}

export interface EngineStatus extends EngineControlState {
  phase: EnginePhase;
  openCount: number;
  capacity: number;
  label: string;
  detail: string;
}

export async function getEngineControl(): Promise<EngineControlState> {
  const { data } = await supabaseAdmin.from("engine_control").select("*").eq("singleton", true).maybeSingle();
  if (!data) return FALLBACK;
  return {
    detectionEnabled: Boolean(data.detection_enabled),
    ordersEnabled: Boolean(data.orders_enabled),
    emergencyStopped: Boolean(data.emergency_stopped),
    stateReason: data.state_reason ?? null,
    updatedAt: data.updated_at ?? null,
    lastCapacity: (data as Record<string, unknown>)["last_capacity"] as number | null ?? null,
    lastCycleAt: (data as Record<string, unknown>)["last_cycle_at"] as string | null ?? null,
    frozenSince: (data as Record<string, unknown>)["frozen_since"] as string | null ?? null,
  };
}

/** Mémorise la capacité d'ordres simultanés calculée au dernier cycle moteur. */
export async function recordEngineCycle(capacity: number): Promise<void> {
  await supabaseAdmin
    .from("engine_control")
    .update({ last_capacity: capacity, last_cycle_at: new Date().toISOString() } as never)
    .eq("singleton", true);
}

/**
 * Lève le FREEZE : réinitialise la capacité mémorisée.
 *
 * Règle stricte : un moteur arrêté (manuellement, par arrêt d'urgence ou par
 * garde-fou / timeout de supervision) NE redémarre jamais tout seul. La levée
 * du freeze se contente alors de nettoyer l'état ; la relance reste manuelle.
 */
export async function releaseEngineFreeze(reason: string, actorUserId?: string | null): Promise<EngineControlState> {
  const current = await getEngineControl();
  const manuallyStopped = current.emergencyStopped || !current.detectionEnabled || !current.ordersEnabled;

  await supabaseAdmin
    .from("engine_control")
    .update({ last_capacity: null, last_cycle_at: null, frozen_since: null } as never)
    .eq("singleton", true);

  if (manuallyStopped) {
    const state = await writeEngineControl({
      frozenSince: null,
      stateReason: `${reason} · le moteur reste arrêté : relance manuelle requise.`,
      ...(actorUserId === undefined ? {} : { actorUserId }),
    });
    await runtimeLog({
      level: "warn",
      category: "production",
      eventCode: "engine_freeze_released_stopped",
      message: `${reason} — moteur arrêté, aucune relance automatique.`,
    });
    return state;
  }

  const state = await writeEngineControl({
    detectionEnabled: true,
    ordersEnabled: true,
    emergencyStopped: false,
    stateReason: reason,
    frozenSince: null,
    ...(actorUserId === undefined ? {} : { actorUserId }),
  });
  await runtimeLog({
    level: "warn",
    category: "production",
    eventCode: "engine_freeze_released",
    message: reason,
  });
  return state;
}

/**
 * Calcule l'état affiché : STOP (arrêt normal ou d'urgence), FREEZE (capacité
 * d'ordres simultanés atteinte) ou LIVE (détection et ordres actifs).
 */
export async function getEngineStatus(): Promise<EngineStatus> {
  let control = await getEngineControl();
  const { count } = await supabaseAdmin
    .from("positions")
    .select("id", { count: "exact", head: true })
    .eq("status", "open");
  const openCount = count ?? 0;

  const { TRACKED_PAIRS } = await import("./domain/strategies");
  const capacity = control.lastCapacity ?? TRACKED_PAIRS.length;

  const stopped = control.emergencyStopped || !control.detectionEnabled || !control.ordersEnabled;
  const frozen = !stopped && capacity > 0 && openCount >= capacity;

  // Gestion du timestamp de freeze et libération automatique après 15 minutes.
  if (frozen) {
    if (!control.frozenSince) {
      control = await writeEngineControl({
        frozenSince: new Date().toISOString(),
        stateReason: control.stateReason ?? `Capacité atteinte : ${openCount}/${capacity} ordres simultanés en cours.`,
      });
    } else if (Date.now() - Date.parse(control.frozenSince) > FREEZE_MAX_MS) {
      control = await releaseEngineFreeze(
        `Freeze libéré automatiquement après ${FREEZE_MAX_MS / 60_000} min`,
        null,
      );
    }
  } else if (control.frozenSince) {
    control = await writeEngineControl({ frozenSince: null });
  }

  const phase: EnginePhase = stopped ? "stop" : frozen ? "freeze" : "live";

  return {
    ...control,
    phase,
    openCount,
    capacity,
    label: phase === "stop" ? (control.emergencyStopped ? "ARRÊT D'URGENCE" : "STOP") : phase === "freeze" ? "FREEZE" : "LIVE",
    detail:
      phase === "stop"
        ? control.stateReason ?? "Moteur arrêté : aucun nouvel ordre n'est tenté."
        : phase === "freeze"
          ? `Capacité atteinte : ${openCount}/${capacity} ordres simultanés en cours.`
          : `Détection active · ${openCount}/${capacity} ordres simultanés.`,
  };
}

export async function writeEngineControl(patch: {
  detectionEnabled?: boolean;
  ordersEnabled?: boolean;
  emergencyStopped?: boolean;
  stateReason?: string;
  actorUserId?: string | null;
  frozenSince?: string | null;
}): Promise<EngineControlState> {
  await supabaseAdmin
    .from("engine_control")
    .update({
      ...(patch.detectionEnabled === undefined ? {} : { detection_enabled: patch.detectionEnabled }),
      ...(patch.ordersEnabled === undefined ? {} : { orders_enabled: patch.ordersEnabled }),
      ...(patch.emergencyStopped === undefined ? {} : { emergency_stopped: patch.emergencyStopped }),
      ...(patch.stateReason === undefined ? {} : { state_reason: patch.stateReason }),
      ...(patch.frozenSince === undefined ? {} : { frozen_since: patch.frozenSince }),
      updated_by: patch.actorUserId ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("singleton", true);
  return getEngineControl();
}

/** Arrêt d'urgence : coupe la détection ET clôture immédiatement toutes les positions. */
export async function emergencyStopEngine(params: { actorUserId?: string | null; reason?: string }): Promise<{
  closed: number;
  realizedPnlUsd: number;
  state: EngineControlState;
}> {
  const reason = params.reason?.trim() || "Arrêt d'urgence déclenché";
  const state = await writeEngineControl({
    detectionEnabled: false,
    ordersEnabled: false,
    emergencyStopped: true,
    stateReason: reason,
    ...(params.actorUserId === undefined ? {} : { actorUserId: params.actorUserId }),
  });

  const { listPositions, forceClosePosition } = await import("./positions.server");
  const open = await listPositions("open", 200);
  let realized = 0;
  for (const position of open) {
    const closed = await forceClosePosition(position.id, `arrêt d'urgence : ${reason}`);
    realized += closed?.realizedPnlUsd ?? 0;
  }

  await runtimeLog({
    level: "error",
    category: "production",
    eventCode: "engine_emergency_stop",
    message: `${reason} · ${open.length} position(s) clôturée(s) immédiatement.`,
    payload: { closed: open.length, realizedPnlUsd: Number(realized.toFixed(2)) },
  });
  await emitNotification({
    category: "position_closed",
    priority: "CRITICAL",
    title: "Arrêt d'urgence",
    message: `${open.length} position(s) clôturée(s) · PnL net ${realized.toFixed(2)} USD`,
  });

  return { closed: open.length, realizedPnlUsd: Number(realized.toFixed(2)), state };
}

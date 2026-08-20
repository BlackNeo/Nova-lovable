// Store dédié à la simulation de production : cycle de vie complet des ordres
// simulés, indépendant de l'historique brut des signaux.

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import type { PositionDto } from "./positions.server";

export interface SimOrderDto extends PositionDto {
  currentPnlUsd: number;
  currentPnlPercent: number;
  expectedNetPnlUsd: number;
  exposureUsd: number;
  tpExtended: boolean;
  progressToTakeProfit: number;
  progressToStopLoss: number;
  source: string;
  freshnessAt: string;
}

export interface SimulationLock {
  reason: string;
  scope: string;
  startedAt: string;
  skipped: number;
  autoReleaseConditions: string[];
}

export interface SimulationStoreDto {
  generatedAt: string;
  environmentCode: string;
  openSimOrders: SimOrderDto[];
  closedSimOrders: SimOrderDto[];
  simulationEvents: { id: string; positionId: string; eventType: string; message: string; createdAt: string }[];
  executionLocks: SimulationLock[];
  aggregatedRejections: { reason: string; count: number; lastAt: string; technical: boolean }[];
  metrics: {
    openCount: number;
    closedCount: number;
    unrealizedPnlUsd: number;
    realizedPnlUsd: number;
    winRatePercent: number;
    exposureUsd: number;
    capacity: number;
    frozen: boolean;
    skippedTechnical: number;
  };
}

function ratio(from: number, to: number, current: number): number {
  const span = to - from;
  if (!Number.isFinite(span) || span === 0) return 0;
  return Math.max(0, Math.min(100, Number((((current - from) / span) * 100).toFixed(1))));
}

export function toSimOrder(position: PositionDto): SimOrderDto {
  const units = position.entryPrice > 0 ? position.notionalUsd / position.entryPrice : 0;
  const direction = position.direction === "long" ? 1 : -1;
  const gross = (position.currentPrice - position.entryPrice) * units * direction;
  const net = gross - position.estimatedFeesUsd - position.estimatedSlippageUsd;
  const expectedGross = (position.takeProfit - position.entryPrice) * units * direction;
  return {
    ...position,
    currentPnlUsd: Number(net.toFixed(2)),
    currentPnlPercent: position.notionalUsd > 0 ? Number(((net / position.notionalUsd) * 100).toFixed(2)) : 0,
    expectedNetPnlUsd: Number(
      (expectedGross - position.estimatedFeesUsd - position.estimatedSlippageUsd).toFixed(2),
    ),
    exposureUsd: position.notionalUsd,
    tpExtended: position.takeProfit !== position.initialTakeProfit,
    progressToTakeProfit: ratio(position.entryPrice, position.takeProfit, position.currentPrice),
    progressToStopLoss: ratio(position.entryPrice, position.stopLoss, position.currentPrice),
    source: position.simulated ? "production_simulation" : "production",
    freshnessAt: position.updatedAt,
  };
}

/** Construit l'état complet de la simulation depuis les données canoniques. */
export async function buildSimulationStore(closedLimit = 60): Promise<SimulationStoreDto> {
  const { listPositions, listPositionEvents, evaluateTradeFreeze } = await import("./positions.server");
  const [open, closed, env, logs] = await Promise.all([
    listPositions("open", 100),
    listPositions("closed", closedLimit),
    supabaseAdmin.from("environment_config").select("environment_code").limit(1).maybeSingle(),
    supabaseAdmin
      .from("runtime_logs")
      .select("event_code, message, payload_json, created_at")
      .in("event_code", [
        "signal_rejected_from_live_data",
        "market_data_not_ready",
        "engine_frozen_max_open_positions",
      ])
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  const rows = logs.data ?? [];
  const aggregated = new Map<string, { reason: string; count: number; lastAt: string; technical: boolean }>();
  const locks: SimulationLock[] = [];

  for (const row of rows) {
    const payload = (row.payload_json ?? {}) as Record<string, unknown>;
    const reason = typeof payload["reason"] === "string" ? (payload["reason"] as string) : row.message;
    const count = typeof payload["count"] === "number" ? (payload["count"] as number) : 1;
    if (row.event_code === "engine_frozen_max_open_positions") {
      if (locks.length === 0) {
        locks.push({
          reason: row.message,
          scope: "global",
          startedAt: row.created_at,
          skipped: count,
          autoReleaseConditions: [
            "une position simulée se ferme",
            "le capital libre augmente",
            "le minimum provider redevient atteignable",
          ],
        });
      }
      continue;
    }
    const technical = row.event_code === "market_data_not_ready";
    const key = `${technical}::${reason}`;
    const current = aggregated.get(key);
    aggregated.set(key, {
      reason,
      technical,
      count: (current?.count ?? 0) + count,
      lastAt: current?.lastAt ?? row.created_at,
    });
  }

  const openOrders = open.map(toSimOrder);
  const closedOrders = closed.map(toSimOrder);
  const events = await listPositionEvents([...open, ...closed].map((p) => p.id));
  const freeze = await evaluateTradeFreeze({});
  const wins = closedOrders.filter((o) => (o.realizedPnlUsd ?? 0) > 0).length;

  return {
    generatedAt: new Date().toISOString(),
    environmentCode: env.data?.environment_code ?? "simulation",
    openSimOrders: openOrders,
    closedSimOrders: closedOrders,
    simulationEvents: events,
    executionLocks: locks,
    aggregatedRejections: [...aggregated.values()].sort((a, b) => b.count - a.count).slice(0, 10),
    metrics: {
      openCount: openOrders.length,
      closedCount: closedOrders.length,
      unrealizedPnlUsd: Number(openOrders.reduce((acc, o) => acc + o.currentPnlUsd, 0).toFixed(2)),
      realizedPnlUsd: Number(closedOrders.reduce((acc, o) => acc + (o.realizedPnlUsd ?? 0), 0).toFixed(2)),
      winRatePercent: closedOrders.length ? Number(((wins / closedOrders.length) * 100).toFixed(0)) : 0,
      exposureUsd: Number(openOrders.reduce((acc, o) => acc + o.exposureUsd, 0).toFixed(2)),
      capacity: freeze.capacity,
      frozen: freeze.frozen,
      skippedTechnical: [...aggregated.values()].filter((a) => a.technical).reduce((acc, a) => acc + a.count, 0),
    },
  };
}
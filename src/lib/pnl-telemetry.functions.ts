import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { CalibrationRow, PnlComparison, TelemetryTrade } from "./domain/pnl-telemetry";

const READ_PERMISSIONS = ["strategies.read", "config.read", "production.read", "simulation.read"];

const TELEMETRY_COLUMNS =
  "id, pair, strategy_id, regime_at_entry, expected_net_pnl_usd, realized_pnl_usd, realized_gross_pnl_usd, realized_fees_usd, realized_slippage_usd, delta_expected_vs_realized_usd, cost_basis, provider_code, notional_usd, estimated_fees_usd, estimated_slippage_usd, close_reason, closed_at, simulated";

type Row = Record<string, unknown>;

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
const nullableNum = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

function toTrade(row: Row): TelemetryTrade {
  return {
    positionId: String(row["id"]),
    pair: String(row["pair"]),
    strategy: String(row["strategy_id"]),
    regime: String(row["regime_at_entry"] ?? "NEUTRAL"),
    expectedNetPnlUsd: nullableNum(row["expected_net_pnl_usd"]),
    realizedPnlUsd: nullableNum(row["realized_pnl_usd"]),
    realizedGrossPnlUsd: nullableNum(row["realized_gross_pnl_usd"]),
    realizedFeesUsd: nullableNum(row["realized_fees_usd"]),
    realizedSlippageUsd: nullableNum(row["realized_slippage_usd"]),
    deltaExpectedVsRealizedUsd: nullableNum(row["delta_expected_vs_realized_usd"]),
    costBasis: (row["cost_basis"] as string | null) ?? null,
    providerCode: (row["provider_code"] as string | null) ?? null,
    notionalUsd: num(row["notional_usd"]),
    estimatedFeesUsd: num(row["estimated_fees_usd"]),
    estimatedSlippageUsd: num(row["estimated_slippage_usd"]),
    closeReason: (row["close_reason"] as string | null) ?? null,
    closedAt: (row["closed_at"] as string | null) ?? null,
    simulated: Boolean(row["simulated"]),
  };
}

export interface PnlTelemetryDto {
  generatedAt: string;
  windowDays: number;
  comparison: PnlComparison;
  trades: TelemetryTrade[];
}

/**
 * Lecture seule : compare le PnL net attendu au prétrade et le PnL réalisé
 * à la clôture. N'écrit rien et n'influence jamais le moteur.
 */
export const getPnlTelemetry = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({ windowDays: z.number().min(1).max(180).optional(), limit: z.number().min(1).max(1000).optional() })
      .parse(input ?? {}),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<PnlTelemetryDto> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { buildPnlComparison } = await import("./domain/pnl-telemetry");

    const windowDays = data.windowDays ?? 30;
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();

    const { data: rows } = await supabaseAdmin
      .from("positions")
      .select(TELEMETRY_COLUMNS)
      .eq("status", "closed")
      .gte("closed_at", since)
      .order("closed_at", { ascending: false })
      .limit(data.limit ?? 500);

    const trades: TelemetryTrade[] = (rows ?? []).map((row) => toTrade(row as Row));

    return {
      generatedAt: new Date().toISOString(),
      windowDays,
      comparison: buildPnlComparison(trades),
      trades,
    };
  });

export interface PnlCalibrationDto {
  generatedAt: string;
  windowDays: number;
  rows: CalibrationRow[];
  /** Trades clôturés ignorés faute de gain attendu ou réalisé connu. */
  skipped: number;
}

/**
 * Statistiques de calibration par paire × stratégie (moyenne du delta, nombre
 * d'ordres, frais et slippage moyens). Lecture seule, réutilisable partout.
 */
export const getPnlCalibration = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        windowDays: z.number().min(1).max(365).optional(),
        pair: z.string().min(1).optional(),
        strategy: z.string().min(1).optional(),
        minOrders: z.number().min(1).max(1000).optional(),
        limit: z.number().min(1).max(5000).optional(),
      })
      .parse(input ?? {}),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<PnlCalibrationDto> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { aggregateCalibration, isComparable } = await import("./domain/pnl-telemetry");

    const windowDays = data.windowDays ?? 90;
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();

    let query = supabaseAdmin
      .from("positions")
      .select(TELEMETRY_COLUMNS)
      .eq("status", "closed")
      .gte("closed_at", since)
      .order("closed_at", { ascending: false })
      .limit(data.limit ?? 2000);
    if (data.pair) query = query.eq("pair", data.pair);
    if (data.strategy) query = query.eq("strategy_id", data.strategy);

    const { data: rows } = await query;
    const trades = (rows ?? []).map((row) => toTrade(row as Row));

    return {
      generatedAt: new Date().toISOString(),
      windowDays,
      rows: aggregateCalibration(trades, {
        pair: data.pair,
        strategy: data.strategy,
        minOrders: data.minOrders,
      }),
      skipped: trades.filter((trade) => !isComparable(trade)).length,
    };
  });
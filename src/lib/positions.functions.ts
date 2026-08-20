import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { PositionDto, PositionsSummary } from "./positions.server";

const READ_PERMISSIONS = ["strategies.read", "config.read", "production.read"];

export interface PositionsDto {
  generatedAt: string;
  open: PositionDto[];
  closed: PositionDto[];
  events: { id: string; positionId: string; eventType: string; message: string; createdAt: string }[];
  summary: PositionsSummary;
  simulationValidated: number;
  simulationRejected: number;
  topRejectionCauses: { reason: string; count: number }[];
  environmentCode: string;
  freeze: { openCount: number; capacity: number; frozen: boolean; reason: string | null };
}

export const getPositions = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ closedLimit: z.number().min(1).max(200).optional() }).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<PositionsDto> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { listPositions, listPositionEvents, positionsSummary, evaluateTradeFreeze } = await import("./positions.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [open, closed, summary, env, logs] = await Promise.all([
      listPositions("open", 100),
      listPositions("closed", data.closedLimit ?? 50),
      positionsSummary(),
      supabaseAdmin.from("environment_config").select("environment_code").limit(1).maybeSingle(),
      supabaseAdmin
        .from("runtime_logs")
        .select("event_code, message, created_at")
        .in("event_code", ["signal_created_from_live_data", "signal_rejected_from_live_data"])
        .order("created_at", { ascending: false })
        .limit(400),
    ]);

    const rows = logs.data ?? [];
    const rejections = rows.filter((r) => r.event_code === "signal_rejected_from_live_data");
    const causes = new Map<string, number>();
    for (const row of rejections) {
      const cause = row.message.split("rejeté :")[1]?.split("(")[0]?.trim() ?? "cause inconnue";
      causes.set(cause, (causes.get(cause) ?? 0) + 1);
    }

    const events = await listPositionEvents([...open, ...closed].map((p) => p.id));
    const freeze = await evaluateTradeFreeze({});

    return {
      generatedAt: new Date().toISOString(),
      open,
      closed,
      events,
      summary,
      simulationValidated: rows.filter((r) => r.event_code === "signal_created_from_live_data").length,
      simulationRejected: rejections.length,
      topRejectionCauses: [...causes.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
      environmentCode: env.data?.environment_code ?? "simulation",
      freeze,
    };
  });
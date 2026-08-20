import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const listRuntimeLogs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAnyPermission } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, ["logs.read", "logs.read_limited"]);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const limited = !actor.permissions.includes("logs.read");

    let query = supabaseAdmin
      .from("runtime_logs")
      .select("id, level, category, event_code, message, payload_json, created_at")
      .order("created_at", { ascending: false })
      .limit(limited ? 50 : 300);
    if (limited) query = query.in("level", ["info", "warn"]);

    const { data } = await query;
    return (data ?? []).map((row) => ({
      ...row,
      payload_json: limited ? null : row.payload_json,
    }));
  });

export const listAuditLogs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requirePermission } = await import("./rbac.server");
    await requirePermission(context.userId, "audit.read");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("audit_logs")
      .select("id, actor_username, action, target_type, target_id, created_at, after_json")
      .order("created_at", { ascending: false })
      .limit(300);
    return data ?? [];
  });

export const listSimulationRuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requirePermission } = await import("./rbac.server");
    await requirePermission(context.userId, "simulation.read");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("simulation_runs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    return data ?? [];
  });

export const recordSimulationRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        pairCode: z.string().trim().min(3).max(20),
        strategyCode: z.string().trim().min(2).max(60),
        environmentCode: z.string().trim().min(2).max(40),
        input: z.record(z.string(), z.unknown()),
        result: z.record(z.string(), z.unknown()),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { requirePermission, runtimeLog } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "simulation.write");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("simulation_runs").insert({
      pair_code: data.pairCode,
      strategy_code: data.strategyCode,
      environment_code: data.environmentCode,
      input_json: data.input as never,
      result_json: data.result as never,
      triggered_by: actor.userId,
    });
    await runtimeLog({
      category: "simulation",
      eventCode: "simulation.recorded",
      message: `Simulation ${data.strategyCode} sur ${data.pairCode}.`,
    });
    return { ok: true } as const;
  });
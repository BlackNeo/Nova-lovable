import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const getEnvironments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, ["environment.read", "config.read"]);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: envs } = await supabaseAdmin.from("environment_config").select("*").order("label");
    const { data: provider } = await supabaseAdmin
      .from("provider_config_metadata")
      .select("active_environment, connection_mode, connection_status")
      .eq("provider_name", "bitpanda_fusion")
      .maybeSingle();
    return {
      environments: envs ?? [],
      activeEnvironment: provider?.active_environment ?? "simulation",
      connectionMode: provider?.connection_mode ?? "read_only",
      connectionStatus: provider?.connection_status ?? "not_configured",
    };
  });

export const setActiveEnvironment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ environmentCode: z.string().trim().min(2).max(40) }).parse(input))
  .handler(async ({ data, context }) => {
    const { requirePermission, audit, runtimeLog } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "environment.write");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: env } = await supabaseAdmin
      .from("environment_config")
      .select("environment_code, trading_enabled")
      .eq("environment_code", data.environmentCode)
      .maybeSingle();
    if (!env) throw new Error("Environnement inconnu.");
    if (env.trading_enabled && !actor.roles.includes("super-admin")) {
      throw new Error("Seul un super-administrateur peut activer la production réelle.");
    }

    await supabaseAdmin
      .from("provider_config_metadata")
      .update({ active_environment: env.environment_code, updated_at: new Date().toISOString() })
      .eq("provider_name", "bitpanda_fusion");

    await audit({ actor, action: "environment.switched", targetType: "environment", targetId: env.environment_code });
    await runtimeLog({
      level: "warn",
      category: "environment",
      eventCode: "environment.switched",
      message: `Environnement actif : ${env.environment_code}.`,
    });
    return { ok: true } as const;
  });

export const getStrategies = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, ["strategies.read", "config.read"]);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("strategies_config").select("*").order("label");
    return data ?? [];
  });

export const updateStrategy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        strategyCode: z.string().trim().min(2).max(60),
        enabled: z.boolean().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { requireAnyPermission, audit } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, [
      "strategies.write",
      "strategies.write_non_sensitive",
    ]);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: current } = await supabaseAdmin
      .from("strategies_config")
      .select("*")
      .eq("strategy_code", data.strategyCode)
      .maybeSingle();
    if (!current) throw new Error("Stratégie inconnue.");

    if (current.sensitivity_level === "sensitive" && !actor.permissions.includes("strategies.write")) {
      throw new Error("Modification d'une stratégie sensible refusée.");
    }

    await supabaseAdmin
      .from("strategies_config")
      .update({
        ...(data.enabled === undefined ? {} : { enabled: data.enabled }),
        ...(data.params === undefined ? {} : { params_json: data.params as never }),
        updated_by: actor.userId,
        updated_at: new Date().toISOString(),
      })
      .eq("strategy_code", data.strategyCode);

    await audit({
      actor,
      action: "strategies.updated",
      targetType: "strategy",
      targetId: data.strategyCode,
      before: { enabled: current.enabled, params: current.params_json },
      after: { enabled: data.enabled ?? current.enabled, params: data.params ?? current.params_json },
    });
    return { ok: true } as const;
  });
export const getPairStrategyConfigs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, ["strategies.read", "config.read"]);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("pair_strategy_config")
      .select("pair_code, strategy_id, enabled, priority_rank, params_json, status, updated_at")
      .order("pair_code")
      .order("priority_rank");
    return (data ?? []).map((row) => ({
      pairCode: row.pair_code,
      strategyId: row.strategy_id,
      enabled: row.enabled,
      priorityRank: row.priority_rank,
      params: (row.params_json ?? {}) as Record<string, string | number | boolean>,
      status: row.status,
      updatedAt: row.updated_at,
    }));
  });

export const updatePairStrategy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        pairCode: z.string().trim().min(3).max(20),
        strategyId: z.string().trim().min(2).max(60),
        enabled: z.boolean().optional(),
        priorityRank: z.number().int().min(1).max(99).optional(),
        params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { requireAnyPermission, audit, runtimeLog } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, [
      "strategies.write",
      "strategies.write_non_sensitive",
    ]);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: current } = await supabaseAdmin
      .from("pair_strategy_config")
      .select("*")
      .eq("pair_code", data.pairCode)
      .eq("strategy_id", data.strategyId)
      .maybeSingle();
    if (!current) throw new Error("Configuration paire/stratégie inconnue.");

    // Les paramètres sensibles restent réservés au droit strategies.write.
    if (data.params && !actor.permissions.includes("strategies.write")) {
      const { strategyOf } = await import("./domain/strategies");
      const sensitive = (strategyOf(data.strategyId)?.paramsSchema ?? [])
        .filter((f) => f.sensitive)
        .map((f) => f.key);
      const before = (current.params_json ?? {}) as Record<string, unknown>;
      for (const key of sensitive) {
        if (key in data.params && data.params[key] !== before[key]) {
          throw new Error("Modification d'un paramètre sensible refusée.");
        }
      }
    }

    const enabled = data.enabled ?? current.enabled;
    await supabaseAdmin
      .from("pair_strategy_config")
      .update({
        enabled,
        status: enabled ? "active" : "inactive",
        ...(data.priorityRank === undefined ? {} : { priority_rank: data.priorityRank }),
        ...(data.params === undefined ? {} : { params_json: data.params as never }),
        updated_by: actor.userId,
      })
      .eq("pair_code", data.pairCode)
      .eq("strategy_id", data.strategyId);

    await audit({
      actor,
      action: "pair_strategy.updated",
      targetType: "pair_strategy",
      targetId: `${data.pairCode}::${data.strategyId}`,
      before: { enabled: current.enabled, priorityRank: current.priority_rank, params: current.params_json },
      after: { enabled, priorityRank: data.priorityRank ?? current.priority_rank, params: data.params ?? current.params_json },
    });
    await runtimeLog({
      category: "strategies",
      eventCode: "pair_strategy.updated",
      message: `${data.pairCode} / ${data.strategyId} : ${enabled ? "activée" : "désactivée"}.`,
    });
    return { ok: true } as const;
  });

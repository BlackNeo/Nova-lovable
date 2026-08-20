import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { SupervisionDto } from "./supervision.server";

const READ_PERMISSIONS = ["production.read", "config.read", "strategies.read"];
const WRITE_PERMISSIONS = ["production.write", "config.write", "environment.write"];

/** Battement de cœur applicatif : appelé en boucle par le moteur d'arrière-plan. */
export const engineHeartbeat = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({}).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SupervisionDto> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { heartbeat } = await import("./supervision.server");
    return heartbeat();
  });

export const getSupervision = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({}).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SupervisionDto> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { readSupervision } = await import("./supervision.server");
    return readSupervision();
  });

/** Démarrer / mettre en pause / arrêter le CRON applicatif. */
export const setEngineRunState = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ state: z.enum(["running", "paused", "stopped"]) }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<SupervisionDto> => {
    const { requireAnyPermission, audit } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { setRunState } = await import("./supervision.server");
    const state = await setRunState(data.state, context.userId);
    await audit({ actor, action: `engine.run_state.${data.state}`, targetType: "engine", targetId: "singleton" });
    return state;
  });

export const saveGuardrails = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        autoStopHours: z.number().min(0.5).max(24).optional(),
        dailyLossLimitUsd: z.number().min(1).max(10000).optional(),
        defaultCooldownMinutes: z.number().min(0).max(240).optional(),
      })
      .parse(input ?? {}),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<SupervisionDto> => {
    const { requireAnyPermission, audit } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { updateGuardrails } = await import("./supervision.server");
    const state = await updateGuardrails(data);
    await audit({ actor, action: "engine.guardrails_updated", targetType: "engine", targetId: "singleton" });
    return state;
  });

/** Purge des cooldowns actifs (déblocage manuel). */
export const resetCooldowns = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({}).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ cleared: number }> => {
    const { requireAnyPermission, audit } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { clearCooldowns } = await import("./supervision.server");
    const cleared = await clearCooldowns();
    await audit({ actor, action: "engine.cooldowns_cleared", targetType: "engine", targetId: "singleton" });
    return { cleared };
  });

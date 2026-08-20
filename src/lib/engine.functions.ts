import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { EngineControlState, EngineStatus } from "./engine.server";

const READ_PERMISSIONS = ["production.read", "config.read", "strategies.read"];
const WRITE_PERMISSIONS = ["production.write", "config.write", "environment.write"];

export const getEngineState = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({}).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<EngineStatus> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { getEngineStatus } = await import("./engine.server");
    return getEngineStatus();
  });

/** Arrêt / reprise standard : les positions ouvertes continuent leur cycle jusqu'à TP/SL. */
export const setEngineMode = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z.object({ detectionEnabled: z.boolean().optional(), ordersEnabled: z.boolean().optional() }).parse(input ?? {}),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<EngineControlState> => {
    const { requireAnyPermission, audit, runtimeLog } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { writeEngineControl } = await import("./engine.server");

    const running = data.detectionEnabled !== false && data.ordersEnabled !== false;

    // Démarrage bloqué tant que le provider n'est pas prêt (warmup, règles,
    // balance Spot, divergence de solde).
    if (running) {
      const { checkEngineStartable } = await import("./engine.server");
      const check = await checkEngineStartable();
      if (!check.startable) {
        await runtimeLog({
          level: "error",
          category: "production",
          eventCode: `engine_start_blocked.${check.code}`,
          message: check.reason ?? "Démarrage du moteur bloqué.",
        });
        throw new Error(`${check.code} — ${check.reason}`);
      }
    }

    const state = await writeEngineControl({
      ...(data.detectionEnabled === undefined ? {} : { detectionEnabled: data.detectionEnabled }),
      ...(data.ordersEnabled === undefined ? {} : { ordersEnabled: data.ordersEnabled }),
      ...(running ? { emergencyStopped: false } : {}),
      stateReason: running
        ? "Moteur actif"
        : "Moteur arrêté : aucun nouvel ordre. Les positions ouvertes se terminent normalement.",
      actorUserId: context.userId,
    });

    await audit({ actor, action: running ? "engine.started" : "engine.stopped", targetType: "engine", targetId: "singleton" });

    // La supervision (CRON applicatif) suit l'action manuelle : un arrêt reste
    // arrêté tant que l'utilisateur ne relance pas explicitement le moteur.
    const { setRunState } = await import("./supervision.server");
    await setRunState(running ? "running" : "stopped", context.userId);

    await runtimeLog({
      level: "warn",
      category: "production",
      eventCode: running ? "engine_started" : "engine_stopped",
      message: state.stateReason ?? "État moteur mis à jour.",
    });
    return state;
  });

/** Libère le freeze : réinitialise la capacité mémorisée et réactive détection + ordres. */
export const releaseEngineFreeze = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ reason: z.string().trim().max(200).optional() }).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<EngineControlState> => {
    const { requireAnyPermission, audit } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { releaseEngineFreeze: release } = await import("./engine.server");
    const state = await release(data.reason ?? "Libération manuelle du freeze", context.userId);
    await audit({ actor, action: "engine.freeze_released", targetType: "engine", targetId: "singleton" });
    return state;
  });

/** Arrêt d'urgence : stoppe le moteur et clôture immédiatement toutes les positions ouvertes. */
export const emergencyStop = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ reason: z.string().trim().max(200).optional() }).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { requireAnyPermission, audit } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { emergencyStopEngine } = await import("./engine.server");
    const result = await emergencyStopEngine({
      actorUserId: context.userId,
      ...(data.reason === undefined ? {} : { reason: data.reason }),
    });
    await audit({ actor, action: "engine.emergency_stop", targetType: "engine", targetId: "singleton" });
    return { closed: result.closed, realizedPnlUsd: result.realizedPnlUsd, state: result.state };
  });

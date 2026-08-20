import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { ORDER_EVENT_STATUSES } from "./domain/order-events";
import type { OrderEventFeed } from "./order-events.server";

const READ_PERMISSIONS = ["simulation.read", "strategies.read", "config.read", "production.read", "logs.read"];

const querySchema = z.object({
  statuses: z.array(z.enum(ORDER_EVENT_STATUSES)).optional(),
  pair: z.string().optional(),
  strategyId: z.string().optional(),
  reason: z.string().optional(),
  limit: z.number().min(1).max(1000).optional(),
  sinceHours: z.number().min(1).max(720).optional(),
});

/** Flux unique des événements d'ordres (cockpit, logs, historique). */
export const getOrderEvents = createServerFn({ method: "POST" })
  .inputValidator((input) => querySchema.parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<OrderEventFeed> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { buildOrderEventFeed } = await import("./order-events.server");
    return buildOrderEventFeed(data);
  });

const purgeSchema = z.object({
  ids: z.array(z.string()).max(2000).optional(),
  statuses: z.array(z.enum(ORDER_EVENT_STATUSES)).optional(),
  olderThanHours: z.number().min(1).max(8760).optional(),
});

/** Suppression des logs de signaux (ciblée, par statut ou globale). */
export const purgeOrderEvents = createServerFn({ method: "POST" })
  .inputValidator((input) => purgeSchema.parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { requireAnyPermission, audit } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, ["config.write", "production.write", "logs.read"]);
    const { purgeOrderEventRows } = await import("./order-events.server");
    const deleted = await purgeOrderEventRows(data);
    await audit({ actor, action: "order_events.purge", targetType: "order_events", after: { ...data, deleted } });
    return { deleted } as const;
  });
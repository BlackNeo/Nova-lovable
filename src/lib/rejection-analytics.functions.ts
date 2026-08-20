import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { RejectionAnalytics, RejectionEvent } from "./domain/rejection-analytics";

const READ_PERMISSIONS = ["simulation.read", "strategies.read", "config.read", "production.read", "logs.read"];

const schema = z.object({
  sinceHours: z.number().min(1).max(8760).optional(),
  pair: z.string().min(1).optional(),
  strategy: z.string().min(1).optional(),
  environment: z.string().min(1).optional(),
  provider: z.string().min(1).optional(),
  limit: z.number().min(1).max(5000).optional(),
});

export interface RejectionAnalyticsDto {
  generatedAt: string;
  sinceHours: number;
  analytics: RejectionAnalytics;
  facets: {
    pairs: string[];
    strategies: string[];
    environments: string[];
    providers: string[];
    reasons: string[];
  };
  /** Vrai quand aucun événement de la fenêtre ne porte de provider. */
  providerUnavailable: boolean;
}

/**
 * Statistiques de rejet par paire × stratégie × raison, lues sur `order_events`.
 * Lecture seule : aucun bloc Copilot n'est touché, aucun champ n'est écrit.
 */
export const getRejectionAnalytics = createServerFn({ method: "POST" })
  .inputValidator((input) => schema.parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<RejectionAnalyticsDto> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { listOrderEvents } = await import("./order-events.server");
    const { aggregateRejections, rejectionFacets, toRejectionEvent } = await import("./domain/rejection-analytics");

    const sinceHours = data.sinceHours ?? 168;
    const events = await listOrderEvents({
      sinceHours,
      limit: data.limit ?? 2000,
      ...(data.pair ? { pair: data.pair } : {}),
      ...(data.strategy ? { strategyId: data.strategy } : {}),
    });

    const rows: RejectionEvent[] = events.map(toRejectionEvent);
    const facets = rejectionFacets(rows);

    return {
      generatedAt: new Date().toISOString(),
      sinceHours,
      analytics: aggregateRejections(rows, {
        ...(data.pair ? { pair: data.pair } : {}),
        ...(data.strategy ? { strategy: data.strategy } : {}),
        ...(data.environment ? { environment: data.environment } : {}),
        ...(data.provider ? { provider: data.provider } : {}),
      }),
      facets,
      providerUnavailable: facets.providers.length === 0,
    };
  });

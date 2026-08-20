import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { DECISION_DATASET_SCHEMA_VERSION, type DecisionDatasetRow } from "./domain/decision-dataset";
import { ORDER_EVENT_STATUSES } from "./domain/order-events";

const READ_PERMISSIONS = ["simulation.read", "strategies.read", "config.read", "production.read", "logs.read"];

const schema = z.object({
  statuses: z.array(z.enum(ORDER_EVENT_STATUSES)).optional(),
  pair: z.string().optional(),
  strategyId: z.string().optional(),
  sinceHours: z.number().min(1).max(8760).optional(),
  limit: z.number().min(1).max(5000).optional(),
});

export interface DecisionDatasetExport {
  schemaVersion: number;
  generatedAt: string;
  count: number;
  /** Champ cible du futur modèle : toujours null tant qu'aucun label n'est posé. */
  labelField: "should_execute";
  rows: (DecisionDatasetRow & { eventId: string; eventStatus: string; rejectionReason: string | null })[];
}

/**
 * Export JSON structuré des décisions journalisées, prêt pour l'entraînement
 * futur d'un modèle `should_execute`. Lecture seule : aucune décision modifiée.
 */
export const exportDecisionDataset = createServerFn({ method: "POST" })
  .inputValidator((input) => schema.parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<DecisionDatasetExport> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { listOrderEvents } = await import("./order-events.server");
    const { parseDatasetRow } = await import("./domain/decision-dataset");
    const events = await listOrderEvents({
      ...(data.statuses ? { statuses: data.statuses } : {}),
      ...(data.pair ? { pair: data.pair } : {}),
      ...(data.strategyId ? { strategyId: data.strategyId } : {}),
      sinceHours: data.sinceHours ?? 168,
      limit: data.limit ?? 1000,
    });
    const rows = events.flatMap((event) => {
      const row = parseDatasetRow(event.payload as Record<string, unknown>);
      if (!row) return [];
      return [
        {
          ...row,
          eventId: event.id,
          eventStatus: event.status,
          rejectionReason: event.rejectionReason,
        },
      ];
    });
    return {
      schemaVersion: DECISION_DATASET_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      count: rows.length,
      labelField: "should_execute",
      rows,
    };
  });
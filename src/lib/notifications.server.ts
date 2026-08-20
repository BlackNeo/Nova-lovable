// Emission des notifications côté serveur : priorisation + agrégation des rejets.

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import {
  CATEGORY_LABELS,
  CATEGORY_PRIORITY,
  isCriticalRejection,
  type NotificationCategory,
  type NotificationPriority,
} from "./domain/notifications";

export interface EmitInput {
  category: NotificationCategory;
  title: string;
  message: string;
  pair?: string | null;
  strategyId?: string | null;
  priority?: NotificationPriority;
  payload?: Record<string, unknown>;
}

export async function emitNotification(input: EmitInput): Promise<void> {
  await supabaseAdmin.from("notifications").insert({
    category: input.category,
    priority: input.priority ?? CATEGORY_PRIORITY[input.category],
    title: input.title,
    message: input.message,
    pair: input.pair ?? null,
    strategy_id: input.strategyId ?? null,
    payload_json: (input.payload ?? {}) as never,
  });
}

/**
 * Rejet de signal : plus AUCUNE notification applicative n'est émise.
 * Les rejets restent tracés dans les logs runtime (page Logs) pour analyse.
 */
export async function notifyRejection(params: { pair: string; strategy: string; reason: string }): Promise<void> {
  await supabaseAdmin.from("runtime_logs").insert({
    level: isCriticalRejection(params.reason) ? "warn" : "info",
    category: "signals",
    event_code: "signal_rejected_silent",
    message: `${params.pair} · ${params.strategy} rejeté : ${params.reason}`,
    payload_json: { pair: params.pair, strategy: params.strategy, reason: params.reason } as never,
  });
}

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category as NotificationCategory] ?? category;
}
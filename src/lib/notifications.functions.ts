import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { NotificationDto, NotificationPriority } from "./domain/notifications";

const READ_PERMISSIONS = ["logs.read", "logs.read_limited", "monitoring.read", "config.read"];

export interface NotificationFeedDto {
  generatedAt: string;
  items: NotificationDto[];
  unreadCount: number;
}

type Row = {
  id: string;
  category: string;
  priority: string;
  title: string;
  message: string;
  pair: string | null;
  strategy_id: string | null;
  occurrence_count: number;
  last_occurrence_at: string;
  read_at: string | null;
  archived_at: string | null;
  created_at: string;
};

function toDto(row: Row): NotificationDto {
  return {
    id: row.id,
    category: row.category,
    priority: row.priority as NotificationPriority,
    title: row.title,
    message: row.message,
    pair: row.pair,
    strategyId: row.strategy_id,
    occurrenceCount: row.occurrence_count,
    lastOccurrenceAt: row.last_occurrence_at,
    readAt: row.read_at,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
  };
}

export const getNotifications = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ includeArchived: z.boolean().optional(), limit: z.number().min(1).max(200).optional() }).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<NotificationFeedDto> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Les rejets ne génèrent plus de notification applicative (voir page Logs).
    let query = supabaseAdmin
      .from("notifications")
      .select("*")
      .not("category", "in", "(rejection_critical,rejection_summary)")
      .order("created_at", { ascending: false })
      .limit(data.limit ?? 100);
    if (!data.includeArchived) query = query.is("archived_at", null);
    const { data: rows } = await query;
    const items = (rows ?? []).map((row) => toDto(row as Row));
    return {
      generatedAt: new Date().toISOString(),
      items,
      unreadCount: items.filter((i) => !i.readAt && i.priority !== "SILENT_AGGREGATED").length,
    };
  });

export const markNotifications = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z.object({ ids: z.array(z.string().uuid()).optional(), action: z.enum(["read", "read_all", "archive"]) }).parse(input),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const now = new Date().toISOString();

    if (data.action === "read_all") {
      await supabaseAdmin.from("notifications").update({ read_at: now }).is("read_at", null);
      return { ok: true };
    }
    const ids = data.ids ?? [];
    if (ids.length === 0) return { ok: true };
    await supabaseAdmin
      .from("notifications")
      .update(data.action === "archive" ? { archived_at: now, read_at: now } : { read_at: now })
      .in("id", ids);
    return { ok: true };
  });
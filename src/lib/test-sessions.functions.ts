import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const READ_PERMISSIONS = ["simulation.read", "config.read"];
const WRITE_PERMISSIONS = ["config.write"];

export interface TestSessionDto {
  id: string;
  label: string;
  notes: string | null;
  environmentCode: string;
  status: "running" | "closed";
  startedAt: string;
  endedAt: string | null;
  snapshot: {
    openCount?: number;
    closedCount?: number;
    realizedPnlUsd?: number;
    unrealizedPnlUsd?: number;
    winRate?: number;
    /** Historique de signaux figé au moment de la sauvegarde. */
    history?: HistoryRow[];
  };
}

export interface HistoryRow {
  id: string;
  createdAt: string;
  pair: string;
  direction: string;
  entryPrice: number;
  takeProfit: number;
  stopLoss: number;
  strategyName: string;
  status: string;
  environment: string;
  simulatedPnlUsd: number | null;
}

const historyRowSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  pair: z.string(),
  direction: z.string(),
  entryPrice: z.number(),
  takeProfit: z.number(),
  stopLoss: z.number(),
  strategyName: z.string(),
  status: z.string(),
  environment: z.string(),
  simulatedPnlUsd: z.number().nullable(),
});

/** Sauvegarde manuelle de l'historique courant sous forme de session archivée. */
export const saveHistorySession = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        label: z.string().min(2).max(80),
        notes: z.string().max(500).optional(),
        rows: z.array(historyRowSchema).max(500),
      })
      .parse(input),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: env } = await supabaseAdmin.from("environment_config").select("environment_code").limit(1).maybeSingle();

    const confirmed = data.rows.filter((row) => row.status === "confirmed");
    const wins = confirmed.filter((row) => (row.simulatedPnlUsd ?? 0) > 0).length;
    const snapshot = {
      closedCount: confirmed.length,
      realizedPnlUsd: Number(data.rows.reduce((sum, row) => sum + (row.simulatedPnlUsd ?? 0), 0).toFixed(2)),
      winRate: confirmed.length > 0 ? Number(((wins / confirmed.length) * 100).toFixed(1)) : 0,
      history: data.rows,
    };

    await supabaseAdmin.from("test_sessions").insert({
      label: data.label,
      notes: data.notes ?? null,
      environment_code: env?.environment_code ?? "simulation",
      status: "closed",
      ended_at: new Date().toISOString(),
      snapshot_json: snapshot as never,
      created_by: context.userId,
    });
    return { ok: true };
  });

type Row = Record<string, unknown>;

function toDto(row: Row): TestSessionDto {
  return {
    id: String(row["id"]),
    label: String(row["label"]),
    notes: (row["notes"] as string | null) ?? null,
    environmentCode: String(row["environment_code"] ?? "simulation"),
    status: row["status"] === "closed" ? "closed" : "running",
    startedAt: String(row["started_at"]),
    endedAt: (row["ended_at"] as string | null) ?? null,
    snapshot: (row["snapshot_json"] as TestSessionDto["snapshot"]) ?? {},
  };
}

export const listTestSessions = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({}).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ items: TestSessionDto[] }> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("test_sessions")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(50);
    return { items: (data ?? []).map((row) => toDto(row as Row)) };
  });

export const startTestSession = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ label: z.string().min(2).max(80), notes: z.string().max(500).optional() }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: env } = await supabaseAdmin.from("environment_config").select("environment_code").limit(1).maybeSingle();
    await supabaseAdmin.from("test_sessions").insert({
      label: data.label,
      notes: data.notes ?? null,
      environment_code: env?.environment_code ?? "simulation",
      status: "running",
      created_by: context.userId,
    });

    // Une nouvelle session de test lève le FREEZE en cours.
    const { releaseEngineFreeze } = await import("./engine.server");
    await releaseEngineFreeze(`Freeze levé : nouvelle session de test « ${data.label} ».`, context.userId);
    return { ok: true };
  });

/** Clôture une session : fige un instantané des résultats de trading du moment. */
export const closeTestSession = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: session } = await supabaseAdmin.from("test_sessions").select("started_at").eq("id", data.id).maybeSingle();
    const since = session?.started_at ?? new Date(0).toISOString();

    const [openRes, closedRes] = await Promise.all([
      supabaseAdmin.from("positions").select("unrealized_pnl_usd").eq("status", "open"),
      supabaseAdmin.from("positions").select("realized_pnl_usd").eq("status", "closed").gte("opened_at", since),
    ]);

    const closed = closedRes.data ?? [];
    const wins = closed.filter((r) => Number(r.realized_pnl_usd ?? 0) > 0).length;
    const snapshot = {
      openCount: (openRes.data ?? []).length,
      closedCount: closed.length,
      unrealizedPnlUsd: (openRes.data ?? []).reduce((sum, r) => sum + Number(r.unrealized_pnl_usd ?? 0), 0),
      realizedPnlUsd: closed.reduce((sum, r) => sum + Number(r.realized_pnl_usd ?? 0), 0),
      winRate: closed.length > 0 ? Number(((wins / closed.length) * 100).toFixed(1)) : 0,
    };

    await supabaseAdmin
      .from("test_sessions")
      .update({ status: "closed", ended_at: new Date().toISOString(), snapshot_json: snapshot as never })
      .eq("id", data.id);
    return { ok: true };
  });

export const deleteTestSession = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const { requireAnyPermission } = await import("./rbac.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin.from("test_sessions").select("created_by").eq("id", data.id).maybeSingle();
    // Un auteur peut toujours supprimer sa propre archive, sinon droit d'écriture requis.
    if (row?.created_by !== context.userId) {
      await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    }
    await supabaseAdmin.from("test_sessions").delete().eq("id", data.id);
    return { ok: true };
  });

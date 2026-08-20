import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { OrderEventFeedPanel } from "@/components/cockpit/OrderEventFeed";
import { EmptyState, Panel, Pill } from "@/components/cockpit/primitives";
import { exportRows, useAppState } from "@/lib/domain/store";
import type { LogLevel } from "@/lib/domain/types";
import { listAuditLogs, listRuntimeLogs } from "@/lib/logs.functions";
import { dateTime } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/logs")({
  head: () => ({
    meta: [
      { title: "Logs — Nova Cockpit" },
      {
        name: "description",
        content: "Journal d'activité utilisateur et logs métier du runtime, filtrables, paginés et exportables.",
      },
      { property: "og:title", content: "Logs — Nova Cockpit" },
      { property: "og:description", content: "Journal d'activité et logs runtime filtrables et exportables." },
    ],
  }),
  component: LogsPage,
});

const PAGE_SIZE = 20;

const levelTone: Record<LogLevel, "info" | "success" | "warning" | "danger"> = {
  info: "info",
  success: "success",
  warn: "warning",
  error: "danger",
};

type Family = "activity" | "runtime" | "audit";

type UnifiedLog = {
  id: string;
  ts: string;
  level: LogLevel;
  type: string;
  message: string;
  payload?: unknown;
};

function toneOf(level: string): "info" | "success" | "warning" | "danger" {
  return levelTone[(level as LogLevel) in levelTone ? (level as LogLevel) : "info"];
}

function LogsPage() {
  const activityLogs = useAppState((s) => s.logs);
  const [family, setFamily] = useState<Family>("activity");
  const [level, setLevel] = useState<LogLevel | "all">("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const fetchRuntime = useServerFn(listRuntimeLogs);
  const fetchAudit = useServerFn(listAuditLogs);

  const runtimeQuery = useQuery({
    queryKey: ["logs", "runtime"],
    queryFn: () => fetchRuntime(),
    refetchInterval: 30_000,
    enabled: family === "runtime",
  });
  const auditQuery = useQuery({
    queryKey: ["logs", "audit"],
    queryFn: () => fetchAudit(),
    refetchInterval: 60_000,
    enabled: family === "audit",
  });

  const source: UnifiedLog[] = useMemo(() => {
    if (family === "activity") {
      return activityLogs
        .filter((l) => l.family === "activity")
        .map((l) => ({ id: l.id, ts: l.ts, level: l.level, type: l.type, message: l.message }));
    }
    if (family === "runtime") {
      return (runtimeQuery.data ?? []).map((row) => ({
        id: row.id,
        ts: row.created_at,
        level: (row.level as LogLevel) ?? "info",
        type: `${row.category}.${row.event_code}`,
        message: row.message,
        payload: row.payload_json,
      }));
    }
    return (auditQuery.data ?? []).map((row) => ({
      id: row.id,
      ts: row.created_at,
      level: "info" as LogLevel,
      type: `${row.action}${row.target_type ? ` · ${row.target_type}` : ""}`,
      message: `${row.actor_username ?? "système"} → ${row.action}${row.target_id ? ` (${row.target_id})` : ""}`,
      payload: row.after_json,
    }));
  }, [family, activityLogs, runtimeQuery.data, auditQuery.data]);

  const filtered = useMemo(
    () =>
      source.filter(
        (l) =>
          (level === "all" || l.level === level) &&
          (query === "" ||
            l.message.toLowerCase().includes(query.toLowerCase()) ||
            l.type.toLowerCase().includes(query.toLowerCase())),
      ),
    [source, level, query],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const rows = filtered.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  const exportable = filtered.map((l) => ({
    horodatage: l.ts,
    niveau: l.level,
    type: l.type,
    message: l.message,
    payload: l.payload ? JSON.stringify(l.payload) : "",
  }));
  const loading = family === "runtime" ? runtimeQuery.isLoading : family === "audit" ? auditQuery.isLoading : false;
  const error = family === "runtime" ? runtimeQuery.error : family === "audit" ? auditQuery.error : null;

  return (
    <AppShell
      title="Logs"
      description="Trois familles : le journal d'activité local, les logs runtime persistés en base et la piste d'audit des actions."
    >
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["activity", "Journal d'activité"],
            ["runtime", "Logs métier / runtime"],
            ["audit", "Piste d'audit"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => {
              setFamily(key);
              setPage(0);
            }}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ${
              family === key ? "bg-primary text-primary-foreground" : "border border-border hover:bg-secondary"
            }`}
          >
            {label}
          </button>
        ))}
        <select
          value={level}
          onChange={(e) => setLevel(e.target.value as LogLevel | "all")}
          className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs"
        >
          <option value="all">Tous niveaux</option>
          <option value="info">Information</option>
          <option value="success">Succès</option>
          <option value="warn">Avertissement</option>
          <option value="error">Erreur</option>
        </select>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Rechercher…"
          className="min-w-40 flex-1 rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs outline-none focus:ring-2 focus:ring-ring"
        />
        <button
          onClick={() => exportRows(exportable, "csv", `logs-${family}`)}
          className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary"
        >
          <Download className="size-3.5" /> CSV
        </button>
        <button
          onClick={() => exportRows(exportable, "json", `logs-${family}`)}
          className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary"
        >
          <Download className="size-3.5" /> JSON
        </button>
      </div>

      {error ? (
        <Panel title="Lecture impossible" subtitle="Vos permissions ne couvrent pas cette famille de logs.">
          <p className="text-sm text-destructive break-words">{(error as Error).message}</p>
        </Panel>
      ) : null}

      {family === "activity" ? (
        <Panel title="Journal d'activité" subtitle="Une lecture visuelle de ce qui s'est passé, sans jargon.">
          {rows.length === 0 ? (
            <EmptyState title="Aucune activité" description="Vos actions apparaîtront ici." />
          ) : (
            <ol className="space-y-3">
              {rows.map((l) => (
                <li key={l.id} className="flex items-start gap-3 rounded-lg bg-surface-2/60 px-3 py-2">
                  <Pill tone={toneOf(l.level)} dot>
                    {l.level}
                  </Pill>
                  <div>
                    <p className="text-sm">{l.message}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {dateTime(l.ts)} · {l.type}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      ) : (
        <Panel
          title={family === "runtime" ? "Logs métier / runtime" : "Piste d'audit"}
          subtitle={
            family === "runtime"
              ? "Trace technique persistée du moteur (base de données)."
              : "Qui a fait quoi, quand et sur quelle cible."
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-150 text-left text-sm">
              <thead className="text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="pb-2">Horodatage</th>
                  <th className="pb-2">Type</th>
                  <th className="pb-2">Niveau</th>
                  <th className="pb-2">Message</th>
                </tr>
              </thead>
              <tbody className="font-mono text-xs">
                {rows.map((l) => (
                  <tr key={l.id} className="border-t border-border/60 align-top">
                    <td className="py-2 whitespace-nowrap text-muted-foreground">{dateTime(l.ts)}</td>
                    <td className="py-2 break-words">{l.type}</td>
                    <td className="py-2">
                      <Pill tone={toneOf(l.level)}>{l.level}</Pill>
                    </td>
                    <td className="py-2 break-words">{l.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 0 && !loading ? (
            <EmptyState title="Aucun log" description="Rien n'a encore été journalisé pour cette famille." />
          ) : null}
          {loading ? <p className="mt-3 text-xs text-muted-foreground">Chargement des logs…</p> : null}
        </Panel>
      )}

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>
          {filtered.length} entrée(s) · page {current + 1} / {pages}
        </span>
        <div className="flex gap-2">
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={current === 0}
            className="rounded-full border border-border px-3 py-1.5 disabled:opacity-40"
          >
            Précédent
          </button>
          <button
            onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
            disabled={current >= pages - 1}
            className="rounded-full border border-border px-3 py-1.5 disabled:opacity-40"
          >
            Suivant
          </button>
        </div>
      </div>
      <OrderEventFeedPanel
        title="Journal des événements d'ordres"
        subtitle="Horodatage, paire, stratégie, sens, statut, raison de rejet et payload utile pour chaque événement."
        exportName="logs-ordres"
      />
    </AppShell>
  );
}
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Archive, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EmptyState, Panel, Pill } from "./primitives";
import { dateTime, usd } from "@/lib/format";
import { deleteTestSession, listTestSessions, saveHistorySession, type HistoryRow } from "@/lib/test-sessions.functions";

/** Archives d'historique : sauvegarde manuelle par session + suppression manuelle. */
export function HistorySessions({ rows }: { rows: HistoryRow[] }) {
  const queryClient = useQueryClient();
  const fetchSessions = useServerFn(listTestSessions);
  const save = useServerFn(saveHistorySession);
  const remove = useServerFn(deleteTestSession);
  const [label, setLabel] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["history-sessions"],
    queryFn: () => fetchSessions({ data: {} }),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["history-sessions"] });

  const saveMutation = useMutation({
    mutationFn: () => save({ data: { label: label.trim(), rows: rows.slice(0, 500) } }),
    onSuccess: () => {
      setLabel("");
      void invalidate();
      toast.success("Historique sauvegardé dans une session");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => remove({ data: { id } }),
    onSuccess: () => {
      void invalidate();
      toast.success("Session supprimée");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const sessions = (data?.items ?? []).filter((session) => Array.isArray(session.snapshot.history));

  return (
    <Panel
      title="Historique sauvegardé par session"
      subtitle="Fige l'historique affiché dans une archive nommée. Chaque archive se supprime manuellement."
      action={<Pill tone="neutral">{sessions.length} archive{sessions.length > 1 ? "s" : ""}</Pill>}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          placeholder="Nom de la session (ex. Test breakout 01/08)"
          className="min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs outline-none focus:border-primary"
        />
        <button
          onClick={() => saveMutation.mutate()}
          disabled={label.trim().length < 2 || rows.length === 0 || saveMutation.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <Save className="size-3.5" /> Sauvegarder ({rows.length})
        </button>
      </div>

      <div className="mt-3 space-y-2">
        {sessions.length === 0 ? (
          <EmptyState title="Aucune session archivée" description="Nomme la session courante puis sauvegarde l'historique affiché." />
        ) : (
          sessions.map((session) => {
            const history = session.snapshot.history ?? [];
            const expanded = openId === session.id;
            return (
              <div key={session.id} className="rounded-xl border border-border bg-surface-2/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button onClick={() => setOpenId(expanded ? null : session.id)} className="flex min-w-0 items-center gap-2 text-left">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
                      <Archive className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{session.label}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {dateTime(session.endedAt ?? session.startedAt)} · {history.length} signaux · {session.environmentCode}
                      </span>
                    </span>
                  </button>
                  <div className="flex items-center gap-2">
                    <Pill tone={(session.snapshot.realizedPnlUsd ?? 0) >= 0 ? "success" : "danger"}>
                      {usd(session.snapshot.realizedPnlUsd ?? 0)}
                    </Pill>
                    <button
                      onClick={() => deleteMutation.mutate(session.id)}
                      disabled={deleteMutation.isPending}
                      aria-label={`Supprimer ${session.label}`}
                      className="rounded-lg border border-border p-2 text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive disabled:opacity-50"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>

                {expanded ? (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[560px] text-left text-[11px]">
                      <thead className="uppercase tracking-wide text-muted-foreground">
                        <tr>
                          <th className="py-1">Date</th>
                          <th>Paire</th>
                          <th>Sens</th>
                          <th>Stratégie</th>
                          <th className="text-right">Résultat</th>
                        </tr>
                      </thead>
                      <tbody>
                        {history.slice(0, 50).map((row) => (
                          <tr key={row.id} className="border-t border-border/60">
                            <td className="py-1 text-muted-foreground">{dateTime(row.createdAt)}</td>
                            <td className="font-medium">{row.pair}</td>
                            <td>{row.direction === "long" ? "Achat" : "Vente"}</td>
                            <td className="text-muted-foreground">{row.strategyName}</td>
                            <td className="text-right">{row.simulatedPnlUsd === null ? "—" : usd(row.simulatedPnlUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </Panel>
  );
}

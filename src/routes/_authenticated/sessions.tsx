import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Play, Save, Trash2 } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { EmptyState, Panel, Pill, StatCard } from "@/components/cockpit/primitives";
import { dateTime, usd } from "@/lib/format";
import { closeTestSession, deleteTestSession, listTestSessions, startTestSession } from "@/lib/test-sessions.functions";

export const Route = createFileRoute("/_authenticated/sessions")({
  head: () => ({
    meta: [
      { title: "Sessions de test — Nova Cockpit" },
      { name: "description", content: "Sauvegarde des sessions de test : démarrage, clôture et instantané des résultats simulés." },
      { property: "og:title", content: "Sessions de test — Nova Cockpit" },
      { property: "og:description", content: "Historique des campagnes de test avec PnL et taux de réussite." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SessionsPage,
});

function SessionsPage() {
  const queryClient = useQueryClient();
  const fetchSessions = useServerFn(listTestSessions);
  const start = useServerFn(startTestSession);
  const close = useServerFn(closeTestSession);
  const remove = useServerFn(deleteTestSession);
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");

  const { data } = useQuery({ queryKey: ["test-sessions"], queryFn: () => fetchSessions({}) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["test-sessions"] });

  const startMutation = useMutation({
    mutationFn: () => start({ data: { label, notes: notes || undefined } }),
    onSuccess: () => {
      setLabel("");
      setNotes("");
      void invalidate();
    },
  });
  const closeMutation = useMutation({ mutationFn: (id: string) => close({ data: { id } }), onSuccess: invalidate });
  const deleteMutation = useMutation({ mutationFn: (id: string) => remove({ data: { id } }), onSuccess: invalidate });

  const items = data?.items ?? [];
  const running = items.filter((s) => s.status === "running").length;

  return (
    <AppShell title="Sessions de test" description="Enregistre chaque campagne de test et fige ses résultats à la clôture.">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Sessions enregistrées" value={items.length} tone="primary" />
        <StatCard label="En cours" value={running} tone={running > 0 ? "success" : "neutral"} />
        <StatCard label="Clôturées" value={items.length - running} />
      </div>

      <Panel title="Nouvelle session" subtitle="Donne un nom à la campagne pour retrouver ses résultats plus tard.">
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Nom de la session"
            className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
          />
          <input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Notes (paramètres testés, hypothèses…)"
            className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
          />
          <button
            disabled={label.trim().length < 2 || startMutation.isPending}
            onClick={() => startMutation.mutate()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            <Play className="size-4" /> Démarrer
          </button>
        </div>
      </Panel>

      <Panel title="Sessions sauvegardées" subtitle="Clôturer une session fige le PnL, le nombre d'ordres et le taux de réussite.">
        {items.length === 0 ? (
          <EmptyState title="Aucune session" description="Démarre une session pour tracer une campagne de test." />
        ) : (
          <div className="space-y-2">
            {items.map((session) => (
              <div key={session.id} className="rounded-xl border border-border bg-surface-2/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{session.label}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {dateTime(session.startedAt)} → {session.endedAt ? dateTime(session.endedAt) : "en cours"} · {session.environmentCode}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Pill tone={session.status === "running" ? "info" : "neutral"} dot>
                      {session.status === "running" ? "En cours" : "Clôturée"}
                    </Pill>
                    {session.status === "running" ? (
                      <button
                        onClick={() => closeMutation.mutate(session.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-secondary"
                      >
                        <Save className="size-3.5" /> Clôturer
                      </button>
                    ) : null}
                    <button
                      onClick={() => deleteMutation.mutate(session.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
                {session.notes ? <p className="mt-2 text-xs text-muted-foreground">{session.notes}</p> : null}
                {session.status === "closed" ? (
                  <div className="mt-2 grid gap-2 text-xs sm:grid-cols-4">
                    <StatCard label="Ordres clôturés" value={session.snapshot.closedCount ?? 0} />
                    <StatCard label="PnL réalisé" value={usd(session.snapshot.realizedPnlUsd ?? 0)} tone={(session.snapshot.realizedPnlUsd ?? 0) >= 0 ? "success" : "danger"} />
                    <StatCard label="PnL latent" value={usd(session.snapshot.unrealizedPnlUsd ?? 0)} />
                    <StatCard label="Réussite" value={`${session.snapshot.winRate ?? 0} %`} tone="primary" />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Panel>
    </AppShell>
  );
}

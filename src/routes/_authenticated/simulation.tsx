import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { BackgroundMonitor } from "@/components/cockpit/BackgroundMonitor";
import { EmptyState, Panel, Pill, StatCard } from "@/components/cockpit/primitives";
import { SimulatedEngineOrders } from "@/components/cockpit/SimulatedEngineOrders";
import { dateTime, price as fmtPrice, relative, usd } from "@/lib/format";
import { getSimulationStore } from "@/lib/simulation.functions";
import type { SimOrderDto } from "@/lib/simulation.server";

export const Route = createFileRoute("/_authenticated/simulation")({
  head: () => ({
    meta: [
      { title: "Ordres en simulation — Nova Cockpit" },
      {
        name: "description",
        content:
          "Tous les ordres simulés en cours : entrée, prix courant, TP/SL, PnL latent, protection et verrous d'exécution.",
      },
      { property: "og:title", content: "Ordres en simulation — Nova Cockpit" },
      { property: "og:description", content: "Cycle de vie complet des ordres simulés de production." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SimulationPage,
});

type SortKey = "pnl" | "age" | "proximity";

function SimulationPage() {
  const fetchStore = useServerFn(getSimulationStore);
  const [sort, setSort] = useState<SortKey>("pnl");
  const { data } = useQuery({
    queryKey: ["simulation", "store"],
    queryFn: () => fetchStore({ data: { closedLimit: 80 } }),
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });

  const open = [...(data?.openSimOrders ?? [])].sort((a, b) => {
    if (sort === "age") return Date.parse(a.openedAt) - Date.parse(b.openedAt);
    if (sort === "proximity") return b.progressToTakeProfit - a.progressToTakeProfit;
    return b.currentPnlUsd - a.currentPnlUsd;
  });
  const closed = data?.closedSimOrders ?? [];
  const metrics = data?.metrics;

  return (
    <AppShell
      title="Ordres en simulation"
      description="Le cycle complet des ordres simulés de production : en cours, clôturés, verrous et rejets agrégés."
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Ordres simulés ouverts" value={metrics?.openCount ?? 0} tone="primary" />
        <StatCard
          label="PnL latent simulé"
          value={usd(metrics?.unrealizedPnlUsd ?? 0)}
          tone={(metrics?.unrealizedPnlUsd ?? 0) >= 0 ? "success" : "danger"}
        />
        <StatCard label="Exposition simulée" value={usd(metrics?.exposureUsd ?? 0)} tone="neutral" hint={`Capacité ${metrics?.capacity ?? 0}`} />
        <StatCard label="Taux de réussite" value={closed.length ? `${metrics?.winRatePercent ?? 0} %` : "—"} tone="success" />
      </div>

      <Panel
        title="Ordres simulés ouverts"
        subtitle="Priorité visuelle : ce qui tourne réellement en simulation de production."
        action={
          <div className="flex gap-1">
            {(
              [
                ["pnl", "PnL"],
                ["age", "Ancienneté"],
                ["proximity", "Proximité TP"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setSort(key)}
                className={`rounded-full border px-2.5 py-1 text-[11px] ${
                  sort === key ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        {open.length === 0 ? (
          <EmptyState
            title="Aucun ordre simulé en cours"
            description="Dès qu'un signal est validé sur données live valides, l'ordre simulé apparaît ici."
          />
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {open.map((order) => (
              <SimOrderCard key={order.id} order={order} />
            ))}
          </div>
        )}
      </Panel>

      <SimulatedEngineOrders />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Verrous / blocages simulation" subtitle="Le moteur reste actif, mais les nouvelles entrées sont gelées.">
          {(data?.executionLocks.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun verrou d'exécution actif.</p>
          ) : (
            <div className="space-y-2">
              {data?.executionLocks.map((lock) => (
                <div key={lock.startedAt} className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
                  <p className="font-medium text-warning">{lock.reason}</p>
                  <p className="mt-1 text-muted-foreground">
                    Portée {lock.scope} · depuis {relative(lock.startedAt)}
                  </p>
                  <p className="mt-1 text-muted-foreground">Levée automatique : {lock.autoReleaseConditions.join(", ")}.</p>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          title="Rejets et évaluations sautées"
          subtitle="Les causes techniques ne sont pas des rejets de trading : elles sont regroupées."
        >
          {(data?.aggregatedRejections.length ?? 0) === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun rejet agrégé sur la fenêtre courante.</p>
          ) : (
            <div className="space-y-2">
              {data?.aggregatedRejections.map((row) => (
                <div key={`${row.technical}-${row.reason}`} className="flex items-center justify-between gap-3 rounded-lg bg-surface-2/50 px-3 py-2 text-xs">
                  <span className="min-w-0 flex-1 truncate">{row.reason}</span>
                  <Pill tone={row.technical ? "info" : "warning"}>{row.technical ? "Technique" : "Trading"}</Pill>
                  <span className="text-muted-foreground">{row.count}×</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <BackgroundMonitor />

      <Panel title="Ordres simulés clôturés" subtitle="Résultat net après frais et slippage, avec la raison de clôture.">
        {closed.length === 0 ? (
          <EmptyState title="Aucun ordre simulé clôturé" description="Les clôtures TP/SL apparaîtront ici." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2">Paire</th>
                  <th>Stratégie</th>
                  <th>Sens</th>
                  <th>Entrée</th>
                  <th>Sortie</th>
                  <th>Motif</th>
                  <th>Clôturé</th>
                  <th className="text-right">Résultat</th>
                </tr>
              </thead>
              <tbody>
                {closed.map((order) => (
                  <tr key={order.id} className="border-t border-border/60">
                    <td className="py-2 font-medium">{order.pair}</td>
                    <td className="text-muted-foreground">{order.strategyId}</td>
                    <td>
                      <Pill tone={order.direction === "long" ? "success" : "danger"}>{order.direction.toUpperCase()}</Pill>
                    </td>
                    <td>{fmtPrice(order.entryPrice)}</td>
                    <td>{fmtPrice(order.currentPrice)}</td>
                    <td className="text-muted-foreground">{order.closeReason ?? "—"}</td>
                    <td className="text-muted-foreground">{dateTime(order.closedAt)}</td>
                    <td className="text-right">
                      <Pill tone={(order.realizedPnlUsd ?? 0) >= 0 ? "success" : "danger"}>{usd(order.realizedPnlUsd ?? 0)}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </AppShell>
  );
}

function SimOrderCard({ order }: { order: SimOrderDto }) {
  const long = order.direction === "long";
  return (
    <article
      className={`rounded-xl border p-3 ${long ? "border-success/40 bg-success/5" : "border-destructive/40 bg-destructive/5"}`}
    >
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-display text-sm font-semibold">{order.pair}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {order.strategyId} · {order.regimeAtEntry} · confiance {order.confidence}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Pill tone={long ? "success" : "danger"}>{long ? "LONG" : "SHORT"}</Pill>
          <Pill tone={order.simulated ? "warning" : "info"}>{order.simulated ? "Simulé" : "Réel"}</Pill>
        </div>
      </header>

      <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
        <Field label="Entrée" value={fmtPrice(order.entryPrice)} />
        <Field label="Prix courant" value={fmtPrice(order.currentPrice)} />
        <Field
          label="PnL latent"
          value={`${usd(order.currentPnlUsd)} (${order.currentPnlPercent} %)`}
          tone={order.currentPnlUsd >= 0 ? "text-success" : "text-destructive"}
        />
        <Field label="Take profit" value={fmtPrice(order.takeProfit)} />
        <Field label="Stop loss" value={fmtPrice(order.stopLoss)} />
        <Field label="PnL net attendu" value={usd(order.expectedNetPnlUsd)} />
      </div>

      <div className="mt-3 space-y-1">
        <Bar label="Progression vers TP" value={order.progressToTakeProfit} tone="bg-success" />
        <Bar label="Progression vers SL" value={order.progressToStopLoss} tone="bg-destructive" />
      </div>

      <footer className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        <Pill tone="neutral">Protection {order.protectionPhase}</Pill>
        {order.tpExtended ? <Pill tone="info">TP étendu</Pill> : null}
        <Pill tone="neutral">Exposition {usd(order.exposureUsd)}</Pill>
        <Pill tone="neutral">Frais {usd(order.estimatedFeesUsd)}</Pill>
        <Pill tone="neutral">Slippage {usd(order.estimatedSlippageUsd)}</Pill>
        <span>
          {order.source} · ouvert {relative(order.openedAt)} · données {relative(order.freshnessAt)}
        </span>
      </footer>
    </article>
  );
}

function Field({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-lg bg-surface-2/60 px-2 py-1.5">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`truncate text-xs font-medium ${tone}`}>{value}</p>
    </div>
  );
}

function Bar({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div>
      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
        <span>{label}</span>
        <span>{value} %</span>
      </div>
      <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div className={`h-full ${tone}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
    </div>
  );
}
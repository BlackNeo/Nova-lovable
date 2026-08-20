import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { AppShell } from "@/components/cockpit/AppShell";
import { EngineControl } from "@/components/cockpit/EngineControl";
import { OrderEventFeedPanel } from "@/components/cockpit/OrderEventFeed";
import { OpenPositions } from "@/components/cockpit/OpenPositions";
import { EmptyState, Panel, Pill, StatCard } from "@/components/cockpit/primitives";
import { dateTime, price as fmtPrice, usd } from "@/lib/format";
import { getPositions } from "@/lib/positions.functions";

export const Route = createFileRoute("/_authenticated/ordres")({
  head: () => ({
    meta: [
      { title: "Ordres — Nova Cockpit" },
      { name: "description", content: "Ordres en cours et ordres passés dans une seule vue : protections TP/SL, PnL latent et réalisé." },
      { property: "og:title", content: "Ordres — Nova Cockpit" },
      { property: "og:description", content: "Suivi unifié des positions ouvertes et clôturées." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OrdersPage,
});

function OrdersPage() {
  const fetchPositions = useServerFn(getPositions);
  const { data } = useQuery({
    queryKey: ["positions", "page"],
    queryFn: () => fetchPositions({ data: { closedLimit: 100 } }),
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });

  const closed = data?.closed ?? [];
  const wins = closed.filter((p) => (p.realizedPnlUsd ?? 0) > 0).length;

  return (
    <AppShell title="Ordres" description="Tout ce qui est en cours et tout ce qui est passé, au même endroit.">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Ordres en cours" value={data?.open.length ?? 0} tone="primary" />
        <StatCard label="PnL latent" value={usd(data?.summary.unrealizedPnlUsd ?? 0)} tone={(data?.summary.unrealizedPnlUsd ?? 0) >= 0 ? "success" : "danger"} />
        <StatCard
          label="Capacité d'ordres"
          value={`${data?.freeze.openCount ?? 0}/${data?.freeze.capacity ?? 0}`}
          tone={data?.freeze.frozen ? "warning" : "neutral"}
        />
        <StatCard label="Taux de réussite" value={closed.length > 0 ? `${((wins / closed.length) * 100).toFixed(0)} %` : "—"} tone="success" />
      </div>

      <EngineControl />

      <OpenPositions />

      <Panel
        title="Ordres passés"
        subtitle="Résultat net simulé après frais et slippage, avec la raison de clôture."
        action={<Pill tone="neutral">PnL réalisé {usd(data?.summary.realizedPnlUsd ?? 0)}</Pill>}
      >
        {closed.length === 0 ? (
          <EmptyState title="Aucun ordre clôturé" description="Les positions fermées apparaîtront ici avec leur résultat net." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2">Paire</th>
                  <th>Stratégie</th>
                  <th>Mode</th>
                  <th>Entrée</th>
                  <th>Sortie</th>
                  <th>TP / SL</th>
                  <th>Motif</th>
                  <th>Ouvert</th>
                  <th>Clôturé</th>
                  <th className="text-right">Résultat</th>
                </tr>
              </thead>
              <tbody>
                {closed.map((position) => (
                  <tr key={position.id} className="border-t border-border/60">
                    <td className="py-2 font-medium">{position.pair}</td>
                    <td className="text-muted-foreground">{position.strategyId}</td>
                    <td>
                      <Pill tone={position.simulated ? "warning" : "info"}>{position.simulated ? "Simulé" : "Réel"}</Pill>
                    </td>
                    <td>{fmtPrice(position.entryPrice)}</td>
                    <td>{fmtPrice(position.currentPrice)}</td>
                    <td className="text-muted-foreground">
                      {fmtPrice(position.takeProfit)} / {fmtPrice(position.stopLoss)}
                    </td>
                    <td className="text-muted-foreground">{position.closeReason ?? "—"}</td>
                    <td className="text-muted-foreground">{dateTime(position.openedAt)}</td>
                    <td className="text-muted-foreground">{dateTime(position.closedAt)}</td>
                    <td className="text-right">
                      <Pill tone={(position.realizedPnlUsd ?? 0) >= 0 ? "success" : "danger"}>{usd(position.realizedPnlUsd ?? 0)}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <OrderEventFeedPanel
        title="Pipeline complet des ordres"
        subtitle="Ordres de test, filtrés et exécutés proviennent tous de cette même source d'événements."
        exportName="ordres-pipeline"
      />
    </AppShell>
  );
}

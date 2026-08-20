import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { HistorySessions } from "@/components/cockpit/HistorySessions";
import { OrderEventFeedPanel } from "@/components/cockpit/OrderEventFeed";
import { EmptyState, Panel, Pill, StatCard } from "@/components/cockpit/primitives";
import { REJECTION_LABELS, exportRows, useAppState } from "@/lib/domain/store";
import { dateTime, price, usd } from "@/lib/format";
import type { HistoryRow } from "@/lib/test-sessions.functions";

export const Route = createFileRoute("/_authenticated/historique")({
  head: () => ({
    meta: [
      { title: "Historique — Nova Cockpit" },
      {
        name: "description",
        content: "Historique exploitable des signaux : entrées, TP/SL, durée, résultat simulé, rejets et capital.",
      },
      { property: "og:title", content: "Historique — Nova Cockpit" },
      { property: "og:description", content: "Historique complet des signaux avec export CSV." },
    ],
  }),
  component: HistoriquePage,
});

function HistoriquePage() {
  const signals = useAppState((s) => s.signals);
  const [pair, setPair] = useState("all");
  const pairs = Array.from(new Set(signals.map((s) => s.providerSymbol)));
  const rows = signals.filter((s) => pair === "all" || s.providerSymbol === pair);
  const pnl = rows.reduce((sum, s) => sum + (s.simulatedPnlUsd ?? 0), 0);
  const archivableRows: HistoryRow[] = rows.map((s) => ({
    id: s.id,
    createdAt: s.createdAt,
    pair: s.providerSymbol,
    direction: s.direction,
    entryPrice: s.entryPrice,
    takeProfit: s.takeProfit,
    stopLoss: s.stopLoss,
    strategyName: s.strategyName,
    status: s.status,
    environment: s.environment,
    simulatedPnlUsd: s.simulatedPnlUsd ?? null,
  }));

  return (
    <AppShell
      title="Historique"
      description="Ce qui a été proposé, exécuté en simulation ou refusé — avec le contexte capital du moment."
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Signaux historisés" value={rows.length} tone="primary" />
        <StatCard label="Confirmés" value={rows.filter((s) => s.status === "confirmed").length} tone="success" />
        <StatCard
          label="Résultat simulé cumulé"
          value={usd(pnl)}
          tone={pnl >= 0 ? "success" : "danger"}
          hint="Hors frais réels — mode simulation"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={pair}
          onChange={(e) => setPair(e.target.value)}
          className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs"
        >
          <option value="all">Toutes les paires</option>
          {pairs.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <button
          onClick={() => exportRows(rows, "csv", "historique-signaux")}
          className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary"
        >
          <Download className="size-3.5" /> Export CSV
        </button>
      </div>

      <HistorySessions rows={archivableRows} />

      <Panel>
        {rows.length === 0 ? (
          <EmptyState title="Historique vide" description="Les signaux générés apparaîtront ici." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-200 text-left text-sm">
              <thead className="text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="pb-2">Date</th>
                  <th className="pb-2">Paire</th>
                  <th className="pb-2">Sens</th>
                  <th className="pb-2">Entrée</th>
                  <th className="pb-2">TP / SL</th>
                  <th className="pb-2">Durée</th>
                  <th className="pb-2">Stratégie</th>
                  <th className="pb-2">Capital</th>
                  <th className="pb-2">Env.</th>
                  <th className="pb-2">Résultat</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className="border-t border-border/60">
                    <td className="py-2 whitespace-nowrap text-muted-foreground">{dateTime(s.createdAt)}</td>
                    <td className="py-2 font-medium">{s.providerSymbol}</td>
                    <td className="py-2">
                      <Pill tone={s.direction === "long" ? "success" : "danger"}>
                        {s.direction === "long" ? "Achat" : "Vente"}
                      </Pill>
                    </td>
                    <td className="py-2 tabular-nums">{price(s.entryPrice)}</td>
                    <td className="py-2 tabular-nums text-xs">
                      {price(s.takeProfit)} / {price(s.stopLoss)}
                    </td>
                    <td className="py-2 text-xs">{s.expectedDurationMin} min</td>
                    <td className="py-2 text-xs text-muted-foreground">{s.strategyName}</td>
                    <td className="py-2 text-xs">{usd(s.capitalSnapshotUsd)}</td>
                    <td className="py-2 text-xs">{s.environment}</td>
                    <td className="py-2 text-xs">
                      {s.status === "confirmed" ? (
                        <span className={s.simulatedPnlUsd && s.simulatedPnlUsd >= 0 ? "text-success" : "text-destructive"}>
                          {usd(s.simulatedPnlUsd)}
                        </span>
                      ) : (
                        <span className="text-warning">{REJECTION_LABELS[s.rejectionType!]}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <OrderEventFeedPanel
        title="Ordres non exécutés et filtrés"
        subtitle="Mode d'affichage dédié aux opportunités qui n'ont jamais atteint l'exécution, avec leur raison exacte."
        defaultStatuses={["filtered"]}
        exportName="historique-ordres-filtres"
      />
    </AppShell>
  );
}
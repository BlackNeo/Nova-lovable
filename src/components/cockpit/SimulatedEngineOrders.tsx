/**
 * Onglet « Ordres en simulation » — vue moteur.
 *
 * Source canonique : le store client du moteur. Chaque signal simulé y est
 * affiché avec son statut de cycle de vie (créé / validé / rejeté) et son ID
 * de corrélation `simulatedOrderId`, afin de relier un ordre simulé au signal
 * qui l'a produit.
 */

import { useMemo, useState } from "react";

import { EmptyState, Panel, Pill } from "@/components/cockpit/primitives";
import { useAppState } from "@/lib/domain/store";
import { priceOrNA, relative, usd } from "@/lib/format";
import type { Signal } from "@/lib/domain/types";

export type SimLifecycle = "created" | "validated" | "rejected";

export interface SimOrderRow {
  signalId: string;
  simulatedOrderId: string | null;
  pair: string;
  strategyName: string;
  direction: string;
  lifecycle: SimLifecycle;
  entryPrice: number | null;
  takeProfit: number | null;
  stopLoss: number | null;
  notionalUsd: number;
  createdAt: string;
  detail: string;
}

const LIFECYCLE_LABEL: Record<SimLifecycle, string> = {
  created: "Ordre simulé créé",
  validated: "Validé",
  rejected: "Rejeté",
};

const LIFECYCLE_TONE: Record<SimLifecycle, "primary" | "success" | "warning"> = {
  created: "primary",
  validated: "success",
  rejected: "warning",
};

/** Projette les signaux simulés du moteur en lignes d'ordres simulés. */
export function toSimulatedOrderRows(signals: Signal[]): SimOrderRow[] {
  return signals
    .filter((s) => s.simulated !== false)
    .map((s) => {
      const lifecycle: SimLifecycle =
        s.status === "rejected" ? "rejected" : s.simulatedOrderId ? "created" : "validated";
      return {
        signalId: s.id,
        simulatedOrderId: s.simulatedOrderId ?? null,
        pair: s.providerSymbol,
        strategyName: s.strategyName,
        direction: s.direction,
        lifecycle,
        entryPrice: s.entryPrice ?? null,
        takeProfit: s.takeProfit ?? null,
        stopLoss: s.stopLoss ?? null,
        notionalUsd: s.notionalUsd,
        createdAt: s.createdAt,
        detail:
          lifecycle === "rejected"
            ? (s.rejectionReason ?? "Rejeté par le moteur")
            : (s.signalStatus ?? "—"),
      };
    });
}

export function SimulatedEngineOrders() {
  const signals = useAppState((s) => s.signals);
  const [filter, setFilter] = useState<"all" | SimLifecycle>("all");
  const rows = useMemo(() => toSimulatedOrderRows(signals), [signals]);
  const visible = rows.filter((r) => (filter === "all" ? true : r.lifecycle === filter));

  return (
    <Panel
      title="Ordres en simulation (moteur)"
      subtitle="Cycle de vie des ordres simulés produits par le moteur, avec leur ID de corrélation."
      action={
        <div className="flex flex-wrap gap-1">
          {(
            [
              ["all", "Tous"],
              ["created", "Créés"],
              ["validated", "Validés"],
              ["rejected", "Rejetés"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`rounded-full border px-2.5 py-1 text-[11px] ${
                filter === key ? "border-primary/50 bg-primary/15 text-primary" : "border-border text-muted-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      }
    >
      {visible.length === 0 ? (
        <EmptyState
          title="Aucun ordre simulé côté moteur"
          description="Les ordres simulés apparaissent dès qu'un signal est produit en mode simulation de production."
        />
      ) : (
        <ul className="space-y-2" data-testid="sim-engine-orders">
          {visible.map((row) => (
            <li
              key={row.signalId}
              data-testid="sim-engine-order"
              className="rounded-xl border border-border/70 bg-surface-2/40 px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {row.pair} · <span className="text-muted-foreground">{row.strategyName}</span>
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {row.detail} · {relative(row.createdAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Pill tone={row.direction === "long" ? "success" : "danger"}>{row.direction.toUpperCase()}</Pill>
                  <Pill tone={LIFECYCLE_TONE[row.lifecycle]}>{LIFECYCLE_LABEL[row.lifecycle]}</Pill>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                <Cell label="Entrée" value={priceOrNA(row.entryPrice)} />
                <Cell label="Take profit" value={priceOrNA(row.takeProfit)} />
                <Cell label="Stop loss" value={priceOrNA(row.stopLoss)} />
                <Cell label="Montant" value={usd(row.notionalUsd)} />
              </div>
              <p className="mt-2 font-mono text-[10px] text-muted-foreground" data-testid="sim-correlation-id">
                simulatedOrderId = {row.simulatedOrderId ?? "en attente"} · signalId = {row.signalId}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface-2/60 px-2 py-1">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="truncate font-medium tabular-nums">{value}</p>
    </div>
  );
}

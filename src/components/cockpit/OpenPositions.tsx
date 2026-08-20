import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDownRight, ArrowUpRight, ShieldCheck } from "lucide-react";

import { EmptyState, Panel, Pill } from "./primitives";
import { PROTECTION_LABELS } from "@/lib/domain/protection";
import { dateTime, price as fmtPrice, usd } from "@/lib/format";
import { getPositions } from "@/lib/positions.functions";
import { cn } from "@/lib/utils";

/** Lecture des ordres en cours : entrée, TP/SL courants, phase de protection, PnL latent. */
export function OpenPositions({ compact = false }: { compact?: boolean }) {
  const fetchPositions = useServerFn(getPositions);
  const { data } = useQuery({
    queryKey: ["positions"],
    queryFn: () => fetchPositions({ data: {} }),
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });

  const open = data?.open ?? [];
  const summary = data?.summary;
  const freeze = data?.freeze;

  return (
    <Panel
      title="Ordres en cours"
      subtitle="Mode production simulation : chaque trade suit le même moteur de protection que la production."
      action={
        <div className="flex flex-wrap items-center gap-2">
          {freeze?.frozen ? (
            <Pill tone="warning" dot>
              Freeze actif · {freeze.openCount}/{freeze.capacity} ordres
            </Pill>
          ) : null}
          <Pill tone={open.length > 0 ? "info" : "neutral"} dot>
            {open.length} position{open.length > 1 ? "s" : ""} · PnL latent {usd(summary?.unrealizedPnlUsd ?? 0)}
          </Pill>
        </div>
      }
    >
      {freeze?.frozen ? (
        <p className="mb-3 rounded-lg bg-warning/15 px-3 py-2 text-xs font-medium text-warning">
          {freeze.reason ?? "Freeze actif : capacité d'ordres simultanés atteinte."}
        </p>
      ) : null}
      {open.length === 0 ? (
        <EmptyState title="Aucun ordre ouvert" description="Aucun signal validé n'a encore ouvert de position sur les données live." />
      ) : (
        <div className="space-y-3">
          {open.map((position) => {
            const long = position.direction !== "short";
            const span = Math.abs(position.takeProfit - position.entryPrice);
            const move = long ? position.currentPrice - position.entryPrice : position.entryPrice - position.currentPrice;
            const progress = Math.max(0, Math.min(100, (move / Math.max(span, 1e-9)) * 100));
            const up = position.unrealizedPnlUsd >= 0;
            const toTp = position.currentPrice > 0 ? ((position.takeProfit - position.currentPrice) / position.currentPrice) * 100 : 0;
            const toSl = position.currentPrice > 0 ? ((position.currentPrice - position.stopLoss) / position.currentPrice) * 100 : 0;
            return (
              <div key={position.id} className="rounded-xl border border-border bg-surface-2/50 p-3">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:flex sm:flex-wrap sm:justify-between">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", up ? "bg-success/15 text-success" : "bg-destructive/15 text-destructive")}>
                      {up ? <ArrowUpRight className="size-4" /> : <ArrowDownRight className="size-4" />}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {position.pair} · {position.strategyId}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        Ouvert {dateTime(position.openedAt)} · {usd(position.notionalUsd)} engagés
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Pill tone={position.simulated ? "warning" : "info"}>{position.simulated ? "Simulé" : "Réel"}</Pill>
                    <Pill tone={up ? "success" : "danger"}>{usd(position.unrealizedPnlUsd)}</Pill>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <Field label={`Entrée ${long ? "long" : "short"}`} value={fmtPrice(position.entryPrice)} />
                  <Field label="Prix courant" value={fmtPrice(position.currentPrice)} tone={up ? "success" : "danger"} />
                  <Field label={`Take profit (${toTp >= 0 ? "+" : ""}${toTp.toFixed(2)} %)`} value={fmtPrice(position.takeProfit)} tone="success" />
                  <Field label={`Stop loss (−${Math.abs(toSl).toFixed(2)} %)`} value={fmtPrice(position.stopLoss)} tone="danger" />
                </div>

                <p className="mt-2 text-[11px] text-muted-foreground">
                  Sortie initiale : TP {fmtPrice(position.initialTakeProfit)} · SL {fmtPrice(position.initialStopLoss)} · frais estimés {usd(position.estimatedFeesUsd)} · slippage {usd(position.estimatedSlippageUsd)}
                </p>

                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary">
                  <div className={cn("h-full rounded-full", up ? "bg-success" : "bg-warning")} style={{ width: `${progress}%` }} />
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Pill tone={position.protectionPhase === "sl_initial" ? "neutral" : "info"}>
                    <ShieldCheck className="mr-1 inline size-3" />
                    {PROTECTION_LABELS[position.protectionPhase]}
                  </Pill>
                  <Pill tone="neutral">Régime à l'entrée : {position.regimeAtEntry}</Pill>
                  {!compact ? <span className="text-[11px] text-muted-foreground">{position.entryReason}</span> : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!compact && data ? (
        <div className="mt-4 grid gap-2 text-xs sm:grid-cols-3">
          <Field label="Signaux validés (live)" value={String(data.simulationValidated)} tone="success" />
          <Field label="Signaux rejetés (live)" value={String(data.simulationRejected)} tone="warning" />
          <Field label="PnL réalisé cumulé" value={usd(data.summary.realizedPnlUsd)} tone="primary" />
        </div>
      ) : null}

      {!compact && (data?.topRejectionCauses.length ?? 0) > 0 ? (
        <div className="mt-3 space-y-1 text-[11px] text-muted-foreground">
          <p className="font-medium text-foreground">Causes de rejet dominantes</p>
          {data!.topRejectionCauses.map((cause) => (
            <p key={cause.reason}>
              {cause.reason} — {cause.count} occurrences
            </p>
          ))}
        </div>
      ) : null}
    </Panel>
  );
}

function Field({ label, value, tone = "neutral" }: { label: string; value: string; tone?: "neutral" | "primary" | "success" | "warning" | "danger" | "info" }) {
  return (
    <div className="rounded-lg bg-surface-2/60 px-2.5 py-1.5">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="mt-0.5">
        <Pill tone={tone}>{value}</Pill>
      </div>
    </div>
  );
}
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { CopilotOffers } from "@/components/cockpit/CopilotOffers";
import { useOrderEventFeed } from "@/components/cockpit/OrderEventFeed";
import { EmptyState, Panel, Pill, TechnicalDetails } from "@/components/cockpit/primitives";
import {
  ORDER_EVENT_STATUSES,
  ORDER_STAGE_LABELS,
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TONES,
  reasonLabel,
  type OrderEventDto,
  type OrderEventStatus,
} from "@/lib/domain/order-events";
import { dateTime, priceOrNA, relative, usd } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/signaux")({
  head: () => ({
    meta: [
      { title: "Signaux & opportunités — Nova Cockpit" },
      {
        name: "description",
        content: "Flux de signaux crypto court terme : confirmations, rejets expliqués et prévisualisation d'ordre.",
      },
      { property: "og:title", content: "Signaux & opportunités — Nova Cockpit" },
      { property: "og:description", content: "Signaux confirmés, rejets expliqués et prévisualisation d'ordre." },
    ],
  }),
  component: SignauxPage,
});

function SignalDetailCard({ event }: { event: OrderEventDto }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="max-w-full rounded-xl border border-border bg-surface-2/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Pill tone={ORDER_STATUS_TONES[event.status]}>{ORDER_STATUS_LABELS[event.status]}</Pill>
          <span className="truncate font-semibold">{event.pair}</span>
          <Pill tone={event.side === "long" ? "success" : "danger"}>{event.side === "long" ? "LONG" : "SHORT"}</Pill>
          {event.simulated ? <Pill tone="info">Simulé</Pill> : null}
        </div>
        <span className="text-xs text-muted-foreground">{relative(event.lastSeenAt)}</span>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div>
          <div className="text-muted-foreground">Entrée</div>
          <div className="font-medium break-words">{priceOrNA(event.entryPrice)}</div>
        </div>
        <div>
          <div className="text-muted-foreground">TP / SL</div>
          <div className="font-medium break-words">
            {priceOrNA(event.takeProfit)} / {priceOrNA(event.stopLoss)}
          </div>
        </div>
        <div>
          <div className="text-muted-foreground">Notionnel</div>
          <div className="font-medium break-words">{usd(event.notionalUsd)}</div>
        </div>
        <div>
          <div className="text-muted-foreground">PnL net attendu</div>
          <div className="font-medium break-words">{usd(event.expectedNetPnlUsd)}</div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <span>{event.strategyId}</span>
        <span>· {ORDER_STAGE_LABELS[event.stage]}</span>
        {event.regime ? <span>· Régime {event.regime}</span> : null}
        {event.confidence !== null ? <span>· Confiance {Math.round(event.confidence)}</span> : null}
        <span>· ×{event.occurrenceCount}</span>
      </div>

      {event.rejectionReason ? (
        <p className="mt-2 rounded-lg bg-destructive/10 px-2 py-1.5 text-xs text-destructive break-words">
          {reasonLabel(event.rejectionReason)}
          {event.reasonDetail ? ` — ${event.reasonDetail}` : ""}
        </p>
      ) : null}

      <button
        onClick={() => setOpen((value) => !value)}
        className="mt-2 text-xs text-primary underline-offset-2 hover:underline"
      >
        {open ? "Masquer le détail" : "Voir le détail"}
      </button>

      {open ? (
        <TechnicalDetails label="Contexte technique">
          <div className="space-y-1 text-xs text-muted-foreground">
            <div>Première détection : {dateTime(event.firstSeenAt)}</div>
            <div>Dernière mise à jour : {dateTime(event.lastSeenAt)}</div>
            <div>Environnement : {event.environmentCode}</div>
            {event.cycleId ? <div>Cycle : {event.cycleId}</div> : null}
            <pre className="max-w-full overflow-x-auto rounded-lg bg-surface-2/60 p-2 text-[11px]">
              {JSON.stringify(event.payload ?? {}, null, 2)}
            </pre>
          </div>
        </TechnicalDetails>
      ) : null}
    </div>
  );
}

function SignauxPage() {
  const { data, isLoading } = useOrderEventFeed(undefined, 300);
  const [status, setStatus] = useState<OrderEventStatus | "all">("all");
  const events = useMemo(() => data?.events ?? [], [data]);

  const counts = useMemo(() => {
    const map = new Map<OrderEventStatus, number>();
    for (const event of events) map.set(event.status, (map.get(event.status) ?? 0) + 1);
    return map;
  }, [events]);

  const visible = status === "all" ? events : events.filter((event) => event.status === status);

  return (
    <AppShell
      title="Signaux & opportunités"
      description="Tous les signaux du moteur, y compris simulés : détection, filtrage, rejet et exécution, avec le détail complet."
    >
      <CopilotOffers limit={12} />

      <Panel
        title="Filtre par statut"
        subtitle={`${events.length} signaux sur les dernières heures — ${visible.length} affichés.`}
      >
        <div className="flex max-w-full flex-wrap gap-2">
          {([["all", `Tous (${events.length})`]] as [OrderEventStatus | "all", string][])
            .concat(
              ORDER_EVENT_STATUSES.filter((code) => (counts.get(code) ?? 0) > 0).map((code) => [
                code,
                `${ORDER_STATUS_LABELS[code]} (${counts.get(code)})`,
              ]),
            )
            .map(([key, label]) => (
              <button
                key={key}
                onClick={() => setStatus(key)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  status === key ? "bg-primary text-primary-foreground" : "border border-border hover:bg-secondary"
                }`}
              >
                {label}
              </button>
            ))}
        </div>
      </Panel>

      {visible.length === 0 ? (
        <EmptyState
          title={isLoading ? "Lecture du flux de signaux…" : "Aucun signal à afficher"}
          description="Démarrez le moteur depuis le cockpit ou la page production ; les signaux simulés apparaissent également ici."
        />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {visible.map((event) => (
            <SignalDetailCard key={event.id} event={event} />
          ))}
        </div>
      )}
    </AppShell>
  );
}

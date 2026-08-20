import { Link } from "@tanstack/react-router";

import { useOrderEventFeed } from "./OrderEventFeed";
import { EmptyState, Panel, Pill } from "./primitives";
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TONES,
  reasonLabel,
  type OrderEventDto,
  type OrderEventStatus,
} from "@/lib/domain/order-events";
import { priceOrNA, relative, usd } from "@/lib/format";

const RUNNING: OrderEventStatus[] = ["submitted", "partially_filled"];
const DONE: OrderEventStatus[] = ["filled", "closed"];

function SignalRow({ event }: { event: OrderEventDto }) {
  return (
    <div className="max-w-full rounded-lg border border-border/60 bg-surface-2/50 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <Pill tone={ORDER_STATUS_TONES[event.status]}>{ORDER_STATUS_LABELS[event.status]}</Pill>
          <span className="truncate text-sm font-medium">{event.pair}</span>
          <Pill tone={event.side === "long" ? "success" : "danger"}>{event.side === "long" ? "LONG" : "SHORT"}</Pill>
          {event.simulated ? <Pill tone="info">Simulé</Pill> : null}
        </span>
        <span className="text-xs text-muted-foreground">{relative(event.lastSeenAt)}</span>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-[11px] text-muted-foreground sm:grid-cols-4">
        <div>Entrée {priceOrNA(event.entryPrice)}</div>
        <div>
          TP/SL {priceOrNA(event.takeProfit)} / {priceOrNA(event.stopLoss)}
        </div>
        <div>Notionnel {usd(event.notionalUsd)}</div>
        <div>PnL att. {usd(event.expectedNetPnlUsd)}</div>
      </div>
      <div className="mt-1 truncate text-[11px] text-muted-foreground">
        {event.strategyId}
        {event.rejectionReason ? ` · ${reasonLabel(event.rejectionReason)}` : ""}
      </div>
    </div>
  );
}

/** Détail des signaux du cockpit : en cours, terminés et 6 derniers tous statuts. */
export function SignalDigest() {
  const { data, isLoading } = useOrderEventFeed(undefined, 200);
  const events = data?.events ?? [];
  const running = events.filter((event) => RUNNING.includes(event.status));
  const done = events.filter((event) => DONE.includes(event.status)).slice(0, 3);
  const latest = events.slice(0, 6);

  return (
    <div className="space-y-4">
      {running.length > 0 ? (
        <Panel title="En cours" subtitle="Ordres envoyés ou partiellement exécutés, en attente de clôture.">
          <div className="space-y-2">
            {running.map((event) => (
              <SignalRow key={event.id} event={event} />
            ))}
          </div>
        </Panel>
      ) : null}

      {done.length > 0 ? (
        <Panel title="Terminé" subtitle="Les 3 derniers ordres exécutés ou clôturés.">
          <div className="space-y-2">
            {done.map((event) => (
              <SignalRow key={event.id} event={event} />
            ))}
          </div>
        </Panel>
      ) : null}

      <Panel title="6 derniers signaux" subtitle="Tous statuts confondus, simulés inclus.">
        <div className="space-y-2">
          {latest.map((event) => (
            <SignalRow key={event.id} event={event} />
          ))}
          {latest.length === 0 ? (
            <EmptyState
              title={isLoading ? "Lecture du flux…" : "Aucun signal pour le moment"}
              description="Les signaux apparaîtront dès que le moteur détectera des opportunités."
            />
          ) : null}
        </div>
        <Link to="/signaux" className="mt-3 inline-block text-xs text-primary hover:underline">
          Voir tous les signaux
        </Link>
      </Panel>
    </div>
  );
}

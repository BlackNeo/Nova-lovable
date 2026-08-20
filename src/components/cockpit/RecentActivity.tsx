import { Link } from "@tanstack/react-router";
import { AlertTriangle, Radio } from "lucide-react";

import { useOrderEventFeed } from "./OrderEventFeed";
import { EmptyState, Panel, Pill } from "./primitives";
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TONES,
  computeCounters,
  reasonLabel,
  type OrderEventStatus,
} from "@/lib/domain/order-events";
import { relative } from "@/lib/format";

const HIDDEN_STATUSES: OrderEventStatus[] = ["detected", "filtered"];

function Mini({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-lg bg-surface-2/60 px-2 py-3">
      <div className={`text-xl font-semibold ${tone}`}>{value}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}

/**
 * Activité récente réelle : lue directement dans le flux unique
 * `order_events` (détections, filtres, rejets, exécutions), rafraîchie en
 * continu y compris quand l'onglet est en arrière-plan.
 */
export function RecentActivity() {
  const { data, isLoading } = useOrderEventFeed(undefined, 40);
  const events = (data?.events ?? []).filter((event) => !HIDDEN_STATUSES.includes(event.status));
  const counters = computeCounters(events);
  const topReason = counters.byReason[0];

  return (
    <Panel
      title="Activité récente"
      subtitle="Flux temps réel du moteur : opportunités qualifiées, blocages et exécutions."
      action={
        <Pill tone="info" className="gap-1.5">
          <Radio className="size-3.5 animate-pulse" /> Live
        </Pill>
      }
    >
      <div className="grid grid-cols-3 gap-2 text-center">
        <Mini label="Qualifiés" value={events.length} tone="text-primary" />
        <Mini label="Bloqués" value={counters.nonExecuted} tone="text-destructive" />
        <Mini label="Exécutés" value={counters.executed} tone="text-success" />
      </div>

      <div className="mt-4 space-y-2">
        {events.slice(0, 5).map((event) => (
          <div
            key={event.id}
            className="flex max-w-full flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2/60 px-3 py-2 text-sm"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Pill tone={ORDER_STATUS_TONES[event.status]}>{ORDER_STATUS_LABELS[event.status]}</Pill>
              <span className="truncate font-medium">{event.pair}</span>
              <span className="truncate text-xs text-muted-foreground">{event.strategyId}</span>
            </span>
            <span className="text-right text-xs text-muted-foreground">
              {event.rejectionReason ? reasonLabel(event.rejectionReason) : relative(event.lastSeenAt)}
            </span>
          </div>
        ))}
        {events.length === 0 ? (
          <EmptyState
            title={isLoading ? "Lecture du flux…" : "Aucune activité récente"}
            description="Les opportunités filtrées en amont sont masquées. Seuls les ordres qualifiés, rejetés et exécutés apparaissent ici."
          />
        ) : null}
      </div>

      {topReason ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <AlertTriangle className="size-3.5 shrink-0" /> Blocage le plus fréquent : {topReason.label} ({topReason.count})
        </p>
      ) : null}

      <Link to="/logs" className="mt-3 inline-block text-xs text-primary hover:underline">
        Voir tout le journal des signaux
      </Link>
    </Panel>
  );
}

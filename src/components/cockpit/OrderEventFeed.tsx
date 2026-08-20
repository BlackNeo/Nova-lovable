import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { EmptyState, Panel, Pill } from "@/components/cockpit/primitives";
import {
  ENGINE_PHASES,
  ENGINE_PHASE_HINTS,
  ENGINE_PHASE_LABELS,
  ORDER_EVENT_STAGES,
  ORDER_EVENT_STATUSES,
  ORDER_STAGE_LABELS,
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TONES,
  computeCounters,
  countByPhase,
  orderEventsToCsv,
  orderEventsToJson,
  reasonLabel,
  type HealthRow,
  type OrderEventDto,
  type OrderEventStatus,
  type RejectionReasonCode,
} from "@/lib/domain/order-events";
import { dateTime, price as fmtPrice } from "@/lib/format";
import { getOrderEvents, purgeOrderEvents } from "@/lib/order-events.functions";

export function useOrderEventFeed(statuses?: OrderEventStatus[], limit = 300) {
  const fetchEvents = useServerFn(getOrderEvents);
  return useQuery({
    queryKey: ["order-events", statuses?.join(",") ?? "all", limit],
    queryFn: () => fetchEvents({ data: { ...(statuses ? { statuses } : {}), limit } }),
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
    staleTime: 0,
  });
}

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function OrderEventExport({ events, name }: { events: readonly OrderEventDto[]; name: string }) {
  const rejects = events.filter((event) => event.status === "rejected" || event.status === "filtered");
  return (
    <div className="flex max-w-full flex-wrap items-center gap-2">
      <button
        onClick={() => download(`${name}.csv`, orderEventsToCsv(events), "text/csv;charset=utf-8")}
        className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary"
      >
        <Download className="size-3.5" /> CSV signaux
      </button>
      <button
        onClick={() => download(`${name}-rejets.csv`, orderEventsToCsv(rejects), "text/csv;charset=utf-8")}
        className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary"
      >
        <Download className="size-3.5" /> CSV rejets ({rejects.length})
      </button>
      <button
        onClick={() => download(`${name}.json`, orderEventsToJson(events), "application/json")}
        className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary"
      >
        <Download className="size-3.5" /> JSON
      </button>
    </div>
  );
}

export function OrderEventTable({ events }: { events: readonly OrderEventDto[] }) {
  if (events.length === 0) {
    return (
      <EmptyState
        title="Aucun événement d'ordre"
        description="Dès qu'une opportunité est détectée, filtrée ou exécutée, elle apparaît ici."
      />
    );
  }
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full min-w-160 table-fixed text-left text-sm">
        <thead className="text-xs uppercase text-muted-foreground">
          <tr>
            <th className="pb-2">Horodatage</th>
            <th className="pb-2">Paire</th>
            <th className="pb-2">Stratégie</th>
            <th className="pb-2">Sens</th>
            <th className="pb-2">Statut</th>
            <th className="pb-2">Raison</th>
            <th className="pb-2">Mesuré vs limite</th>
            <th className="pb-2">Entrée</th>
            <th className="pb-2">TP / SL</th>
            <th className="pb-2 text-right">Notionnel</th>
            <th className="pb-2 text-right">Occ.</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={event.id} className="border-t border-border/60 align-top">
              <td className="py-2 pr-2 text-xs break-words text-muted-foreground">{dateTime(event.lastSeenAt)}</td>
              <td className="py-2 pr-2 font-medium break-words">{event.pair}</td>
              <td className="py-2 pr-2 text-xs break-words">{event.strategyId}</td>
              <td className="py-2">
                <Pill tone={event.side === "long" ? "success" : "danger"}>
                  {event.side === "long" ? "LONG" : "SHORT"}
                </Pill>
              </td>
              <td className="py-2">
                <Pill tone={ORDER_STATUS_TONES[event.status]}>{ORDER_STATUS_LABELS[event.status]}</Pill>
                <div className="mt-1 text-[10px] uppercase text-muted-foreground">{ORDER_STAGE_LABELS[event.stage]}</div>
              </td>
              <td className="py-2 pr-2 text-xs">
                {event.rejectionReason ? (
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] break-words text-warning">{event.rejectionReason}</div>
                    <div className="break-words text-muted-foreground">
                      {event.reasonDetail ?? reasonLabel(event.rejectionReason)}
                    </div>
                  </div>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              <td className="py-2 pr-2 text-[11px] break-words text-muted-foreground">
                <MeasuredCell event={event} />
              </td>
              <td className="py-2 tabular-nums text-xs">{event.entryPrice ? fmtPrice(event.entryPrice) : "—"}</td>
              <td className="py-2 tabular-nums text-xs">
                {event.takeProfit && event.stopLoss ? `${fmtPrice(event.takeProfit)} / ${fmtPrice(event.stopLoss)}` : "—"}
              </td>
              <td className="py-2 text-right tabular-nums text-xs">
                {event.notionalUsd !== null ? `${event.notionalUsd.toFixed(2)} $` : "—"}
              </td>
              <td className="py-2 text-right tabular-nums text-xs">{event.occurrenceCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Vue unique des événements d'ordres, réutilisée par le cockpit, les logs et
 * l'historique : mêmes données, mêmes compteurs, mêmes raisons.
 */
export function OrderEventFeedPanel({
  title = "Pipeline des ordres",
  subtitle = "Tous les ordres détectés, filtrés, rejetés, ignorés et exécutés, avec la raison exacte.",
  defaultStatuses,
  excludeStatuses,
  exportName = "ordres-filtres",
}: {
  title?: string;
  subtitle?: string;
  defaultStatuses?: OrderEventStatus[];
  excludeStatuses?: OrderEventStatus[];
  exportName?: string;
}) {
  const { data } = useOrderEventFeed(undefined, 500);
  const queryClient = useQueryClient();
  const purge = useServerFn(purgeOrderEvents);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<OrderEventStatus | "all" | "non_executed">(
    defaultStatuses?.length === 1 ? defaultStatuses[0]! : "all",
  );
  const [reason, setReason] = useState("all");
  const [pairFilter, setPairFilter] = useState("all");
  const [strategyFilter, setStrategyFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);

  const events = useMemo(() => {
    const list = data?.events ?? [];
    return excludeStatuses ? list.filter((event) => !excludeStatuses.includes(event.status)) : list;
  }, [data, excludeStatuses]);
  const filtered = useMemo(
    () => {
      const needle = search.trim().toLowerCase();
      return events.filter((event) => {
        const statusOk =
          status === "all"
            ? true
            : status === "non_executed"
              ? ["detected", "filtered", "rejected", "ignored", "cancelled"].includes(event.status)
              : event.status === status;
        const reasonOk = reason === "all" || event.rejectionReason === reason;
        const pairOk = pairFilter === "all" || event.pair === pairFilter;
        const strategyOk = strategyFilter === "all" || event.strategyId === strategyFilter;
        const searchOk =
          needle === "" ||
          [event.pair, event.strategyId, event.status, event.rejectionReason ?? "", event.reasonDetail ?? ""]
            .join(" ")
            .toLowerCase()
            .includes(needle);
        return statusOk && reasonOk && pairOk && strategyOk && searchOk;
      });
    },
    [events, status, reason, pairFilter, strategyFilter, search],
  );
  const counters = useMemo(() => computeCounters(filtered), [filtered]);
  const phaseCounts = useMemo(() => countByPhase(filtered), [filtered]);
  const reasons = useMemo(
    () => [...new Set(events.map((e) => e.rejectionReason).filter((r): r is RejectionReasonCode => !!r))].sort(),
    [events],
  );
  const pairs = useMemo(() => [...new Set(events.map((e) => e.pair))].sort(), [events]);
  const strategies = useMemo(() => [...new Set(events.map((e) => e.strategyId))].sort(), [events]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(currentPage * pageSize, currentPage * pageSize + pageSize);

  useEffect(() => {
    setPage(0);
  }, [status, reason, pairFilter, strategyFilter, search, pageSize]);

  async function runPurge(scope: "filtered" | "all") {
    const label =
      scope === "all"
        ? "Supprimer TOUS les logs de signaux ?"
        : `Supprimer les ${filtered.length} log(s) actuellement filtrés ?`;
    if (!window.confirm(label)) return;
    setBusy(true);
    try {
      await purge({ data: scope === "all" ? {} : { ids: filtered.map((event) => event.id) } });
      await queryClient.invalidateQueries({ queryKey: ["order-events"] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title={title}
      subtitle={subtitle}
      action={<OrderEventExport events={filtered} name={exportName} />}
    >
      <div className="mb-3 flex max-w-full flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filtre rapide (paire, stratégie, raison…)"
          className="min-w-40 flex-1 rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs outline-none focus:ring-2 focus:ring-ring"
        />
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as OrderEventStatus | "all" | "non_executed")}
          className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs"
        >
          <option value="all">Tous les statuts</option>
          <option value="non_executed">Non exécutés / filtrés</option>
          {(Object.keys(ORDER_STATUS_LABELS) as OrderEventStatus[]).map((key) => (
            <option key={key} value={key}>
              {ORDER_STATUS_LABELS[key]}
            </option>
          ))}
        </select>
        <select
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs"
        >
          <option value="all">Toutes les raisons</option>
          {reasons.map((code) => (
            <option key={code} value={code}>
              {code} — {reasonLabel(code)}
            </option>
          ))}
        </select>
        <select
          value={pairFilter}
          onChange={(e) => setPairFilter(e.target.value)}
          className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs"
        >
          <option value="all">Toutes les paires</option>
          {pairs.map((pair) => (
            <option key={pair} value={pair}>
              {pair}
            </option>
          ))}
        </select>
        <select
          value={strategyFilter}
          onChange={(e) => setStrategyFilter(e.target.value)}
          className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs"
        >
          <option value="all">Toutes les stratégies</option>
          {strategies.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
        <Pill tone="neutral">{counters.total} événement(s)</Pill>
        <Pill tone="warning">{counters.nonExecuted} non exécuté(s)</Pill>
        <Pill tone="success">{counters.executed} exécuté(s)</Pill>
        <button
          onClick={() => void runPurge("filtered")}
          disabled={busy || filtered.length === 0}
          className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-40"
        >
          <Trash2 className="size-3.5" /> Supprimer la sélection
        </button>
        <button
          onClick={() => void runPurge("all")}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-full border border-destructive/40 px-3 py-1.5 text-xs text-destructive hover:bg-destructive/10 disabled:opacity-40"
        >
          <Trash2 className="size-3.5" /> Tout supprimer
        </button>
      </div>

      {/* Compteurs exhaustifs : chaque statut et chaque étape du pipeline. */}
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {ENGINE_PHASES.map((phase) => (
          <div key={phase} className="rounded-lg border border-border/60 bg-surface-2/50 px-3 py-2" title={ENGINE_PHASE_HINTS[phase]}>
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{ENGINE_PHASE_LABELS[phase]}</div>
            <div className="tabular-nums text-lg font-semibold">{phaseCounts[phase]}</div>
          </div>
        ))}
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {ORDER_EVENT_STATUSES.map((key) => (
          <div key={key} className="rounded-lg border border-border/60 bg-surface-2/50 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{ORDER_STATUS_LABELS[key]}</div>
            <div className="tabular-nums text-lg font-semibold">{counters.byStatus[key] ?? 0}</div>
          </div>
        ))}
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {ORDER_EVENT_STAGES.map((stage) => (
          <div key={stage} className="rounded-lg border border-border/60 bg-surface-2/50 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{ORDER_STAGE_LABELS[stage]}</div>
            <div className="tabular-nums text-lg font-semibold">{counters.byStage[stage] ?? 0}</div>
          </div>
        ))}
      </div>

      <div className="mb-3 grid gap-3 md:grid-cols-3">
        <HealthList title="Santé par paire" rows={counters.byPair} />
        <HealthList title="Santé par stratégie" rows={counters.byStrategy} />
        <CounterList
          title="Par raison de rejet"
          rows={counters.byReason.map((r) => ({ key: `${r.code} — ${reasonLabel(r.code)}`, count: r.count }))}
        />
      </div>
      <OrderEventTable events={pageRows} />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {filtered.length} log(s) · page {currentPage + 1} / {pageCount}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs"
          >
            {[10, 25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size} / page
              </option>
            ))}
          </select>
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={currentPage === 0}
            className="rounded-full border border-border px-3 py-1.5 disabled:opacity-40"
          >
            Précédent
          </button>
          <button
            onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            disabled={currentPage >= pageCount - 1}
            className="rounded-full border border-border px-3 py-1.5 disabled:opacity-40"
          >
            Suivant
          </button>
        </div>
      </div>
    </Panel>
  );
}

function aggregate(events: readonly OrderEventDto[], key: (event: OrderEventDto) => string) {
  const map = new Map<string, number>();
  for (const event of events) map.set(key(event), (map.get(key(event)) ?? 0) + Math.max(1, event.occurrenceCount));
  return [...map.entries()].map(([k, count]) => ({ key: k, count })).sort((a, b) => b.count - a.count);
}

/** Paires "valeur mesurée / limite configurée" extraites du payload d'événement. */
const MEASURE_PAIRS: { label: string; value: string; limit: string; unit?: string }[] = [
  { label: "Vol. 1m", value: "quoteVolume1mUsd", limit: "minQuoteVolume1mUsd", unit: " $" },
  { label: "Vol. 5m", value: "quoteVolume5mUsd", limit: "minQuoteVolume5mUsd", unit: " $" },
  { label: "Vol. rel.", value: "relativeVolume", limit: "minRelativeVolume" },
  { label: "Profondeur bid", value: "bidDepthUsd", limit: "minBidAskDepthUsd", unit: " $" },
  { label: "Spread", value: "spreadPercent", limit: "maxSpreadPct", unit: " %" },
];

function MeasuredCell({ event }: { event: OrderEventDto }) {
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const num = (key: string) => (typeof payload[key] === "number" ? (payload[key] as number) : null);
  const rows = MEASURE_PAIRS.filter((m) => num(m.value) !== null && num(m.limit) !== null);
  const free = num("freeBalanceUsd");
  const enabled = num("enabledBalanceUsd");
  const requested = num("requestedNotionalUsd");
  const sent = num("sentNotionalUsd");
  if (rows.length === 0 && free === null) return <span>—</span>;
  return (
    <div className="space-y-0.5">
      {rows.map((m) => (
        <div key={m.label} className="break-words">
          {m.label} : <span className="tabular-nums text-foreground">{num(m.value)!.toLocaleString("fr-FR")}</span> /{" "}
          <span className="tabular-nums">
            {num(m.limit)!.toLocaleString("fr-FR")}
            {m.unit ?? ""}
          </span>
        </div>
      ))}
      {free !== null && (
        <div className="break-words">
          Solde libre {free.toFixed(2)} $ · activé {enabled?.toFixed(2) ?? "—"} $ · demandé {requested?.toFixed(2) ?? "—"} $ ·
          envoyé {sent?.toFixed(2) ?? "—"} $
        </div>
      )}
      {typeof payload["adjustments"] === "string" && (
        <div className="break-words text-warning">{payload["adjustments"] as string}</div>
      )}
    </div>
  );
}

function HealthList({ title, rows }: { title: string; rows: readonly HealthRow[] }) {
  return (
    <div className="rounded-xl border border-border/60 bg-surface-2/50 p-3">
      <div className="mb-2 text-[11px] uppercase tracking-wide text-muted-foreground">{title}</div>
      {rows.length === 0 ? (
        <div className="text-xs text-muted-foreground">Aucune donnée</div>
      ) : (
        <ul className="space-y-1.5 text-xs">
          {rows.slice(0, 8).map((row) => (
            <li key={row.key} className="space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{row.key}</span>
                <Pill tone={row.healthScore >= 0.2 ? "success" : row.healthScore > 0 ? "warning" : "danger"}>
                  {Math.round(row.healthScore * 100)} %
                </Pill>
              </div>
              <div className="text-[11px] text-muted-foreground">
                {row.total} év. · {row.detected} détectés · {row.blocked} bloqués · {row.executed} exécutés
                {row.topReason ? ` · ${row.topReason}` : ""}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CounterList({ title, rows }: { title: string; rows: { key: string; count: number }[] }) {
  return (
    <div className="rounded-xl border border-border/60 bg-surface-2/50 p-3">
      <div className="mb-2 text-[11px] uppercase tracking-wide text-muted-foreground">{title}</div>
      {rows.length === 0 ? (
        <div className="text-xs text-muted-foreground">Aucune donnée</div>
      ) : (
        <ul className="space-y-1 text-xs">
          {rows.slice(0, 8).map((row) => (
            <li key={row.key} className="flex items-center justify-between gap-2">
              <span className="truncate">{row.key}</span>
              <span className="tabular-nums text-muted-foreground">{row.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
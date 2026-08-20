import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Filter, RotateCcw, ShieldAlert } from "lucide-react";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { AppShell } from "@/components/cockpit/AppShell";
import { EmptyState, Panel, Pill, StatCard } from "@/components/cockpit/primitives";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DOMINANT_BLOCK_THRESHOLD, type MatrixCell, type ReasonRow } from "@/lib/domain/rejection-analytics";
import { getRejectionAnalytics } from "@/lib/rejection-analytics.functions";
import { relative } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/rejets")({
  head: () => ({
    meta: [
      { title: "Rejets & filtrage — Nova Cockpit" },
      {
        name: "description",
        content:
          "Analyse des raisons de rejet par paire et stratégie : volume, RSI, profitabilité, avec part des signaux filtrés.",
      },
      { property: "og:title", content: "Rejets & filtrage — Nova Cockpit" },
      {
        property: "og:description",
        content: "Quels blocks filtrent le plus de signaux, par paire et par stratégie.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): RejectionSearch => ({
    hours: Number(search["hours"]) > 0 ? Number(search["hours"]) : 168,
    pair: typeof search["pair"] === "string" && search["pair"] ? String(search["pair"]) : undefined,
    strategy: typeof search["strategy"] === "string" && search["strategy"] ? String(search["strategy"]) : undefined,
    environment:
      typeof search["environment"] === "string" && search["environment"] ? String(search["environment"]) : undefined,
    provider: typeof search["provider"] === "string" && search["provider"] ? String(search["provider"]) : undefined,
  }),
  component: RejectionsPage,
});

const PERIODS: { value: number; label: string }[] = [
  { value: 24, label: "24 heures" },
  { value: 72, label: "3 jours" },
  { value: 168, label: "7 jours" },
  { value: 720, label: "30 jours" },
];

const ALL = "__all__";

type RejectionSearch = {
  hours: number;
  pair: string | undefined;
  strategy: string | undefined;
  environment: string | undefined;
  provider: string | undefined;
};

function pct(value: number): string {
  return `${(value * 100).toFixed(1)} %`;
}

function rateTone(rate: number): "success" | "warning" | "danger" {
  if (rate >= 0.75) return "danger";
  if (rate >= 0.4) return "warning";
  return "success";
}

/** Fond de cellule proportionnel au taux de rejet (heatmap tabulaire). */
function heatStyle(rate: number): { backgroundColor: string } {
  return { backgroundColor: `color-mix(in oklab, var(--destructive) ${Math.round(rate * 70)}%, transparent)` };
}

function FilterSelect({
  label,
  value,
  options,
  placeholder,
  disabled,
  onChange,
}: {
  label: string;
  value: string | undefined;
  options: string[];
  placeholder: string;
  disabled?: boolean;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <label className="flex min-w-[9rem] flex-1 flex-col gap-1">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <Select
        value={value ?? ALL}
        disabled={disabled ?? false}
        onValueChange={(next) => onChange(next === ALL ? undefined : next)}
      >
        <SelectTrigger>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{placeholder}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

function ReasonChart({ rows }: { rows: { label: string; count: number; dominant: boolean }[] }) {
  return (
    <ResponsiveContainer width="100%" height={Math.max(180, rows.length * 34)}>
      <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }}>
        <XAxis type="number" tick={{ fontSize: 11 }} stroke="currentColor" className="text-muted-foreground" />
        <YAxis
          type="category"
          dataKey="label"
          width={170}
          tick={{ fontSize: 11 }}
          stroke="currentColor"
          className="text-muted-foreground"
        />
        <Tooltip
          cursor={{ fill: "color-mix(in oklab, var(--foreground) 8%, transparent)" }}
          contentStyle={{
            background: "var(--card)",
            border: "1px solid var(--border)",
            borderRadius: "0.5rem",
            fontSize: "0.75rem",
          }}
          formatter={(value: number) => [`${value} signaux`, "Occurrences"]}
        />
        <Bar dataKey="count" radius={[0, 4, 4, 0]}>
          {rows.map((row) => (
            <Cell key={row.label} fill={row.dominant ? "var(--destructive)" : "var(--primary)"} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function RowsTable({ rows, dominant }: { rows: ReasonRow[]; dominant: Set<string> }) {
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full min-w-[42rem] text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
            <th className="py-2 pr-3 font-medium">Paire</th>
            <th className="py-2 pr-3 font-medium">Stratégie</th>
            <th className="py-2 pr-3 font-medium">Raison de rejet</th>
            <th className="py-2 pr-3 text-right font-medium">Count</th>
            <th className="py-2 pr-3 text-right font-medium">% des signaux</th>
            <th className="py-2 text-right font-medium">Dernier</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.pair}|${row.strategy}|${row.reason}`} className="border-b border-border/50 last:border-0">
              <td className="py-2 pr-3 font-medium">{row.pair}</td>
              <td className="py-2 pr-3 text-muted-foreground">{row.strategy}</td>
              <td className="py-2 pr-3">
                <span className="flex flex-wrap items-center gap-2">
                  <span>{row.label}</span>
                  {dominant.has(row.reason) ? <Pill tone="danger">bloc dominant</Pill> : null}
                </span>
                <span className="text-xs text-muted-foreground">{row.reason}</span>
              </td>
              <td className="py-2 pr-3 text-right tabular-nums">{row.count}</td>
              <td className="py-2 pr-3 text-right tabular-nums">
                <Pill tone={rateTone(row.pctOfSignals)}>{pct(row.pctOfSignals)}</Pill>
              </td>
              <td className="py-2 text-right text-xs text-muted-foreground">{relative(row.lastSeenAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Matrix({ cells }: { cells: MatrixCell[] }) {
  const pairs = [...new Set(cells.map((cell) => cell.pair))].sort();
  const strategies = [...new Set(cells.map((cell) => cell.strategy))].sort();
  const byKey = new Map(cells.map((cell) => [`${cell.pair}|${cell.strategy}`, cell]));
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full min-w-[36rem] border-separate border-spacing-1 text-sm">
        <thead>
          <tr className="text-xs uppercase tracking-wide text-muted-foreground">
            <th className="px-2 py-1 text-left font-medium">Paire</th>
            {strategies.map((strategy) => (
              <th key={strategy} className="px-2 py-1 text-center font-medium">
                {strategy}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {pairs.map((pair) => (
            <tr key={pair}>
              <td className="px-2 py-1 font-medium">{pair}</td>
              {strategies.map((strategy) => {
                const cell = byKey.get(`${pair}|${strategy}`);
                if (!cell) {
                  return (
                    <td key={strategy} className="rounded-md px-2 py-2 text-center text-xs text-muted-foreground">
                      —
                    </td>
                  );
                }
                return (
                  <td
                    key={strategy}
                    className="rounded-md px-2 py-2 text-center"
                    style={heatStyle(cell.rejectionRate)}
                    title={`${cell.rejected}/${cell.signals} signaux rejetés${
                      cell.topReasonLabel ? ` · ${cell.topReasonLabel}` : ""
                    }`}
                  >
                    <span className="block text-sm font-semibold tabular-nums">{pct(cell.rejectionRate)}</span>
                    <span className="block text-[0.65rem] text-muted-foreground">
                      {cell.topReason ?? "aucun rejet"}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RejectionsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const fetchAnalytics = useServerFn(getRejectionAnalytics);

  const { data, isPending, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["rejection-analytics", search.hours, search.pair, search.strategy, search.environment, search.provider],
    queryFn: () =>
      fetchAnalytics({
        data: {
          sinceHours: search.hours,
          ...(search.pair ? { pair: search.pair } : {}),
          ...(search.strategy ? { strategy: search.strategy } : {}),
          ...(search.environment ? { environment: search.environment } : {}),
          ...(search.provider ? { provider: search.provider } : {}),
        },
      }),
    refetchInterval: 60_000,
  });

  const setFilter = (key: "pair" | "strategy" | "environment" | "provider", value: string | undefined) => {
    void navigate({ search: (prev: RejectionSearch) => ({ ...prev, [key]: value }) });
  };

  const analytics = data?.analytics;
  const facets = data?.facets;
  const dominant = new Set((analytics?.dominantReasons ?? []).map((entry) => entry.reason));

  return (
    <AppShell
      title="Rejets & filtrage"
      description="Quels blocks stoppent les signaux, par paire et par stratégie. Vue en lecture seule : aucun réglage moteur n'est modifié ici."
    >
      <div className="space-y-4">
        <Panel
          title="Filtres"
          subtitle={
            data
              ? `${analytics?.totalEvents ?? 0} événements journalisés · dernière activité ${
                  analytics?.lastSeenAt ? relative(analytics.lastSeenAt) : "—"
                }`
              : "Sélection de la fenêtre d'analyse"
          }
          action={
            <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
              <RotateCcw className="mr-2 size-4" />
              Rafraîchir
            </Button>
          }
        >
          <div className="flex flex-wrap gap-3">
            <label className="flex min-w-[9rem] flex-1 flex-col gap-1">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Période</span>
              <Select
                value={String(search.hours)}
                onValueChange={(next) =>
                  void navigate({ search: (prev: RejectionSearch) => ({ ...prev, hours: Number(next) }) })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PERIODS.map((period) => (
                    <SelectItem key={period.value} value={String(period.value)}>
                      {period.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <FilterSelect
              label="Paire"
              value={search.pair}
              options={facets?.pairs ?? []}
              placeholder="Toutes les paires"
              onChange={(value) => setFilter("pair", value)}
            />
            <FilterSelect
              label="Stratégie"
              value={search.strategy}
              options={facets?.strategies ?? []}
              placeholder="Toutes les stratégies"
              onChange={(value) => setFilter("strategy", value)}
            />
            <FilterSelect
              label="Environnement"
              value={search.environment}
              options={facets?.environments ?? []}
              placeholder="Tous les environnements"
              onChange={(value) => setFilter("environment", value)}
            />
            <FilterSelect
              label="Provider"
              value={search.provider}
              options={facets?.providers ?? []}
              placeholder={data?.providerUnavailable ? "Non journalisé" : "Tous les providers"}
              disabled={data?.providerUnavailable ?? true}
              onChange={(value) => setFilter("provider", value)}
            />
          </div>
          {data?.providerUnavailable ? (
            <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Filter className="size-3.5" />
              Aucun provider n'est encore journalisé sur ces décisions : le filtre s'activera dès que les logs porteront
              la source de données.
            </p>
          ) : null}
        </Panel>

        {isError ? (
          <Panel title="Analyse indisponible">
            <div className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-6 text-center">
              <p className="font-medium">Impossible de charger les rejets</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {error instanceof Error ? error.message : "Erreur inconnue"}
              </p>
              <Button className="mt-4" variant="outline" size="sm" onClick={() => void refetch()}>
                Réessayer
              </Button>
            </div>
          </Panel>
        ) : isPending ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={index} className="h-24 rounded-xl" />
              ))}
            </div>
            <Skeleton className="h-64 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        ) : !analytics || analytics.totalSignals === 0 ? (
          <Panel title="Rejets">
            <EmptyState
              title="Aucun signal sur cette sélection"
              description="Aucun événement journalisé ne correspond aux filtres choisis. Élargissez la période ou retirez un filtre."
            />
          </Panel>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <StatCard
                label="Signaux analysés"
                value={analytics.totalSignals}
                hint={`${analytics.totalEvents} événements · ${pct(analytics.rejectionRate)} rejetés`}
              />
              <StatCard
                label="% hard_reject"
                value={pct(analytics.outcomeShares.hard_reject)}
                hint={`${analytics.outcomeCounts.hard_reject} signaux`}
                tone={analytics.outcomeShares.hard_reject >= 0.5 ? "danger" : "neutral"}
              />
              <StatCard
                label="% soft_pass_reject"
                value={pct(analytics.outcomeShares.soft_pass_reject)}
                hint={`${analytics.outcomeCounts.soft_pass_reject} signaux`}
                tone="warning"
              />
              <StatCard
                label="% offer"
                value={pct(analytics.outcomeShares.offer)}
                hint={`${analytics.outcomeCounts.offer} recommandations`}
                tone="success"
              />
              <StatCard
                label="Raison dominante"
                value={analytics.topReason ? pct(analytics.topReason.pctOfSignals) : "—"}
                hint={analytics.topReason ? analytics.topReason.label : "Aucun rejet"}
                tone={analytics.topReason?.dominant ? "danger" : "neutral"}
                icon={<ShieldAlert className="size-4" />}
              />
            </div>

            {analytics.outcomeCoverage < 1 ? (
              <p className="text-xs text-muted-foreground">
                {pct(1 - analytics.outcomeCoverage)} des signaux ne portent pas encore de décision Co-pilot
                journalisée ({analytics.outcomeCounts.unclassified} signaux non classés). Ils sont exclus des trois
                pourcentages ci-dessus plutôt que comptés comme rejets.
              </p>
            ) : null}

            {analytics.dominantReasons.length > 0 ? (
              <Panel
                title="Blocks trop agressifs"
                subtitle={`Au-delà de ${Math.round(DOMINANT_BLOCK_THRESHOLD * 100)} % des signaux stoppés, un block mérite d'être réexaminé.`}
              >
                <div className="space-y-2">
                  {analytics.dominantReasons.map((entry) => (
                    <div
                      key={entry.reason}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2"
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <AlertTriangle className="size-4 text-destructive" />
                        {entry.label}
                        <span className="text-xs text-muted-foreground">{entry.reason}</span>
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {entry.count} signaux · {entry.pairs.length} paire(s)
                      </span>
                      <Pill tone="danger">{pct(entry.pctOfSignals)} des signaux</Pill>
                    </div>
                  ))}
                </div>
              </Panel>
            ) : null}

            <Panel
              title="Raisons de rejet les plus fréquentes"
              subtitle="Occurrences cumulées sur la sélection ; en rouge, les blocks au-dessus du seuil de dominance."
            >
              {analytics.reasonTotals.length === 0 ? (
                <EmptyState title="Aucun rejet" description="Tous les signaux de la sélection ont passé les filtres." />
              ) : (
                <ReasonChart
                  rows={analytics.reasonTotals.slice(0, 10).map((entry) => ({
                    label: entry.label,
                    count: entry.count,
                    dominant: entry.dominant,
                  }))}
                />
              )}
            </Panel>

            <Panel
              title="Détail paire × stratégie × raison"
              subtitle="Le pourcentage est calculé sur l'ensemble des signaux de la sélection."
            >
              {analytics.rows.length === 0 ? (
                <EmptyState title="Aucun rejet détaillé" description="Aucune raison de rejet sur cette sélection." />
              ) : (
                <RowsTable rows={analytics.rows} dominant={dominant} />
              )}
            </Panel>

            <Panel
              title="Taux de rejet par paire et stratégie"
              subtitle="Plus la case est rouge, plus la combinaison est filtrée. La légende indique le block dominant."
            >
              <Matrix cells={analytics.matrix} />
            </Panel>
          </>
        )}
      </div>
    </AppShell>
  );
}

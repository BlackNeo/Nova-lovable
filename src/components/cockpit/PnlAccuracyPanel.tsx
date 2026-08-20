import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, Target } from "lucide-react";

import { EmptyState, Panel, Pill, StatCard, TechnicalDetails } from "@/components/cockpit/primitives";
import { Button } from "@/components/ui/button";
import { telemetryRows, type TelemetryBucket } from "@/lib/domain/pnl-telemetry";
import { exportRows } from "@/lib/domain/store";
import { getPnlTelemetry } from "@/lib/pnl-telemetry.functions";
import { usd } from "@/lib/format";

function pct(value: number): string {
  return `${(value * 100).toFixed(0)} %`;
}

function BucketTable({ title, rows }: { title: string; rows: TelemetryBucket[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      <div className="space-y-1">
        {rows.slice(0, 6).map((row) => (
          <div key={row.key} className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2 text-sm">
            <span className="font-medium">{row.key}</span>
            <span className="text-muted-foreground">
              {row.trades} trades · attendu {usd(row.expectedUsd)} · réalisé {usd(row.realizedUsd)}
            </span>
            <Pill tone={row.biasUsd >= 0 ? "success" : "danger"}>
              {row.biasUsd >= 0 ? "+" : ""}
              {usd(row.biasUsd)}
            </Pill>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Télémétrie PnL : compare le gain net attendu au prétrade au gain réellement
 * constaté à la clôture. Lecture seule, aucun impact sur le moteur.
 */
export function PnlAccuracyPanel({ windowDays = 30 }: { windowDays?: number }) {
  const fetchTelemetry = useServerFn(getPnlTelemetry);
  const { data, isLoading } = useQuery({
    queryKey: ["pnl-telemetry", windowDays],
    queryFn: () => fetchTelemetry({ data: { windowDays } }),
    refetchInterval: 60_000,
  });

  const comparison = data?.comparison;

  return (
    <Panel
      title="Précision du PnL — attendu vs réalisé"
      subtitle={`Trades clôturés sur ${windowDays} jours. Un biais négatif signifie que le moteur sur-estime le gain.`}
      action={
        data && data.trades.length > 0 ? (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => exportRows(telemetryRows(data.trades), "csv", "telemetrie-pnl")}
          >
            <Download className="size-3.5" /> CSV
          </Button>
        ) : undefined
      }
    >
      {isLoading ? (
        <p className="text-sm text-muted-foreground">Chargement de la télémétrie…</p>
      ) : !comparison || comparison.comparable === 0 ? (
        <EmptyState
          title="Pas encore de trade comparable"
          description={
            comparison && comparison.missingExpected > 0
              ? `${comparison.missingExpected} trades clôturés n'ont pas de gain attendu journalisé (ouverts avant la mise en place de la traçabilité).`
              : "Dès qu'une position ouverte par le moteur sera clôturée, l'écart attendu/réalisé s'affichera ici."
          }
        />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Gain attendu" value={usd(comparison.totalExpectedUsd)} icon={<Target className="size-4" />} />
            <StatCard
              label="Gain réalisé"
              value={usd(comparison.totalRealizedUsd)}
              tone={comparison.totalRealizedUsd >= 0 ? "success" : "danger"}
            />
            <StatCard
              label="Biais"
              value={`${comparison.biasUsd >= 0 ? "+" : ""}${usd(comparison.biasUsd)}`}
              tone={comparison.biasUsd >= 0 ? "success" : "danger"}
              hint={comparison.realizationRatio === null ? undefined : `Taux de réalisation ${pct(comparison.realizationRatio)}`}
            />
            <StatCard
              label="Sur-estimations"
              value={pct(comparison.overEstimateRate)}
              hint={`Écart moyen ${usd(comparison.maeUsd)} · ${comparison.comparable} trades`}
            />
          </div>

          {comparison.missingExpected > 0 ? (
            <p className="text-xs text-muted-foreground">
              {comparison.missingExpected} trade(s) clôturé(s) sans gain attendu journalisé sont exclus des moyennes
              (couverture {pct(comparison.coverageRatio)}).
            </p>
          ) : null}

          <BucketTable title="Par paire" rows={comparison.byPair} />
          <BucketTable title="Par stratégie" rows={comparison.byStrategy} />
          <BucketTable title="Par régime" rows={comparison.byRegime} />

          <TechnicalDetails label="Pires écarts (JSON)">
            <pre className="overflow-x-auto text-xs">{JSON.stringify(comparison.worst, null, 2)}</pre>
          </TechnicalDetails>
        </div>
      )}
    </Panel>
  );
}
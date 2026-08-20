import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";

import { Panel, Pill } from "./primitives";
import { strategyLabel } from "@/lib/domain/strategies";
import { bootMarketData } from "@/lib/market.functions";

const regimeTone = { BULL_RUN: "success", BEAR_MARKET: "danger", NEUTRAL: "neutral" } as const;

/** Cartes marché live : prix, régime, biais, spread, volume et readiness par stratégie. */
export function LiveMarketGrid() {
  const boot = useServerFn(bootMarketData);
  const query = useQuery({
    queryKey: ["market-overview"],
    queryFn: () => boot({ data: {} }),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });

  const data = query.data;

  return (
    <Panel
      title="Marché live"
      subtitle="Prix, régime, spread et préparation des déclencheurs — cache marché backend, source unique."
      action={
        <div className="flex items-center gap-2">
          <Pill tone={data?.syncFresh ? "success" : "warning"} dot>
            {data?.syncFresh ? "Données synchronisées" : "En attente de synchro"}
          </Pill>
          <Link to="/marches" className="text-xs font-medium text-primary hover:underline">
            Courbes
          </Link>
        </div>
      }
    >
      {data?.error ? (
        <p className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{data.error}</p>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(data?.pairs ?? []).map((pair) => (
          <article key={pair.pair} className="rounded-lg border border-border bg-surface-2/40 p-3">
            <header className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">{pair.pair}</h3>
                <p className="font-mono text-xs text-muted-foreground">
                  {pair.lastPrice > 0 ? `${pair.lastPrice.toFixed(4)} USD` : "prix indisponible"}
                </p>
              </div>
              <Pill tone={regimeTone[pair.regime as keyof typeof regimeTone] ?? "neutral"}>{pair.regime}</Pill>
            </header>

            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <Item label="Biais" value={pair.constants?.trendBias15m ?? "—"} />
              <Item label="Spread" value={pair.constants ? `${pair.constants.currentSpreadPercent.toFixed(3)} %` : "—"} />
              <Item label="Volume 5m" value={pair.constants ? pair.constants.volumeFactor5m.toFixed(2) : "—"} />
              <Item
                label="Dernière bougie"
                value={pair.lastCandleAt ? new Date(pair.lastCandleAt).toLocaleTimeString("fr-FR") : "—"}
              />
            </dl>

            <ul className="mt-3 space-y-1">
              {pair.readiness.map((entry) => (
                <li key={entry.strategy} className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">{strategyLabel(entry.strategy)}</span>
                  <Pill tone={entry.finalReady ? "success" : "neutral"}>{entry.finalReady ? "prêt" : "attente"}</Pill>
                </li>
              ))}
            </ul>

            <p className="mt-2 text-[11px] text-muted-foreground">
              {pair.lastRejectionReason ? `Blocage : ${pair.lastRejectionReason}` : "Aucun blocage remonté."}
            </p>
          </article>
        ))}
      </div>

      {query.isLoading ? <p className="text-sm text-muted-foreground">Préchauffage des données marché…</p> : null}
    </Panel>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono tabular-nums">{value}</dd>
    </div>
  );
}

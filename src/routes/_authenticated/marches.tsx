import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, RefreshCw, X } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { CandlestickChart, OscillatorPanel } from "@/components/cockpit/CandlestickChart";
import { Panel, Pill, StatCard, TechnicalDetails } from "@/components/cockpit/primitives";
import { Button } from "@/components/ui/button";
import { CHART_TIMEFRAMES, type Timeframe } from "@/lib/domain/indicators";
import { TRACKED_PAIRS, strategyLabel } from "@/lib/domain/strategies";
import { getChartSnapshot } from "@/lib/market.functions";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/marches")({
  head: () => ({
    meta: [
      { title: "Courbes & bougies — Nova Cockpit" },
      {
        name: "description",
        content:
          "Bougies OHLCV Bitpanda, EMA, VWAP, RSI, ATR, carnet d'ordres et préparation des déclencheurs par stratégie.",
      },
      { property: "og:title", content: "Courbes & bougies — Nova Cockpit" },
      { property: "og:description", content: "Données de marché live Bitpanda et checklist des déclencheurs." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MarketsPage,
});

const regimeTone = { BULL_RUN: "success", BEAR_MARKET: "danger", NEUTRAL: "neutral" } as const;

function MarketsPage() {
  const [pair, setPair] = useState<string>(TRACKED_PAIRS[0] ?? "BTC-USDC");
  const [timeframe, setTimeframe] = useState<Timeframe>("5m");
  const fetchSnapshot = useServerFn(getChartSnapshot);

  const query = useQuery({
    queryKey: ["chart-snapshot", pair, timeframe],
    queryFn: () => fetchSnapshot({ data: { pair, timeframe, refresh: true } }),
    refetchInterval: 15_000,
  });

  const snap = query.data;
  const indicators = snap?.indicators ?? null;
  const constants = snap?.constants ?? null;

  return (
    <AppShell
      title="Courbes & bougies"
      description="Toutes les valeurs affichées proviennent du cache marché backend alimenté par Bitpanda Fusion — identique à celui du moteur de déclenchement."
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {TRACKED_PAIRS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPair(p)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition",
                p === pair ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {p}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {CHART_TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-medium transition",
                tf === timeframe ? "border-primary/40 bg-primary/15 text-primary" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {tf}
            </button>
          ))}
          <Button size="sm" variant="secondary" onClick={() => void query.refetch()} disabled={query.isFetching}>
            <RefreshCw className={cn("size-4", query.isFetching && "animate-spin")} />
            Rafraîchir
          </Button>
        </div>
      </div>

      {snap?.error ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{snap.error}</p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Dernier prix" value={indicators ? `${indicators.lastPrice.toFixed(4)} USD` : "—"} hint={`Dernière bougie : ${snap?.indicators?.lastCandleAt ? new Date(snap.indicators.lastCandleAt).toLocaleTimeString("fr-FR") : "—"}`} />
        <StatCard
          label="Régime effectif"
          value={snap?.regime ?? "—"}
          tone={regimeTone[(snap?.regime ?? "NEUTRAL") as keyof typeof regimeTone]}
          hint={`Biais ${snap?.bias ?? "neutre"}`}
        />
        <StatCard label="Spread" value={constants ? `${constants.currentSpreadPercent.toFixed(3)} %` : "—"} hint={constants ? `Slippage estimé ${(constants.estimatedSlippageRate * 100).toFixed(3)} %` : undefined} />
        <StatCard label="Facteur volume 5m" value={constants ? constants.volumeFactor5m.toFixed(2) : "—"} hint={constants ? `ATR 5m ${constants.currentAtr5mPercent.toFixed(2)} %` : undefined} />
      </div>

      <Panel title={`${pair} — ${timeframe}`} subtitle="Bougies OHLCV, volume, EMA 9 / EMA 21 et VWAP.">
        <CandlestickChart candles={snap?.candles ?? []} />
        <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
          <span className="text-primary">— EMA 9</span>
          <span className="text-warning">— EMA 21</span>
          <span className="text-info">-- VWAP</span>
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="RSI 14" subtitle="Momentum sur la fenêtre affichée.">
          <OscillatorPanel candles={snap?.candles ?? []} kind="rsi" />
        </Panel>
        <Panel title="ATR 14 (%)" subtitle="Volatilité relative au prix.">
          <OscillatorPanel candles={snap?.candles ?? []} kind="atr" />
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Carnet d'ordres" subtitle="Meilleures limites et profondeur (top 10).">
          {snap?.orderbook ? (
            <dl className="space-y-2 text-sm">
              <Row label="Meilleur achat" value={snap.orderbook.bestBid.toFixed(4)} />
              <Row label="Meilleure vente" value={snap.orderbook.bestAsk.toFixed(4)} />
              <Row label="Spread" value={`${snap.orderbook.spreadPercent.toFixed(3)} %`} />
              <Row label="Profondeur achat" value={snap.orderbook.bidDepthTopN.toFixed(4)} />
              <Row label="Profondeur vente" value={snap.orderbook.askDepthTopN.toFixed(4)} />
              <Row label="Déséquilibre" value={snap.orderbook.imbalanceRatio.toFixed(2)} />
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">Carnet indisponible pour le moment.</p>
          )}
        </Panel>

        <Panel title="Contraintes de paire" subtitle="Valeurs provider utilisées pour valider les ordres.">
          {snap?.constraints ? (
            <dl className="space-y-2 text-sm">
              <Row label="Pas de prix" value={String(snap.constraints.tickSize)} />
              <Row label="Incrément de taille" value={String(snap.constraints.sizeIncrement)} />
              <Row label="Incrément de montant" value={String(snap.constraints.amountIncrement)} />
              <Row label="Montant minimum" value={`${snap.constraints.minOrderAmount} USD`} />
              <Row label="Montant maximum" value={`${snap.constraints.maxOrderAmount} USD`} />
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">Paire non encore synchronisée chez le provider.</p>
          )}
        </Panel>

        <Panel title="Biais de tendance" subtitle="Dérivés des mêmes indicateurs que le moteur.">
          {constants ? (
            <dl className="space-y-2 text-sm">
              <Row label="5 minutes" value={constants.trendBias5m} />
              <Row label="15 minutes" value={constants.trendBias15m} />
              <Row label="1 heure" value={constants.trendBias1h} />
              <Row label="Score de structure" value={constants.marketStructureScore.toFixed(2)} />
              <Row label="Montant d'entrée simulé" value={`${(snap?.entryAmountUsd ?? 0).toFixed(2)} USD`} />
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">Indicateurs en attente de calcul.</p>
          )}
        </Panel>
      </div>

      <Panel
        title="Préparation des déclencheurs"
        subtitle="Checklist par stratégie active sur la paire, calculée côté backend."
        action={snap?.lastRejectionReason ? <Pill tone="warning">Dernier blocage : {snap.lastRejectionReason}</Pill> : null}
      >
        {snap && snap.readiness.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2">
            {snap.readiness.map((entry) => (
              <div key={entry.strategy} className="rounded-lg border border-border bg-surface-2/40 p-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">{strategyLabel(entry.strategy)}</h3>
                  <Pill tone={entry.finalReady ? "success" : "neutral"} dot>
                    {entry.finalReady ? "Prêt" : "En attente"}
                  </Pill>
                </div>
                <ul className="mt-3 space-y-1.5">
                  {entry.checks.map((check) => (
                    <li key={check.key} className="flex items-start gap-2 text-xs">
                      {check.ok ? <Check className="mt-0.5 size-3.5 text-success" /> : <X className="mt-0.5 size-3.5 text-destructive" />}
                      <span className="font-medium">{check.label}</span>
                      <span className="text-muted-foreground">{check.detail}</span>
                    </li>
                  ))}
                </ul>
                <TechnicalDetails label="Paramètres actifs">
                  {Object.entries(snap.activeParams[entry.strategy] ?? {}).map(([key, value]) => (
                    <div key={key}>
                      {key} = {String(value)}
                    </div>
                  ))}
                </TechnicalDetails>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Aucune stratégie active sur cette paire.</p>
        )}
      </Panel>
    </AppShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono tabular-nums">{value}</dd>
    </div>
  );
}

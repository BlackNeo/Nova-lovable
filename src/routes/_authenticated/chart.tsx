import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { CandlestickChart } from "@/components/cockpit/CandlestickChart";
import { Panel, Pill, StatCard } from "@/components/cockpit/primitives";
import { price, pct, usd, relative } from "@/lib/format";
import { TRACKED_PAIRS } from "@/lib/domain/strategies";
import { getChartSnapshot } from "@/lib/market.functions";
import { cn } from "@/lib/utils";

const TIMEFRAMES = ["1m", "5m", "15m", "1h"] as const;

export const Route = createFileRoute("/_authenticated/chart")({
  head: () => ({
    meta: [
      { title: "Chart coup d'œil — Nova Cockpit" },
      { name: "description", content: "Vue chart d'un coup d'œil : prix live Bitpanda, métriques principales, régime et préparation des déclencheurs." },
      { property: "og:title", content: "Chart coup d'œil — Nova Cockpit" },
      { property: "og:description", content: "Bougies live et métriques principales par paire USD." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ChartPage,
});

function ChartPage() {
  const [pair, setPair] = useState<string>(TRACKED_PAIRS[0] ?? "BTC-USDC");
  const [timeframe, setTimeframe] = useState<(typeof TIMEFRAMES)[number]>("5m");
  const fetchSnapshot = useServerFn(getChartSnapshot);

  const { data, isFetching, refetch } = useQuery({
    queryKey: ["chart-snapshot", pair, timeframe],
    queryFn: () => fetchSnapshot({ data: { pair, timeframe } }),
    refetchInterval: 15_000,
  });

  const ind = data?.indicators ?? null;
  const last = ind?.lastPrice ?? data?.candles.at(-1)?.c ?? 0;
  const first = data?.candles.at(0)?.c ?? last;
  const change = first > 0 ? ((last - first) / first) * 100 : 0;
  const ready = data?.readiness.filter((r) => r.finalReady).length ?? 0;

  return (
    <AppShell title="Chart — coup d'œil" description="Les métriques principales de la paire, lisibles en une seule vue.">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={pair}
          onChange={(event) => setPair(event.target.value)}
          className="rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-sm"
        >
          {TRACKED_PAIRS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <div className="flex gap-1 rounded-lg border border-border bg-surface-2 p-1">
          {TIMEFRAMES.map((item) => (
            <button
              key={item}
              onClick={() => setTimeframe(item)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium",
                timeframe === item ? "bg-primary/20 text-primary" : "text-muted-foreground hover:bg-secondary",
              )}
            >
              {item}
            </button>
          ))}
        </div>
        <button
          onClick={() => void refetch()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-secondary"
        >
          <RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} /> Actualiser
        </button>
        <Pill tone={change >= 0 ? "success" : "danger"} dot>
          {data?.regime ?? "—"} · biais {data?.bias ?? "—"}
        </Pill>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Dernier prix" value={price(last)} tone="primary" />
        <StatCard label="Variation période" value={pct(change, 2)} tone={change >= 0 ? "success" : "danger"} />
        <StatCard label="Spread" value={pct(ind?.spreadPercent ?? 0, 3)} tone={(ind?.spreadPercent ?? 0) < 0.1 ? "success" : "warning"} />
        <StatCard label="Déclencheurs prêts" value={`${ready}/${data?.readiness.length ?? 0}`} tone={ready > 0 ? "success" : "neutral"} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="RSI 14 (5m)" value={(ind?.rsi14_5m ?? 0).toFixed(1)} />
        <StatCard label="ATR 14 (5m)" value={(ind?.atr14_5m ?? 0).toFixed(4)} />
        <StatCard label="VWAP session" value={price(ind?.vwap_session ?? 0)} />
        <StatCard label="Volume vs moyenne" value={`${(ind?.currentVolumeFactor ?? 0).toFixed(2)}×`} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Entrée minimum Binance"
          value={usd(data?.constraints?.minOrderAmount ?? 0)}
          tone={(data?.entryAmountUsd ?? 0) >= (data?.constraints?.minOrderAmount ?? 0) ? "success" : "warning"}
        />
        <StatCard label="Montant d'entrée calculé" value={usd(data?.entryAmountUsd ?? 0)} />
        <StatCard label="Quantité minimum" value={`${data?.constraints?.sizeIncrement ?? 0}`} />
        <StatCard label="Pas de prix (tick)" value={`${data?.constraints?.tickSize ?? 0}`} />
      </div>

      <Panel
        title={`${pair} · ${timeframe}`}
        subtitle={`Bougies Bitpanda Fusion · dernière bougie ${relative(ind?.lastCandleAt ?? null)}`}
        action={<Pill tone="neutral">Montant d'entrée {usd(data?.entryAmountUsd ?? 0)}</Pill>}
      >
        <CandlestickChart candles={data?.candles ?? []} height={340} />
      </Panel>

      <Panel title="Carnet d'ordres" subtitle="Profondeur et déséquilibre au moment de la dernière synchronisation.">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Meilleur achat" value={price(data?.orderbook?.bestBid ?? 0)} tone="success" />
          <StatCard label="Meilleure vente" value={price(data?.orderbook?.bestAsk ?? 0)} tone="danger" />
          <StatCard label="Déséquilibre" value={(data?.orderbook?.imbalanceRatio ?? 0).toFixed(2)} />
          <StatCard label="Profondeur achat" value={usd(data?.orderbook?.bidDepthTopN ?? 0)} />
        </div>
        {data?.lastRejectionReason ? (
          <p className="mt-3 text-xs text-muted-foreground">Cause de blocage actuelle : {data.lastRejectionReason}</p>
        ) : null}
      </Panel>
    </AppShell>
  );
}

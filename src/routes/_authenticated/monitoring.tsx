import { createFileRoute } from "@tanstack/react-router";

import { AppShell } from "@/components/cockpit/AppShell";
import { BackgroundMonitor } from "@/components/cockpit/BackgroundMonitor";
import { PnlAccuracyPanel } from "@/components/cockpit/PnlAccuracyPanel";
import { Gauge, Panel, Pill, StatCard, TechnicalDetails } from "@/components/cockpit/primitives";
import { STRATEGY_REGISTRY, strategyLabel } from "@/lib/domain/strategies";
import { REGIME_LABELS, pairLabel } from "@/lib/domain/regime";
import { REJECTION_LABELS, useAppState } from "@/lib/domain/store";
import { dateTime, relative } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/monitoring")({
  head: () => ({
    meta: [
      { title: "Monitoring — Nova Cockpit" },
      {
        name: "description",
        content: "Santé du runtime, qualité de synchronisation, rejets, cooldowns, latence provider et anomalies.",
      },
      { property: "og:title", content: "Monitoring — Nova Cockpit" },
      { property: "og:description", content: "Santé runtime, latence, rejets, cooldowns et anomalies." },
    ],
  }),
  component: MonitoringPage,
});

function MonitoringPage() {
  const state = useAppState((s) => s);
  const { metrics, canonical, cooldowns, signals, config, pairs } = state;
  const { globalRegime, pairRegimes, simulations } = state;
  const regimeTone = (regime: string) =>
    regime.startsWith("BULL") ? "success" : regime.startsWith("BEAR") ? "danger" : "neutral";
  const pnlByPair = simulations.reduce<Record<string, number>>((acc, s) => {
    acc[s.pair] = Number(((acc[s.pair] ?? 0) + s.pnlNetUsd).toFixed(2));
    return acc;
  }, {});
  const latency =
    metrics.latencySamples.length > 0
      ? Math.round(metrics.latencySamples.reduce((a, b) => a + b, 0) / metrics.latencySamples.length)
      : null;
  const errorRate = metrics.generated > 0 ? (metrics.rejected / metrics.generated) * 100 : 0;

  const rejectionCounts = signals
    .filter((s) => s.rejectionType)
    .reduce<Record<string, number>>((acc, s) => {
      acc[s.rejectionType!] = (acc[s.rejectionType!] ?? 0) + 1;
      return acc;
    }, {});

  return (
    <AppShell
      title="Monitoring"
      description="Une lecture humaine de la santé du système, avec le détail technique disponible à la demande."
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Santé du runtime"
          value={canonical.syncStatus === "synced" ? "Stable" : "Dégradée"}
          tone={canonical.syncStatus === "synced" ? "success" : "danger"}
          hint={`Synchro ${relative(canonical.lastSyncAt)}`}
        />
        <StatCard label="Signaux générés" value={metrics.generated} hint={`${metrics.confirmed} confirmés`} tone="primary" />
        <StatCard label="Signaux filtrés" value={metrics.rejected} hint={`${errorRate.toFixed(0)} % du flux`} tone="warning" />
        <StatCard
          label="Latence provider"
          value={latency === null ? "—" : `${latency} ms`}
          tone={latency !== null && latency > config.monitoring.latencyWarnMs ? "warning" : "success"}
          hint={`Seuil d'alerte ${config.monitoring.latencyWarnMs} ms`}
        />
      </div>

      <BackgroundMonitor />

      <PnlAccuracyPanel />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title="Régime de marché"
          subtitle="Lecture globale du marché, puis régime effectif appliqué à chaque paire."
        >
          <div className="flex items-center justify-between rounded-lg bg-surface-2/60 px-3 py-2">
            <span className="text-sm">Régime global</span>
            <Pill tone={regimeTone(globalRegime.regime)} dot>
              {REGIME_LABELS[globalRegime.regime]}
            </Pill>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {Object.entries(pairRegimes).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                En attente de la synchronisation Bitpanda pour évaluer les régimes.
              </p>
            ) : (
              Object.entries(pairRegimes).map(([pair, regime]) => (
                <div key={pair} className="flex items-center justify-between rounded-lg bg-surface-2/40 px-3 py-2 text-sm">
                  <span>{pairLabel(pair)}</span>
                  <Pill tone={regimeTone(regime)}>{REGIME_LABELS[regime]}</Pill>
                </div>
              ))
            )}
          </div>
          <TechnicalDetails>
            <div>breadth = {globalRegime.breadth}</div>
            <div>avgMomentum = {globalRegime.avgMomentum}</div>
            <div>avgVolumeExpansion = {globalRegime.avgVolumeExpansion}</div>
            <div>btcTrend = {globalRegime.btcTrend} · ethTrend = {globalRegime.ethTrend}</div>
          </TechnicalDetails>
        </Panel>

        <Panel title="PnL simulé par paire" subtitle="Simulation de production, coûts Bitpanda déduits.">
          {Object.keys(pnlByPair).length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucune simulation enregistrée pour l'instant.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(pnlByPair)
                .sort((a, b) => b[1] - a[1])
                .map(([pair, pnl]) => (
                  <div key={pair} className="flex items-center justify-between rounded-lg bg-surface-2/40 px-3 py-2 text-sm">
                    <span>{pairLabel(pair)}</span>
                    <Pill tone={pnl >= 0 ? "success" : "danger"}>{pnl.toFixed(2)} USD</Pill>
                  </div>
                ))}
            </div>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Qualité de la synchronisation" subtitle="La fiabilité de la source de vérité unique.">
          <div className="space-y-4">
            <Gauge
              label="Fiabilité des synchros"
              value={Math.max(0, canonical.resyncCount - metrics.syncFailures)}
              max={Math.max(1, canonical.resyncCount)}
              tone="success"
              caption={`${canonical.resyncCount} synchros · ${metrics.syncFailures} échecs`}
            />
            <Gauge
              label="Latence relative au seuil"
              value={latency ?? 0}
              max={config.monitoring.latencyWarnMs * 2}
              tone={latency !== null && latency > config.monitoring.latencyWarnMs ? "warning" : "info"}
            />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
            <Counter label="Resynchronisations" value={metrics.resyncs} />
            <Counter label="Anomalies de balance" value={metrics.mismatches} tone="text-destructive" />
            <Counter label="Anomalies de mapping" value={metrics.mappingAnomalies} tone="text-warning" />
            <Counter label="Valeurs héritées bloquées" value={metrics.legacyBlocked} />
          </div>
          <TechnicalDetails>
            <div>lastSyncAt = {dateTime(canonical.lastSyncAt)}</div>
            <div>latencySamples = [{metrics.latencySamples.slice(0, 10).join(", ")}]</div>
            <div>syncError = {canonical.syncError ?? "null"}</div>
          </TechnicalDetails>
        </Panel>

        <Panel title="Raisons de rejet" subtitle="Pourquoi le moteur refuse d'agir.">
          {Object.keys(rejectionCounts).length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun rejet enregistré pour l'instant.</p>
          ) : (
            <div className="space-y-3">
              {Object.entries(rejectionCounts)
                .sort((a, b) => b[1] - a[1])
                .map(([type, count]) => (
                  <Gauge
                    key={type}
                    label={REJECTION_LABELS[type as keyof typeof REJECTION_LABELS]}
                    value={count}
                    max={metrics.rejected || 1}
                    tone="warning"
                    caption={`${count} occurrence(s)`}
                  />
                ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Cooldowns en cours" subtitle="Portée : paire + stratégie + type de rejet (aucune propagation globale).">
        {cooldowns.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun cooldown actif.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {cooldowns.map((c) => (
              <div key={c.key} className="rounded-lg bg-surface-2/60 px-3 py-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{c.providerSymbol}</span>
                  <Pill tone="warning">{REJECTION_LABELS[c.rejectionType]}</Pill>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {c.strategyId} · fin {dateTime(c.endsAt)}
                </p>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="Statut des stratégies par paire" subtitle="Vue consolidée pour un pilotage rapide.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-125 text-sm">
            <thead className="text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="pb-2">Paire</th>
                <th className="pb-2">Stratégie</th>
                <th className="pb-2">État</th>
                <th className="pb-2">Régime</th>
                <th className="pb-2">Priorité</th>
                <th className="pb-2">Paire provider active</th>
              </tr>
            </thead>
            <tbody>
              {state.pairStrategies.map((s) => {
                const active = pairs.some((p) => p.providerSymbol === s.pairCode && p.active);
                return (
                  <tr key={`${s.pairCode}-${s.strategyId}`} className="border-t border-border/60">
                    <td className="py-2 font-medium">{pairLabel(s.pairCode)}</td>
                    <td className="py-2 text-muted-foreground">{strategyLabel(s.strategyId)}</td>
                    <td className="py-2">
                      <Pill tone={s.enabled ? "success" : "neutral"}>{s.enabled ? "Active" : "En pause"}</Pill>
                    </td>
                    <td className="py-2">
                      <Pill tone={regimeTone(pairRegimes[s.pairCode] ?? "NEUTRAL")}>
                        {REGIME_LABELS[pairRegimes[s.pairCode] ?? "NEUTRAL"]}
                      </Pill>
                    </td>
                    <td className="py-2 text-muted-foreground">{s.enabled ? s.priorityRank : "—"}</td>
                    <td className="py-2">
                      <Pill tone={active ? "primary" : "danger"}>{active ? "Oui" : "Non"}</Pill>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Performance par stratégie" subtitle="Signaux évalués sur la session courante, coûts inclus.">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {STRATEGY_REGISTRY.map((strategy) => {
            const stat = state.strategyStats[strategy.id];
            return (
              <div key={strategy.id} className="rounded-xl border border-border bg-surface-2/50 p-3">
                <p className="text-sm font-medium">{strategy.label}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {stat
                    ? `${stat.generated} évalués · ${stat.confirmed} confirmés · ${stat.rejected} rejetés`
                    : "Aucune évaluation"}
                </p>
                <p className="mt-2 text-sm">
                  <Pill tone={(stat?.netPnlUsd ?? 0) >= 0 ? "success" : "danger"}>
                    {(stat?.netPnlUsd ?? 0).toFixed(2)} USD net simulé
                  </Pill>
                </p>
              </div>
            );
          })}
        </div>
      </Panel>
    </AppShell>
  );
}

function Counter({ label, value, tone = "" }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg bg-surface-2/60 px-3 py-2">
      <p className={`font-display text-lg font-semibold ${tone}`}>{value}</p>
      <p className="text-[11px] text-muted-foreground">{label}</p>
    </div>
  );
}
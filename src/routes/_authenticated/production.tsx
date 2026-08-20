import { createFileRoute } from "@tanstack/react-router";
import { Play, Square } from "lucide-react";
import { useEffect } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { OpenPositions } from "@/components/cockpit/OpenPositions";
import { EmptyState, Gauge, Panel, Pill, TechnicalDetails } from "@/components/cockpit/primitives";
import { policyOf } from "@/lib/domain/environments";
import {
  REJECTION_LABELS,
  blockers,
  startEngine,
  stopEngine,
  trackPageView,
  useAppState,
} from "@/lib/domain/store";
import { dateTime, time, usd } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/production")({
  head: () => ({
    meta: [
      { title: "Production — Nova Cockpit" },
      {
        name: "description",
        content: "Exploitation en production : provider Bitpanda Fusion, synchro, capital, exposition et blocages.",
      },
      { property: "og:title", content: "Production — Nova Cockpit" },
      { property: "og:description", content: "Provider, synchro, capital, exposition et blocages en un écran." },
    ],
  }),
  component: ProductionPage,
});

function ProductionPage() {
  const state = useAppState((s) => s);
  const { canonical, config, pairs, signals, logs, engineRunning } = state;
  const policy = policyOf(config.environment);
  const issues = blockers(state);

  useEffect(() => {
    trackPageView("Production");
  }, []);

  const topRejection = Object.entries(
    signals
      .filter((s) => s.rejectionType)
      .reduce<Record<string, number>>((acc, s) => {
        acc[s.rejectionType!] = (acc[s.rejectionType!] ?? 0) + 1;
        return acc;
      }, {}),
  ).sort((a, b) => b[1] - a[1])[0];

  const simulationMode = config.environment !== "production_enabled";

  return (
    <AppShell
      title="Production"
      description="L'écran d'exploitation : ce que voit le moteur, ce qu'il a le droit de faire, et pourquoi il s'arrête."
    >
      <Panel
        title="État d'exploitation"
        subtitle="Aucune ambiguïté possible sur le provider, l'environnement et la synchro."
        action={
          <Pill tone={engineRunning ? "success" : "neutral"} dot>
            {engineRunning ? "Exécution active" : "Exécution arrêtée"}
          </Pill>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Info label="Provider" value={canonical.providerName} tone="primary" />
          <Info label="Environnement actif" value={policy.label} tone={simulationMode ? "info" : "danger"} />
          <Info label="Mode de sécurité" value={simulationMode ? "production_simulation" : "ordres actifs"} />
          <Info label="Devise de référence" value={canonical.quoteCurrency} />
          <Info label="Dernière synchro" value={dateTime(canonical.lastSyncAt)} />
          <Info label="Statut de synchro" value={canonical.syncStatus} tone={canonical.syncStatus === "synced" ? "success" : "danger"} />
          <Info label="Solde brut" value={usd(canonical.grossBalanceUsd)} />
          <Info label="Capital activé" value={usd(canonical.selectedCapitalUsd)} tone="primary" />
          <Info label="Exposition en cours" value={usd(canonical.openExposureUsd)} tone="warning" />
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            onClick={() => (engineRunning ? stopEngine() : startEngine())}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            {engineRunning ? <Square className="size-4" /> : <Play className="size-4" />}
            {engineRunning ? "Arrêter l'exécution" : "Démarrer l'exécution"}
          </button>
          {simulationMode ? (
            <Pill tone="info">Mode production_simulation : observation sans envoi d'ordre</Pill>
          ) : null}
        </div>

        <TechnicalDetails>
          <div>providerEnvironment = {canonical.providerEnvironment}</div>
          <div>apiPermissions = {policy.apiPermissions}</div>
          <div>allowOrderPreview = {String(policy.allowOrderPreview)}</div>
          <div>allowOrderSubmit = {String(policy.allowOrderSubmit)}</div>
          <div>lastSyncAt = {canonical.lastSyncAt ?? "null"}</div>
          <div>resyncCount = {canonical.resyncCount}</div>
        </TechnicalDetails>
      </Panel>

      <OpenPositions />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Blocages actifs" subtitle="La raison métier est toujours affichée.">
          {issues.length === 0 ? (
            <p className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
              Aucun blocage : synchro confirmée, devise USD, capital suffisant.
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              {issues.map((i) => (
                <li key={i} className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
                  {i}
                </li>
              ))}
            </ul>
          )}
          {topRejection ? (
            <p className="mt-3 text-xs text-muted-foreground">
              Rejet le plus fréquent : {REJECTION_LABELS[topRejection[0] as keyof typeof REJECTION_LABELS]} (
              {topRejection[1]} occurrences)
            </p>
          ) : null}
          <div className="mt-4">
            <Gauge
              label="Exposition / plafond de risque"
              value={canonical.openExposureUsd}
              max={(canonical.selectedCapitalUsd * config.risk.maxOpenExposurePct) / 100}
              tone="warning"
            />
          </div>
        </Panel>

        <Panel title="Paires actives Bitpanda" subtitle={`${pairs.length} paires normalisées BASE-USDC.`}>
          {pairs.length === 0 ? (
            <EmptyState title="Aucune paire" description="La synchronisation n'a pas encore abouti." />
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {pairs.map((p) => {
                const strategies = config.strategies.filter((s) => s.providerSymbol === p.providerSymbol);
                const active = strategies.some((s) => s.enabled);
                return (
                  <div key={p.providerSymbol} className="flex items-center justify-between rounded-lg bg-surface-2/60 px-3 py-2 text-sm">
                    <span>
                      <span className="font-medium">{p.providerSymbol}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{usd(p.lastPrice)}</span>
                    </span>
                    <Pill tone={active ? "success" : "neutral"}>{active ? "Suivie" : "Inactive"}</Pill>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Derniers événements" subtitle="Timeline du runtime de production.">
        <ol className="space-y-3">
          {logs.filter((l) => l.family === "runtime").slice(0, 12).map((l) => (
            <li key={l.id} className="flex gap-3">
              <span
                className={`mt-1.5 size-2 shrink-0 rounded-full ${
                  l.level === "error"
                    ? "bg-destructive"
                    : l.level === "warn"
                      ? "bg-warning"
                      : l.level === "success"
                        ? "bg-success"
                        : "bg-info"
                }`}
              />
              <div>
                <p className="text-sm">{l.message}</p>
                <p className="text-[11px] text-muted-foreground">
                  {time(l.ts)} · {l.type}
                </p>
              </div>
            </li>
          ))}
        </ol>
        {logs.length === 0 ? <EmptyState title="Aucun événement" description="Le runtime n'a rien journalisé." /> : null}
      </Panel>
    </AppShell>
  );
}

function Info({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tone?: "neutral" | "primary" | "success" | "warning" | "danger" | "info";
}) {
  return (
    <div className="rounded-xl border border-border bg-surface-2/50 p-3">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="mt-1">
        <Pill tone={tone}>{value}</Pill>
      </div>
    </div>
  );
}
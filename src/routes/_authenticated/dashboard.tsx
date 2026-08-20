import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Coins, Play, ShieldAlert, Square, Timer, TrendingUp, Zap } from "lucide-react";
import { toast } from "sonner";

import { AppShell } from "@/components/cockpit/AppShell";
import { LiveMarketGrid } from "@/components/cockpit/LiveMarketGrid";
import { AiAdvisorPanel } from "@/components/cockpit/AiAdvisorPanel";
import { CopilotModerationCard } from "@/components/cockpit/CopilotModerationCard";
import { CopilotOffers } from "@/components/cockpit/CopilotOffers";
import { RecentActivity } from "@/components/cockpit/RecentActivity";
import { SignalDigest } from "@/components/cockpit/SignalDigest";
import { SupervisionPanel } from "@/components/cockpit/SupervisionPanel";
import { Gauge, Panel, Pill, StatCard, TechnicalDetails } from "@/components/cockpit/primitives";
import { policyOf } from "@/lib/domain/environments";
import {
  REJECTION_LABELS,
  blockers,
  useAppState,
  getState,
} from "@/lib/domain/store";
import { getEngineState, setEngineMode } from "@/lib/engine.functions";
import { dateTime, usd } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — Nova Cockpit" },
      {
        name: "description",
        content:
          "Vue d'ensemble : santé du runtime, capital synchronisé Bitpanda Fusion, signaux, rejets et cooldowns.",
      },
      { property: "og:title", content: "Dashboard — Nova Cockpit" },
      { property: "og:description", content: "Santé du runtime, capital USD synchronisé, signaux et rejets." },
    ],
  }),
  component: Dashboard,
});

function Dashboard() {
  const state = useAppState((s) => s);
  const { canonical, config, cooldowns } = state;
  const issues = blockers(state);
  const policy = policyOf(config.environment);
  const health = issues.length === 0 ? "Opérationnel" : issues.length < 3 ? "Vigilance" : "Bloqué";
  const healthTone = issues.length === 0 ? "success" : issues.length < 3 ? "warning" : "danger";

  const queryClient = useQueryClient();
  const fetchEngine = useServerFn(getEngineState);
  const setMode = useServerFn(setEngineMode);
  const { data: engine } = useQuery({
    queryKey: ["engine", "state"],
    queryFn: () => fetchEngine({ data: {} }),
    refetchInterval: 20_000,
  });
  const engineRunning = Boolean(engine?.detectionEnabled && engine?.ordersEnabled && !engine?.emergencyStopped);
  const toggleEngine = useMutation({
    mutationFn: (running: boolean) => setMode({ data: { detectionEnabled: running, ordersEnabled: running } }),
    onSuccess: (next) => {
      void queryClient.invalidateQueries({ queryKey: ["engine"] });
      toast.success(
        next.detectionEnabled
          ? "Moteur démarré"
          : "Moteur arrêté — aucun nouvel ordre, les positions ouvertes se terminent",
      );
    },
    onError: (error: Error) => toast.error(error.message),
  });


  return (
    <AppShell
      title="Tableau de bord"
      description="Une lecture simple de votre cockpit : ce qui fonctionne, ce qui bloque et ce qui attend une décision."
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Santé globale"
          value={health}
          tone={healthTone}
          hint={issues.length === 0 ? "Toutes les garanties sont vertes" : `${issues.length} point(s) à traiter`}
          icon={<Zap className="size-4" />}
        />
        <StatCard
          label="Solde libre (wallet Spot)"
          value={usd(canonical.freeTradableBalanceUsd)}
          hint={`Brut ${usd(canonical.grossBalanceUsd)} · bloqué ${usd(canonical.lockedBalanceUsd)}`}
          icon={<Coins className="size-4" />}
        />
        <StatCard
          label="Stack active (sizing)"
          value={usd(canonical.selectedCapitalUsd)}
          hint={`Base réelle du sizing · solde libre ${usd(canonical.freeTradableBalanceUsd)}`}
          tone="primary"
          icon={<TrendingUp className="size-4" />}
        />
        <StatCard
          label="Capital utilisable"
          value={usd(canonical.usableCapitalUsd)}
          hint={`Exposition ouverte : ${usd(canonical.openExposureUsd)}`}
          tone="info"
        />
      </div>

      {issues.length > 0 ? (
        <Panel title="Ce qui bloque actuellement" subtitle="Chaque blocage est expliqué en langage métier.">
          <ul className="space-y-2">
            {issues.map((issue) => (
              <li key={issue} className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
                {issue}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Utilisation du capital" subtitle="Tout part du solde synchronisé, jamais d'une valeur locale.">
          <div className="space-y-4">
            <Gauge
              label="Capital activé / solde brut"
              value={canonical.selectedCapitalUsd}
              max={canonical.grossBalanceUsd}
              caption={`${usd(canonical.selectedCapitalUsd)} sur ${usd(canonical.grossBalanceUsd)}`}
            />
            <Gauge
              label="Exposition / capital activé"
              value={canonical.openExposureUsd}
              max={canonical.selectedCapitalUsd}
              tone="warning"
              caption={`Plafond risque : ${config.risk.maxOpenExposurePct} %`}
            />
            <Gauge
              label="Capital encore mobilisable"
              value={canonical.usableCapitalUsd}
              max={canonical.selectedCapitalUsd}
              tone="success"
            />
          </div>
          <TechnicalDetails>
            <div>grossBalanceUsd = {canonical.grossBalanceUsd}</div>
            <div>selectedCapitalUsd = {canonical.selectedCapitalUsd}</div>
            <div>usableCapitalUsd = {canonical.usableCapitalUsd}</div>
            <div>openExposureUsd = {canonical.openExposureUsd}</div>
            <div>freeTradableBalanceUsd = {canonical.freeTradableBalanceUsd}</div>
            <div>syncStatus = {canonical.syncStatus}</div>
          </TechnicalDetails>
        </Panel>

        <Panel
          title="Moteur de supervision"
          subtitle="Démarrer / arrêter le moteur : l'arrêt stoppe les nouvelles détections sans couper les processus en cours."
          action={
            <Pill tone={engineRunning ? "success" : "neutral"} dot>
              {engineRunning ? "En marche" : "À l'arrêt"}
            </Pill>
          }
        >
          <div className="grid gap-3 text-sm">
            <Row label="Provider" value={canonical.providerName} />
            <Row label="Devise de référence" value={canonical.quoteCurrency} />
            <Row label="Environnement" value={policy.label} />
            <Row label="Dernière synchro" value={dateTime(canonical.lastSyncAt)} />
            <Row label="Paires actives" value={String(state.pairs.length)} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {engine?.stateReason ?? "État moteur en cours de lecture"} · {engine?.openCount ?? 0} position(s) ouverte(s)
            conservée(s).
          </p>
          <div className="mt-4 flex gap-2">
            <button
              onClick={() => toggleEngine.mutate(!engineRunning)}
              disabled={toggleEngine.isPending || engine?.phase === "freeze"}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {engineRunning ? <Square className="size-4" /> : <Play className="size-4" />}
              {engineRunning ? "Arrêter le moteur" : "Démarrer le moteur"}
            </button>
            <Link
              to="/production"
              className="inline-flex items-center justify-center rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-secondary"
            >
              Page production
            </Link>
          </div>
        </Panel>

        <RecentActivity />
      </div>

      <SignalDigest />
      <CopilotOffers />

      <CopilotModerationCard />

      <AiAdvisorPanel />

      <Panel title="Stratégies suivies" subtitle={`${config.strategies.filter((s) => s.enabled).length} actives sur ${config.strategies.length} configurées (10 paires maximum).`}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {config.strategies.map((s) => {
            const cd = cooldowns.find((c) => c.strategyId === s.id);
            return (
              <div key={s.id} className="rounded-xl border border-border bg-surface-2/50 p-3">
                <div className="flex items-center justify-between">
                  <p className="font-medium">{s.name}</p>
                  <Pill tone={s.enabled ? "success" : "neutral"} dot>
                    {s.enabled ? "Active" : "En pause"}
                  </Pill>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {s.providerSymbol} · interne {s.internalSymbol}
                </p>
                {cd ? (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-warning">
                    <Timer className="size-3.5" /> Cooldown — {REJECTION_LABELS[cd.rejectionType]}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
        <TechnicalDetails label="Instantané de l'état canonique (JSON)">
          <pre className="overflow-x-auto whitespace-pre-wrap">{JSON.stringify(getState().canonical, null, 2)}</pre>
        </TechnicalDetails>
      </Panel>
      <LiveMarketGrid />
      <SupervisionPanel />
    </AppShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-border/60 pb-2 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}


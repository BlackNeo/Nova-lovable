import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BellRing, Download, Pause, Play, Square, Timer } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Panel, Pill } from "./primitives";
import { useBackgroundEngineStatus } from "@/hooks/use-background-engine";
import { dateTime, relative } from "@/lib/format";
import {
  getPwaSnapshot,
  promptInstall,
  requestPushPermission,
  subscribePwa,
  type PwaSnapshot,
} from "@/lib/pwa";
import {
  engineHeartbeat,
  getSupervision,
  resetCooldowns,
  setEngineRunState,
} from "@/lib/supervision.functions";

const EMPTY_PWA: PwaSnapshot = {
  install: "unsupported",
  permission: "unsupported",
  serviceWorker: "pending",
  periodicSync: "unsupported",
};

const RUN_LABEL: Record<string, string> = {
  running: "Moteur actif",
  paused: "En pause",
  stopped: "Arrêté",
  stale: "Supervision perdue",
};

const RUN_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  running: "success",
  paused: "warning",
  stopped: "neutral",
  stale: "danger",
};

/** Compteur avant le prochain cycle de la boucle marché. */
function useNextCycleSeconds(): number | null {
  const engine = useBackgroundEngineStatus();
  const market = engine.loops.find((loop) => loop.id === "market");
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!market?.lastRunAt) return null;
  const remaining = Date.parse(market.lastRunAt) + market.intervalMs - Date.now();
  return Math.max(0, Math.round(remaining / 1000));
}

/** Statut PWA, notifications, état du CRON applicatif et garde-fous actifs. */
export function SupervisionPanel() {
  const queryClient = useQueryClient();
  const pwa = useSyncExternalStore(subscribePwa, getPwaSnapshot, () => EMPTY_PWA);
  const nextCycle = useNextCycleSeconds();

  const read = useServerFn(getSupervision);
  const beat = useServerFn(engineHeartbeat);
  const setState = useServerFn(setEngineRunState);
  const clearCooldowns = useServerFn(resetCooldowns);

  const { data } = useQuery({
    queryKey: ["supervision"],
    queryFn: () => read({ data: {} }),
    refetchInterval: 30_000,
    refetchIntervalInBackground: true,
  });

  // Battement de cœur : prouve que la supervision utilisateur est toujours là.
  useQuery({
    queryKey: ["supervision", "heartbeat"],
    queryFn: async () => {
      const state = await beat({ data: {} });
      queryClient.setQueryData(["supervision"], state);
      return state;
    },
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });

  const mutateState = useMutation({
    mutationFn: (state: "running" | "paused" | "stopped") => setState({ data: { state } }),
    onSuccess: (state) => {
      queryClient.setQueryData(["supervision"], state);
      toast.success(RUN_LABEL[state.runState] ?? state.runState);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const purge = useMutation({
    mutationFn: () => clearCooldowns({ data: {} }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["supervision"] });
      toast.success(`${result.cleared} cooldown(s) levé(s)`);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const runState = data?.runState ?? "stopped";

  return (
    <Panel
      title="Supervision & PWA"
      subtitle="Le moteur tourne comme un CRON applicatif tant qu'un onglet supervise l'application ; il s'arrête seul sans relance."
      action={<Pill tone={RUN_TONE[runState] ?? "neutral"} dot>{RUN_LABEL[runState] ?? runState}</Pill>}
    >
      <div className="flex flex-wrap gap-2">
        <Pill tone={pwa.install === "installed" ? "success" : "neutral"}>
          {pwa.install === "installed"
            ? "PWA installée"
            : pwa.install === "installable"
              ? "Installation disponible"
              : "Mode navigateur"}
        </Pill>
        <Pill tone={pwa.permission === "granted" ? "success" : pwa.permission === "denied" ? "danger" : "warning"}>
          Notifications :{" "}
          {pwa.permission === "granted"
            ? "autorisées"
            : pwa.permission === "denied"
              ? "refusées"
              : pwa.permission === "unsupported"
                ? "non supportées"
                : "à autoriser"}
        </Pill>
        <Pill tone={pwa.serviceWorker === "registered" ? "info" : "neutral"}>
          Service worker : {pwa.serviceWorker === "registered" ? "actif" : pwa.serviceWorker === "blocked" ? "désactivé en preview" : pwa.serviceWorker}
        </Pill>
        <Pill tone={pwa.periodicSync === "granted" ? "info" : "neutral"}>
          Sync arrière-plan : {pwa.periodicSync === "granted" ? "active" : "repli navigateur"}
        </Pill>
        <Pill tone="neutral">
          <Timer className="size-3" /> Prochain cycle : {nextCycle === null ? "—" : `${nextCycle} s`}
        </Pill>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          onClick={() => mutateState.mutate("running")}
          disabled={mutateState.isPending || runState === "running"}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          <Play className="size-3.5" /> Démarrer
        </button>
        <button
          onClick={() => mutateState.mutate("paused")}
          disabled={mutateState.isPending || runState !== "running"}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs font-medium transition-colors hover:bg-secondary disabled:opacity-60"
        >
          <Pause className="size-3.5" /> Pause
        </button>
        <button
          onClick={() => mutateState.mutate("stopped")}
          disabled={mutateState.isPending || runState === "stopped"}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs font-medium transition-colors hover:bg-secondary disabled:opacity-60"
        >
          <Square className="size-3.5" /> Arrêter
        </button>
        {pwa.install === "installable" ? (
          <button
            onClick={() => void promptInstall()}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs font-medium transition-colors hover:bg-secondary"
          >
            <Download className="size-3.5" /> Installer l'application
          </button>
        ) : null}
        {pwa.permission !== "granted" && pwa.permission !== "unsupported" ? (
          <button
            onClick={() => void requestPushPermission()}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs font-medium transition-colors hover:bg-secondary"
          >
            <BellRing className="size-3.5" /> Autoriser les notifications
          </button>
        ) : null}
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <div className="rounded-lg bg-surface-2/60 px-3 py-2">
          <p className="text-xs font-medium">Arrêt automatique</p>
          <p className="mt-1 text-[11px] text-muted-foreground break-words">
            Sans relance pendant {data?.autoStopHours ?? 4} h, le moteur s'arrête seul. Dernier battement{" "}
            {relative(data?.heartbeatAt ?? null)}
            {data?.autoStopAt ? ` · échéance ${dateTime(data.autoStopAt)}` : ""}.
          </p>
        </div>
        <div className="rounded-lg bg-surface-2/60 px-3 py-2">
          <p className="text-xs font-medium">Perte journalière</p>
          <p className="mt-1 text-[11px] text-muted-foreground break-words">
            {(data?.dailyRealizedPnlUsd ?? 0).toFixed(2)} USD réalisés aujourd'hui · limite{" "}
            {data?.dailyLossLimitUsd ?? 25} USD.{" "}
            {data?.dailyLossBreached ? "Seuil atteint : nouvelles entrées bloquées." : "Sous le seuil."}
          </p>
        </div>
      </div>

      <div className="mt-2 rounded-lg bg-surface-2/60 px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium">
            Cooldowns actifs ({data?.cooldowns.length ?? 0}) · {data?.defaultCooldownMinutes ?? 20} min par entrée
          </p>
          {(data?.cooldowns.length ?? 0) > 0 ? (
            <button
              onClick={() => purge.mutate()}
              disabled={purge.isPending}
              className="rounded-md border border-border px-2 py-1 text-[11px] transition-colors hover:bg-secondary disabled:opacity-60"
            >
              Lever les cooldowns
            </button>
          ) : null}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(data?.cooldowns ?? []).map((cooldown) => (
            <Pill key={`${cooldown.pair}-${cooldown.strategyId}`} tone="warning">
              {cooldown.pair} · {cooldown.strategyId} → {dateTime(cooldown.untilAt)}
            </Pill>
          ))}
        </div>
      </div>

      {data?.guardReason ? (
        <p className="mt-2 text-[11px] text-destructive break-words">Garde-fou : {data.guardReason}</p>
      ) : null}
    </Panel>
  );
}

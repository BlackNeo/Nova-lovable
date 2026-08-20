import { useMemo } from "react";

import { Panel, Pill } from "./primitives";
import { useBackgroundEngineStatus } from "@/hooks/use-background-engine";
import { executionLockOf, useAppState } from "@/lib/domain/store";
import { summarizeSkips } from "@/lib/domain/signal-status";
import { relative } from "@/lib/format";

const STATUS_LABEL: Record<string, string> = {
  running: "Actif",
  paused: "En pause",
  degraded: "Dégradé",
  stale: "Données périmées",
  stopped: "Arrêté",
};

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  running: "success",
  paused: "warning",
  degraded: "danger",
  stale: "warning",
  stopped: "neutral",
};

/** Supervision du moteur d'arrière-plan : boucles, fraîcheur, verrous, bruit agrégé. */
export function BackgroundMonitor() {
  const engine = useBackgroundEngineStatus();
  const lock = useAppState(executionLockOf);
  const unavailable = useAppState((s) => s.unavailablePairs);
  const skips = useAppState((s) => s.skips);
  const summaries = useMemo(() => summarizeSkips(skips), [skips]);

  return (
    <Panel
      title="Moteur d'arrière-plan"
      subtitle="Boucles de synchronisation, fraîcheur des données et verrous d'exécution."
      action={<Pill tone={STATUS_TONE[engine.status] ?? "neutral"} dot>{STATUS_LABEL[engine.status] ?? engine.status}</Pill>}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {engine.loops.map((loop) => (
          <div key={loop.id} className="rounded-lg bg-surface-2/60 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{loop.label}</span>
              <Pill tone={loop.lastError ? "danger" : loop.critical ? "primary" : "neutral"}>
                {Math.round(loop.intervalMs / 1000)} s
              </Pill>
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Dernière exécution {relative(loop.lastRunAt)} · {loop.runs} cycle(s)
              {loop.lastDurationMs === null ? "" : ` · ${loop.lastDurationMs} ms`}
            </p>
            {loop.lastError ? <p className="mt-1 text-[11px] text-destructive">{loop.lastError}</p> : null}
          </div>
        ))}
      </div>

      <div className="mt-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={engine.visibility === "hidden" ? "warning" : "info"}>
            {engine.visibility === "hidden" ? "Onglet masqué : cadence réduite" : "Premier plan : cadence normale"}
          </Pill>
          <Pill tone={unavailable.length ? "danger" : "success"}>
            {unavailable.length ? `${unavailable.length} paire(s) sans données valides` : "Toutes les paires disponibles"}
          </Pill>
        </div>

        {lock ? (
          <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
            <p className="font-medium text-warning">Entrées temporairement gelées — {lock.reason}</p>
            <p className="mt-1 text-muted-foreground">
              Depuis {relative(lock.startedAt)} · portée {lock.scope} · {lock.skipped} entrée(s) ignorée(s).
            </p>
            <p className="mt-1 text-muted-foreground">Levée automatique : {lock.autoReleaseConditions.join(", ")}.</p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Aucun verrou d'exécution actif.</p>
        )}

        {summaries.length ? (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {summaries.map((line) => (
              <li key={line}>• {line}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}
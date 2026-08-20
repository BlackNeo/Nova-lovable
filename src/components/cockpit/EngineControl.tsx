import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { OctagonX, Pause, Play, Snowflake } from "lucide-react";
import { toast } from "sonner";

import { EngineStatusIndicator } from "./EngineStatusIndicator";
import { Panel } from "./primitives";
import { emergencyStop, getEngineState, releaseEngineFreeze, setEngineMode } from "@/lib/engine.functions";

/** Pilotage du moteur : arrêt doux (les positions ouvertes se terminent), libération du freeze et arrêt d'urgence. */
export function EngineControl() {
  const queryClient = useQueryClient();
  const fetchState = useServerFn(getEngineState);
  const setMode = useServerFn(setEngineMode);
  const stopAll = useServerFn(emergencyStop);
  const releaseFreeze = useServerFn(releaseEngineFreeze);

  const { data } = useQuery({
    queryKey: ["engine", "state"],
    queryFn: () => fetchState({ data: {} }),
    refetchInterval: 20_000,
    refetchIntervalInBackground: true,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["engine"] });
    void queryClient.invalidateQueries({ queryKey: ["positions"] });
  };

  const mode = useMutation({
    mutationFn: (running: boolean) => setMode({ data: { detectionEnabled: running, ordersEnabled: running } }),
    onSuccess: (state) => {
      invalidate();
      toast.success(state.detectionEnabled ? "Moteur relancé" : "Moteur arrêté — les positions ouvertes se terminent");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const release = useMutation({
    mutationFn: () => releaseFreeze({ data: { reason: "Libération manuelle du freeze" } }),
    onSuccess: (state) => {
      invalidate();
      toast.success(state.stateReason ?? "Freeze libéré — le moteur peut à nouveau détecter");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const emergency = useMutation({
    mutationFn: () => stopAll({ data: { reason: "Arrêt d'urgence manuel" } }),
    onSuccess: (result) => {
      invalidate();
      toast.warning(`Arrêt d'urgence : ${result.closed} position(s) clôturée(s) · ${result.realizedPnlUsd.toFixed(2)} USD`);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const running = Boolean(data?.detectionEnabled && data?.ordersEnabled && !data?.emergencyStopped);
  const frozen = data?.phase === "freeze";

  return (
    <Panel
      title="Contrôle du moteur"
      subtitle="Un arrêt normal stoppe les nouvelles détections : les positions ouvertes vont jusqu'à leur TP/SL. L'arrêt d'urgence clôture tout immédiatement."
      action={<EngineStatusIndicator />}
    >
      <p className="text-xs text-muted-foreground">
        {data?.stateReason ?? "État inconnu"} · {data?.openCount ?? 0} position(s) encore ouverte(s).
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          onClick={() => mode.mutate(!running)}
          disabled={mode.isPending || frozen}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs font-medium transition-colors hover:bg-secondary disabled:opacity-60"
        >
          {running ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          {running ? "Arrêter la détection et les ordres" : "Relancer le moteur"}
        </button>
        {frozen ? (
          <button
            onClick={() => release.mutate()}
            disabled={release.isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-info px-3 py-2 text-xs font-semibold text-info-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <Snowflake className="size-3.5" />
            Libérer le freeze
          </button>
        ) : null}
        <button
          onClick={() => emergency.mutate()}
          disabled={emergency.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-destructive px-3 py-2 text-xs font-semibold text-destructive-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          <OctagonX className="size-3.5" />
          Arrêt d'urgence · tout clôturer
        </button>
      </div>
    </Panel>
  );
}

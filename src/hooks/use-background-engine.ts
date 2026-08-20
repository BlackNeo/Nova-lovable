import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useSyncExternalStore } from "react";

import { backgroundEngine, type EngineStatusSnapshot } from "@/lib/background-engine";
import { TRACKED_PAIRS } from "@/lib/domain/strategies";
import { syncProvider } from "@/lib/domain/store";
import { getEngineState } from "@/lib/engine.functions";
import { runLiveTick } from "@/lib/market.functions";
import { getPositions } from "@/lib/positions.functions";

const EMPTY: EngineStatusSnapshot = {
  status: "stopped",
  visibility: "visible",
  startedAt: null,
  loops: [],
  lastError: null,
};

/**
 * Fonctionnement en arrière-plan : boucles séparées (marché, positions, état
 * moteur, notifications) avec cadences adaptées. Onglet masqué, les boucles
 * critiques (marché + positions) continuent, les autres sont suspendues.
 */
export function useBackgroundEngine() {
  const tick = useServerFn(runLiveTick);
  const positions = useServerFn(getPositions);
  const engineState = useServerFn(getEngineState);
  const queryClient = useQueryClient();

  useEffect(() => {
    backgroundEngine.start([
      {
        id: "market",
        label: "Synchronisation marché + déclencheurs",
        foregroundMs: 15_000,
        backgroundMs: 30_000,
        critical: true,
        run: async () => {
          const result = await tick({ data: { pair: TRACKED_PAIRS[0] ?? "BTC-USDC" } });
          queryClient.setQueryData(["engine", "background-tick"], result);
          if (result.error) throw new Error(result.error);
        },
      },
      {
        id: "positions",
        label: "Supervision des ordres en cours",
        foregroundMs: 10_000,
        backgroundMs: 20_000,
        critical: true,
        run: async () => {
          await positions({ data: { closedLimit: 50 } });
          await queryClient.invalidateQueries({ queryKey: ["positions"], refetchType: "all" });
          await queryClient.invalidateQueries({ queryKey: ["simulation"], refetchType: "all" });
        },
      },
      {
        id: "balance",
        label: "État moteur et capacité",
        foregroundMs: 30_000,
        backgroundMs: 60_000,
        critical: false,
        run: async () => {
          await engineState({ data: {} });
          await queryClient.invalidateQueries({ queryKey: ["engine", "state"], refetchType: "all" });
        },
      },
      {
        id: "stack",
        label: "Stack disponible (solde provider) en temps réel",
        foregroundMs: 20_000,
        backgroundMs: 45_000,
        critical: true,
        run: async () => {
          await syncProvider({ reason: "boucle temps réel arrière-plan" });
          await queryClient.invalidateQueries({ queryKey: ["provider"], refetchType: "all" });
        },
      },
      {
        id: "notifications",
        label: "Digest des notifications",
        foregroundMs: 60_000,
        backgroundMs: 60_000,
        critical: true,
        run: async () => {
          await queryClient.invalidateQueries({ queryKey: ["notifications"], refetchType: "all" });
        },
      },
    ]);
    return () => backgroundEngine.stop();
  }, [tick, positions, engineState, queryClient]);

  return useBackgroundEngineStatus();
}

/** Lecture seule de l'état du moteur d'arrière-plan (pour le monitoring). */
export function useBackgroundEngineStatus(): EngineStatusSnapshot {
  return useSyncExternalStore(
    backgroundEngine.subscribe,
    () => backgroundEngine.getStatus(),
    () => EMPTY,
  );
}

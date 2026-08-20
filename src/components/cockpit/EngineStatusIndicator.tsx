import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { OctagonX, Radio, Snowflake } from "lucide-react";

import { Pill } from "./primitives";
import { getEngineState } from "@/lib/engine.functions";
import { cn } from "@/lib/utils";

/** Indicateur global d'état du moteur : LIVE, FREEZE ou STOP. */
export function useEngineStatus() {
  const fetchState = useServerFn(getEngineState);
  return useQuery({
    queryKey: ["engine", "state"],
    queryFn: () => fetchState({ data: {} }),
    refetchInterval: 15_000,
    refetchIntervalInBackground: true,
  });
}

export function EngineStatusIndicator({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { data } = useEngineStatus();
  const phase = data?.phase ?? "stop";
  const tone = phase === "live" ? "success" : phase === "freeze" ? "info" : "danger";
  const Icon = phase === "live" ? Radio : phase === "freeze" ? Snowflake : OctagonX;

  return (
    <span title={data?.detail ?? ""} className={cn("inline-flex", className)}>
      <Pill tone={tone} className="gap-1.5">
        <Icon className={cn("size-3.5", phase === "live" && "animate-pulse")} />
        <span className="font-semibold tracking-wide">{data?.label ?? "STOP"}</span>
      {compact ? null : (
        <span className="hidden font-normal opacity-80 sm:inline">
          · {data?.openCount ?? 0}/{data?.capacity ?? 0} ordres
        </span>
      )}
      </Pill>
    </span>
  );
}

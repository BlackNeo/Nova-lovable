import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Snowflake } from "lucide-react";
import { toast } from "sonner";

import { useEngineStatus } from "./EngineStatusIndicator";
import { releaseEngineFreeze } from "@/lib/engine.functions";

/** Bandeau global : dès que le moteur est en freeze, un bouton unique le réinitialise. */
export function FreezeAlert() {
  const { data } = useEngineStatus();
  const queryClient = useQueryClient();
  const release = useServerFn(releaseEngineFreeze);

  const reset = useMutation({
    mutationFn: () => release({ data: { reason: "Reset du freeze depuis le bandeau d'alerte" } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["engine"] });
      void queryClient.invalidateQueries({ queryKey: ["positions"] });
      toast.success("Freeze réinitialisé — le moteur repart.");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  if (data?.phase !== "freeze") return null;

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-info/40 bg-info/10 px-4 py-3">
      <Snowflake className="size-4 shrink-0 text-info" />
      <p className="min-w-40 flex-1 text-xs text-foreground">
        Freeze actif · {data.openCount}/{data.capacity} ordres simultanés. {data.stateReason ?? ""}
      </p>
      <button
        onClick={() => reset.mutate()}
        disabled={reset.isPending}
        className="rounded-lg bg-info px-3 py-2 text-xs font-semibold text-info-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {reset.isPending ? "Réinitialisation…" : "Réinitialiser le freeze"}
      </button>
    </div>
  );
}

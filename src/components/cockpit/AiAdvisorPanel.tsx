import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Brain, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Panel, Pill } from "./primitives";
import { getAiRiskAdvice } from "@/lib/ai.functions";
import { dateTime } from "@/lib/format";

const TONE: Record<string, "success" | "warning" | "danger" | "info"> = {
  faible: "success",
  "modéré": "info",
  "élevé": "warning",
  critique: "danger",
};

/**
 * Module AI consultatif : recalcule limites, stratégies et niveau de risque à
 * partir de l'état temps réel du moteur. Aucune modification automatique.
 */
export function AiAdvisorPanel() {
  const ask = useServerFn(getAiRiskAdvice);
  const analysis = useMutation({
    mutationFn: () => ask({ data: {} }),
    onError: (error: Error) => toast.error(error.message),
  });
  const advice = analysis.data;

  return (
    <Panel
      title="Copilote AI · risque et limites"
      subtitle="Analyse à la demande de l'état temps réel : limites de risque, stratégies à ajuster, actions prioritaires. Consultatif — rien n'est appliqué automatiquement."
      action={
        advice ? <Pill tone={TONE[advice.riskLevel] ?? "neutral"} dot>Risque {advice.riskLevel}</Pill> : null
      }
    >
      <button
        onClick={() => analysis.mutate()}
        disabled={analysis.isPending}
        className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {analysis.isPending ? <RefreshCw className="size-4 animate-spin" /> : <Brain className="size-4" />}
        {analysis.isPending ? "Analyse en cours…" : advice ? "Relancer l'analyse" : "Analyser maintenant"}
      </button>

      {advice ? (
        <div className="mt-4 max-w-full space-y-4 text-sm">
          <div>
            <p className="font-medium break-words">{advice.headline}</p>
            <p className="mt-1 text-xs text-muted-foreground break-words">{advice.summary}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">Analyse du {dateTime(advice.generatedAt)}</p>
          </div>

          {advice.limits.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Limites recalculées</p>
              {advice.limits.map((limit) => (
                <div key={limit.label} className="rounded-lg bg-surface-2/60 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium break-words">{limit.label}</span>
                    <span className="text-xs text-muted-foreground">
                      {limit.current} → <span className="text-primary">{limit.suggested}</span>
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground break-words">{limit.rationale}</p>
                </div>
              ))}
            </div>
          ) : null}

          {advice.strategies.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Stratégies</p>
              {advice.strategies.map((item) => (
                <div key={item.strategyId} className="rounded-lg bg-surface-2/60 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone="info">{item.strategyId}</Pill>
                    <span className="text-xs font-medium break-words">{item.action}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground break-words">{item.rationale}</p>
                </div>
              ))}
            </div>
          ) : null}

          {advice.actions.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              {advice.actions.map((action) => (
                <li key={action} className="break-words">{action}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          Le copilote lit le solde, l'entonnoir d'ordres, les motifs de blocage et les garde-fous des dernières 24 h.
        </p>
      )}
    </Panel>
  );
}

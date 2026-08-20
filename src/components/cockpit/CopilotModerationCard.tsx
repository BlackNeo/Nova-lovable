import { Link } from "@tanstack/react-router";
import { Bot, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";

import { Panel, Pill } from "@/components/cockpit/primitives";
import {
  COPILOT_MODES,
  STRATEGY_KEYS,
  STRATEGY_SETTINGS_STORAGE_KEY,
  type CopilotMode,
} from "@/lib/domain/strategy-tuning";
import { cn } from "@/lib/utils";

/**
 * Accès rapide à la modération du Co-pilot depuis le cockpit :
 * un seul choix de mode appliqué à toutes les stratégies.
 */
export function CopilotModerationCard() {
  const [mode, setMode] = useState<CopilotMode | "mixte">("assisted");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STRATEGY_SETTINGS_STORAGE_KEY);
      if (!raw) return;
      const store = JSON.parse(raw) as Record<string, { mode?: CopilotMode }>;
      const modes = STRATEGY_KEYS.map((key) => store[key]?.mode ?? "assisted");
      setMode(modes.every((m) => m === modes[0]) ? modes[0]! : "mixte");
    } catch {
      /* configuration locale illisible : on garde le mode par défaut */
    }
  }, []);

  function apply(next: CopilotMode) {
    setMode(next);
    try {
      const raw = localStorage.getItem(STRATEGY_SETTINGS_STORAGE_KEY);
      const store = raw ? (JSON.parse(raw) as Record<string, Record<string, unknown>>) : {};
      for (const key of STRATEGY_KEYS) store[key] = { ...(store[key] ?? {}), mode: next };
      localStorage.setItem(STRATEGY_SETTINGS_STORAGE_KEY, JSON.stringify(store));
    } catch {
      /* stockage indisponible : le choix reste actif pour la session */
    }
  }

  const current = COPILOT_MODES.find((m) => m.id === mode);

  return (
    <Panel
      title="Modération du Co-pilot"
      subtitle="Un seul réglage pour toutes les stratégies : jusqu'où le Co-pilot peut aller."
      action={
        <Pill tone={mode === "arbiter" ? "warning" : mode === "observation" ? "neutral" : "success"} dot>
          {current?.label ?? "Réglages mixtes"}
        </Pill>
      }
    >
      <div className="grid gap-2 sm:grid-cols-3">
        {COPILOT_MODES.map((option) => (
          <button
            key={option.id}
            onClick={() => apply(option.id)}
            className={cn(
              "rounded-xl border p-3 text-left transition-colors",
              mode === option.id
                ? "border-primary bg-primary/10"
                : "border-border bg-surface-2/50 hover:bg-secondary",
            )}
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              <Bot className="size-4 shrink-0" />
              {option.label}
            </span>
            <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{option.help}</span>
          </button>
        ))}
      </div>
      <Link
        to="/reglages-strategies"
        className="mt-3 inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-secondary"
      >
        <SlidersHorizontal className="size-3.5" /> Réglages détaillés par stratégie
      </Link>
    </Panel>
  );
}

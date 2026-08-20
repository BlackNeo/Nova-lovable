import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/cockpit/AppShell";
import { EmptyState, Panel, Pill, TechnicalDetails } from "@/components/cockpit/primitives";
import { useSession } from "@/hooks/use-session";
import { getPairStrategyConfigs, getStrategies, updatePairStrategy, updateStrategy } from "@/lib/config.functions";
import {
  PAIR_PROFILES,
  STRATEGY_REGISTRY,
  TRACKED_PAIRS,
  marketCostOf,
  strategyOf,
} from "@/lib/domain/strategies";
import type { ParamValue } from "@/lib/domain/strategies";
import { reloadPairStrategies, trackPageView, useAppState } from "@/lib/domain/store";

export const Route = createFileRoute("/_authenticated/strategies")({
  head: () => ({
    meta: [
      { title: "Stratégies — Nova Cockpit" },
      {
        name: "description",
        content:
          "Activation globale et par paire des 5 stratégies, paramétrage fin et suivi des performances simulées.",
      },
      { property: "og:title", content: "Stratégies — Nova Cockpit" },
      { property: "og:description", content: "Matrice paire × stratégie, presets et paramètres par paire." },
    ],
  }),
  component: StrategiesPage,
});

function StrategiesPage() {
  const { can } = useSession();
  const queryClient = useQueryClient();
  const fetchPairs = useServerFn(getPairStrategyConfigs);
  const fetchGlobals = useServerFn(getStrategies);
  const savePair = useServerFn(updatePairStrategy);
  const saveGlobal = useServerFn(updateStrategy);
  const stats = useAppState((s) => s.strategyStats);
  const [selectedPair, setSelectedPair] = useState<string>(TRACKED_PAIRS[0] ?? "BTC-USDC");
  const writable = can("strategies.write") || can("strategies.write_non_sensitive");
  const sensitiveAllowed = can("strategies.write");

  useEffect(() => {
    trackPageView("Stratégies");
  }, []);

  const rows = useQuery({ queryKey: ["pair-strategies"], queryFn: () => fetchPairs() });
  const globals = useQuery({ queryKey: ["strategies-global"], queryFn: () => fetchGlobals() });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["pair-strategies"] });
    void queryClient.invalidateQueries({ queryKey: ["strategies-global"] });
    void reloadPairStrategies();
  };

  const pairMutation = useMutation({
    mutationFn: savePair,
    onSuccess: () => {
      toast.success("Configuration enregistrée");
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const globalMutation = useMutation({
    mutationFn: saveGlobal,
    onSuccess: () => {
      toast.success("Stratégie mise à jour");
      invalidate();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const profile = PAIR_PROFILES[selectedPair];
  const cost = marketCostOf(selectedPair);
  const pairRows = (rows.data ?? []).filter((r) => r.pairCode === selectedPair);

  return (
    <AppShell
      title="Stratégies"
      description="Cinq stratégies, dix paires : activation globale, activation par paire et paramétrage fin."
    >
      <Panel title="Activation globale" subtitle="Un interrupteur coupe la stratégie sur toutes les paires.">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {STRATEGY_REGISTRY.map((strategy) => {
            const global = (globals.data ?? []).find((g) => g.strategy_code === strategy.id);
            const enabled = global?.enabled ?? false;
            const stat = stats[strategy.id];
            return (
              <div key={strategy.id} className="rounded-xl border border-border bg-surface-2/50 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{strategy.label}</p>
                    <p className="text-xs text-muted-foreground">{strategy.purpose}</p>
                  </div>
                  <Pill tone={enabled ? "success" : "neutral"} dot>
                    {enabled ? "Active" : "Coupée"}
                  </Pill>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    {stat
                      ? `${stat.confirmed} confirmés · ${stat.rejected} rejetés · ${stat.netPnlUsd} USD net`
                      : "Aucune évaluation sur cette session"}
                  </span>
                  <button
                    disabled={!writable || globalMutation.isPending}
                    onClick={() =>
                      globalMutation.mutate({ data: { strategyCode: strategy.id, enabled: !enabled } })
                    }
                    className="rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-surface-2 disabled:opacity-50"
                  >
                    {enabled ? "Désactiver" : "Activer"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      <Panel title="Univers de paires" subtitle="Sélectionnez une paire pour configurer ses stratégies.">
        <div className="flex flex-wrap gap-2">
          {TRACKED_PAIRS.map((pair) => (
            <button
              key={pair}
              onClick={() => setSelectedPair(pair)}
              className={`rounded-lg border px-3 py-1.5 text-xs ${
                pair === selectedPair
                  ? "border-primary bg-primary/15 text-primary"
                  : "border-border hover:bg-surface-2"
              }`}
            >
              {pair}
            </button>
          ))}
        </div>
        {profile ? (
          <TechnicalDetails label="Profil de la paire">
            <div>class = {profile.class}</div>
            <div>volatility = {profile.volatility}</div>
            <div>liquidity = {profile.liquidity}</div>
            <div>styleFit = {profile.tradingStyleFit.join(", ")}</div>
            <div>spreadRate = {cost.spreadRate}</div>
            <div>slippageRate = {cost.slippageRate}</div>
          </TechnicalDetails>
        ) : null}
      </Panel>

      {rows.isLoading ? (
        <Panel title={selectedPair} subtitle="Chargement de la configuration…">
          <EmptyState title="Chargement" description="Récupération de la matrice paire × stratégie." />
        </Panel>
      ) : (
        STRATEGY_REGISTRY.map((strategy) => {
          const row = pairRows.find((r) => r.strategyId === strategy.id);
          if (!row) return null;
          return (
            <PairStrategyCard
              key={strategy.id}
              pairCode={selectedPair}
              strategyId={strategy.id}
              label={strategy.label}
              enabled={row.enabled}
              priorityRank={row.priorityRank}
              params={row.params}
              writable={writable}
              sensitiveAllowed={sensitiveAllowed}
              pending={pairMutation.isPending}
              onSave={(payload) => pairMutation.mutate({ data: payload })}
            />
          );
        })
      )}
    </AppShell>
  );
}

interface SavePayload {
  pairCode: string;
  strategyId: string;
  enabled?: boolean;
  priorityRank?: number;
  params?: Record<string, ParamValue>;
}

function PairStrategyCard({
  pairCode,
  strategyId,
  label,
  enabled,
  priorityRank,
  params,
  writable,
  sensitiveAllowed,
  pending,
  onSave,
}: {
  pairCode: string;
  strategyId: string;
  label: string;
  enabled: boolean;
  priorityRank: number;
  params: Record<string, ParamValue>;
  writable: boolean;
  sensitiveAllowed: boolean;
  pending: boolean;
  onSave: (payload: SavePayload) => void;
}) {
  const definition = strategyOf(strategyId);
  const [draft, setDraft] = useState<Record<string, ParamValue>>(params);

  useEffect(() => {
    setDraft(params);
  }, [params, pairCode]);

  if (!definition) return null;

  return (
    <Panel
      title={`${label} — ${pairCode}`}
      subtitle={definition.purpose}
      action={
        <div className="flex items-center gap-2">
          <Pill tone={enabled ? "success" : "neutral"} dot>
            {enabled ? `Priorité ${priorityRank}` : "Inactive sur la paire"}
          </Pill>
          <button
            disabled={!writable || pending}
            onClick={() => onSave({ pairCode, strategyId, enabled: !enabled })}
            className="rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-surface-2 disabled:opacity-50"
          >
            {enabled ? "Désactiver" : "Activer"}
          </button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {definition.paramsSchema.map((field) => {
          const locked = !writable || (field.sensitive === true && !sensitiveAllowed);
          const value = draft[field.key];
          return (
            <label key={field.key} className="block rounded-xl border border-border bg-surface-2/40 p-3">
              <span className="flex items-center justify-between text-[11px] uppercase tracking-wide text-muted-foreground">
                {field.label}
                {field.sensitive ? <Pill tone="warning">sensible</Pill> : null}
              </span>
              {field.type === "boolean" ? (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => setDraft((prev) => ({ ...prev, [field.key]: !(value === true) }))}
                  className="mt-2 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-surface-2 disabled:opacity-50"
                >
                  {value === true ? "Activé" : "Désactivé"}
                </button>
              ) : field.type === "select" ? (
                <select
                  disabled={locked}
                  value={String(value ?? field.options?.[0] ?? "")}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  className="mt-2 w-full rounded-lg border border-border bg-surface-1 px-2 py-1.5 text-sm disabled:opacity-50"
                >
                  {(field.options ?? []).map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="number"
                    inputMode="decimal"
                    disabled={locked}
                    {...(field.min === undefined ? {} : { min: field.min })}
                    {...(field.max === undefined ? {} : { max: field.max })}
                    {...(field.step === undefined ? {} : { step: field.step })}
                    value={typeof value === "number" ? value : ""}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, [field.key]: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-border bg-surface-1 px-2 py-1.5 text-sm disabled:opacity-50"
                  />
                  {field.suffix ? <span className="text-xs text-muted-foreground">{field.suffix}</span> : null}
                </div>
              )}
            </label>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          disabled={!writable || pending}
          onClick={() => onSave({ pairCode, strategyId, params: draft })}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          Enregistrer les paramètres
        </button>
        <button
          disabled={!writable || pending}
          onClick={() => setDraft(params)}
          className="rounded-lg border border-border px-4 py-2 text-sm hover:bg-surface-2 disabled:opacity-50"
        >
          Annuler les modifications
        </button>
        {!writable ? <Pill tone="neutral">Lecture seule</Pill> : null}
      </div>
    </Panel>
  );
}

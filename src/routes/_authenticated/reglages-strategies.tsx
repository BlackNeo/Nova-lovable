import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Bot, Check, Gauge, History, RotateCcw, ShieldCheck, Sparkles, Wand2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { Panel, Pill, StatCard, TechnicalDetails } from "@/components/cockpit/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { getSimulationStore } from "@/lib/simulation.functions";
import { buildFunnelStats } from "@/lib/domain/strategy-funnel";
import {
  COPILOT_MODES,
  HARD_SAFETY_RULES,
  RECOMMENDED_PROFILES,
  SETTING_GROUPS,
  SETTING_SPECS,
  STRATEGY_KEYS,
  STRATEGY_LABELS,
  STRATEGY_SETTINGS_STORAGE_KEY,
  applyAdjustments,
  copilotTune,
  defaultSettings,
  liveGuidance,

  stuckRatio,
  type Adjustment,
  type CopilotMode,
  type FunnelStats,
  type NumericSettingKey,
  type StrategyKey,
  type StrategySettings,
} from "@/lib/domain/strategy-tuning";

export const Route = createFileRoute("/_authenticated/reglages-strategies")({
  head: () => ({
    meta: [
      { title: "Réglages par stratégie — Nova Cockpit" },
      {
        name: "description",
        content:
          "Configurer chaque stratégie indépendamment : seuils manuels, mode Co-pilot, profil recommandé par les simulations et journal des ajustements automatiques.",
      },
      { property: "og:title", content: "Réglages par stratégie — Nova Cockpit" },
      {
        property: "og:description",
        content: "Un panneau de réglages dédié par stratégie, piloté ou assisté par le Co-pilot AI.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: StrategySettingsPage,
});

const STORAGE_KEY = STRATEGY_SETTINGS_STORAGE_KEY;

interface StrategyState {
  settings: StrategySettings;
  mode: CopilotMode;
  log: { at: string; direction: string; rationale: string; adjustments: Adjustment[] }[];
}

type Store = Record<StrategyKey, StrategyState>;

function initialStore(): Store {
  return Object.fromEntries(
    STRATEGY_KEYS.map((key) => [key, { settings: defaultSettings(key), mode: "assisted" as CopilotMode, log: [] }]),
  ) as unknown as Store;
}

function fmt(value: number, unit: string) {
  if (!Number.isFinite(value)) return "—";
  if (unit === "USD") return `${value.toLocaleString("fr-FR")} $`;
  if (unit === "pts") return `${value} pts`;
  if (unit === "") return String(value);
  return `${value}${unit}`;
}

function StrategySettingsPage() {
  const [active, setActive] = useState<StrategyKey>("pullback");
  const [store, setStore] = useState<Store>(initialStore);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setStore({ ...initialStore(), ...(JSON.parse(raw) as Store) });
    } catch {
      /* configuration locale illisible : on garde les valeurs par défaut */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  }, [store, hydrated]);

  const fetchStore = useServerFn(getSimulationStore);
  const simulation = useQuery({
    queryKey: ["simulation-store", "strategy-settings"],
    queryFn: () => fetchStore({ data: {} }),
    refetchInterval: 30_000,
  });

  const funnels = useMemo(() => {
    const data = simulation.data;
    return buildFunnelStats({
      orders: [...(data?.openSimOrders ?? []), ...(data?.closedSimOrders ?? [])].map((order) => ({
        strategyId: order.strategyId,
        status: order.status,
      })),
      rejections: (data?.aggregatedRejections ?? []).map((r) => ({ reason: r.reason, count: r.count })),
    });
  }, [simulation.data]);

  const state = store[active];
  const stats: FunnelStats = funnels[active];
  const recommended = RECOMMENDED_PROFILES[active];
  const guidance = useMemo(() => liveGuidance(state.settings, stats), [state.settings, stats]);
  const proposal = useMemo(
    () => copilotTune({ strategy: active, settings: state.settings, stats, mode: state.mode }),
    [active, state.settings, state.mode, stats],
  );

  function patch(next: Partial<StrategyState>) {
    setStore((current) => ({ ...current, [active]: { ...current[active], ...next } }));
  }

  function setNumber(key: NumericSettingKey, value: number) {
    patch({ settings: { ...state.settings, [key]: value } });
  }

  function setPairs(field: "favoredPairs" | "restrictedPairs", raw: string) {
    patch({
      settings: {
        ...state.settings,
        [field]: raw
          .split(/[,\s]+/)
          .map((pair) => pair.trim().toUpperCase())
          .filter(Boolean),
      },
    });
  }

  function applyProposal() {
    if (proposal.adjustments.length === 0) return;
    patch({
      settings: applyAdjustments(state.settings, proposal.adjustments),
      log: [
        {
          at: new Date().toISOString(),
          direction: proposal.direction,
          rationale: proposal.rationale,
          adjustments: proposal.adjustments,
        },
        ...state.log,
      ].slice(0, 12),
    });
  }

  function applyRecommended() {
    patch({
      settings: {
        ...recommended.settings,
        favoredPairs: [...recommended.settings.favoredPairs],
        restrictedPairs: [...recommended.settings.restrictedPairs],
      },
      log: [
        {
          at: new Date().toISOString(),
          direction: "profil",
          rationale: `Profil recommandé appliqué : ${recommended.summary}`,
          adjustments: [],
        },
        ...state.log,
      ].slice(0, 12),
    });
  }

  const stuck = stuckRatio(stats);
  const deviations = SETTING_SPECS.filter((spec) => state.settings[spec.key] !== recommended.settings[spec.key]);

  return (
    <AppShell
      title="Réglages par stratégie"
      description="Un jeu de seuils par stratégie, ajustable à la main ou par le Co-pilot AI"
    >
      <div className="flex max-w-full flex-col gap-4">
        <nav className="panel flex max-w-full flex-wrap gap-2 p-2">
          {STRATEGY_KEYS.map((key) => {
            const isActive = key === active;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActive(key)}
                className={
                  "rounded-lg border px-3 py-2 text-sm font-medium transition-colors " +
                  (isActive
                    ? "border-primary/40 bg-primary/15 text-primary"
                    : "border-border text-muted-foreground hover:bg-secondary")
                }
              >
                {STRATEGY_LABELS[key]}
              </button>
            );
          })}
        </nav>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Setups détectés"
            value={stats.detected}
            hint="dernier cycle de simulation"
            icon={<Gauge className="size-4" />}
          />
          <StatCard
            label="Restés filtrés"
            value={`${Math.round(stuck * 100)} %`}
            hint={`${stats.filtered} setup(s) jamais proposés`}
            tone={stuck >= 0.7 ? "danger" : stuck >= 0.45 ? "warning" : "success"}
          />
          <StatCard label="Offres" value={stats.offered} hint="passées à l'arbitrage" tone="info" />
          <StatCard
            label="Mode Co-pilot"
            value={COPILOT_MODES.find((m) => m.id === state.mode)?.label ?? "—"}
            hint={proposal.direction === "hold" ? "aucun ajustement en attente" : `${proposal.adjustments.length} ajustement(s) proposé(s)`}
            tone={state.mode === "observation" ? "neutral" : "primary"}
            icon={<Bot className="size-4" />}
          />
        </div>

        <Panel
          title="1 · Réglages manuels"
          subtitle={`${STRATEGY_LABELS[active]} — les valeurs qui s'écartent du profil recommandé sont signalées.`}
          action={
            <Button variant="outline" size="sm" onClick={() => patch({ settings: defaultSettings(active) })}>
              <RotateCcw className="size-4" /> Valeurs par défaut
            </Button>
          }
        >
          <div className="grid gap-4 lg:grid-cols-2">
            {SETTING_GROUPS.map((group) => {
              const specs = SETTING_SPECS.filter((spec) => spec.group === group);
              if (specs.length === 0) return null;
              return (
                <div key={group} className="rounded-lg border border-border p-3">
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group}</h3>
                  <div className="flex flex-col gap-3">
                    {specs.map((spec) => {
                      const value = state.settings[spec.key];
                      const reference = recommended.settings[spec.key];
                      const changed = value !== reference;
                      const outOfSafe = value < spec.safeMin || value > spec.safeMax;
                      return (
                        <label key={spec.key} className="flex flex-col gap-1">
                          <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span className="break-words">{spec.label}</span>
                            {changed ? (
                              <span className="font-mono text-xs text-warning">
                                profil {fmt(reference, spec.unit)} → {fmt(value, spec.unit)}
                              </span>
                            ) : (
                              <span className="font-mono text-xs text-muted-foreground">{spec.unit || "valeur"}</span>
                            )}
                          </span>
                          <Input
                            type="number"
                            inputMode="decimal"
                            step={spec.step}
                            min={spec.min}
                            max={spec.max}
                            value={Number.isFinite(value) ? value : ""}
                            onChange={(event) => setNumber(spec.key, Number(event.target.value))}
                            className="tabular-nums"
                          />
                          <span className="text-xs break-words text-muted-foreground">
                            {spec.help}
                            {outOfSafe ? " · hors plage d'auto-ajustement du Co-pilot" : ""}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            <div className="rounded-lg border border-border p-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Paires</h3>
              <div className="flex flex-col gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-sm">Paires privilégiées</span>
                  <Input
                    value={state.settings.favoredPairs.join(", ")}
                    onChange={(event) => setPairs("favoredPairs", event.target.value)}
                    placeholder="SOLUSDC, XRPUSDC"
                  />
                  <span className="text-xs text-muted-foreground">
                    Seuils assouplis en priorité sur ces paires quand la structure de marché reste propre.
                  </span>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-sm">Paires restreintes</span>
                  <Input
                    value={state.settings.restrictedPairs.join(", ")}
                    onChange={(event) => setPairs("restrictedPairs", event.target.value)}
                    placeholder="BTCUSDC"
                  />
                  <span className="text-xs text-muted-foreground">
                    Aucun repêchage du Co-pilot : ces paires restent soumises aux seuils stricts.
                  </span>
                </label>
                <div className="flex items-start justify-between gap-3 rounded-lg border border-border/60 p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Repêchage si un seul filtre échoue</p>
                    <p className="text-xs break-words text-muted-foreground">
                      Autorise le Co-pilot à arbitrer un setup bloqué par un unique filtre souple.
                    </p>
                  </div>
                  <Switch
                    checked={state.settings.allowSingleFilterOverride}
                    onCheckedChange={(checked) =>
                      patch({ settings: { ...state.settings, allowSingleFilterOverride: checked } })
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        </Panel>

        <Panel
          title="2 · Contrôle du Co-pilot"
          subtitle="Le Co-pilot gère le paquet complet de réglages de la stratégie, pas seulement un champ isolé."
          action={
            <Pill tone={proposal.direction === "loosen" ? "warning" : proposal.direction === "tighten" ? "info" : "success"}>
              {proposal.direction === "loosen"
                ? "assouplissement"
                : proposal.direction === "tighten"
                  ? "resserrement"
                  : "stable"}
            </Pill>
          }
        >
          <div className="grid gap-2 sm:grid-cols-3">
            {COPILOT_MODES.map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => patch({ mode: mode.id })}
                className={
                  "flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors " +
                  (state.mode === mode.id
                    ? "border-primary/40 bg-primary/10"
                    : "border-border hover:bg-secondary")
                }
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  {state.mode === mode.id ? <Check className="size-4 text-primary" /> : <Bot className="size-4" />}
                  {mode.label}
                </span>
                <span className="text-xs break-words text-muted-foreground">{mode.help}</span>
              </button>
            ))}
          </div>

          <p className="mt-3 text-sm break-words text-muted-foreground">{proposal.rationale}</p>

          {proposal.adjustments.length > 0 ? (
            <ul className="mt-3 flex flex-col gap-2">
              {proposal.adjustments.map((adjustment) => (
                <li key={adjustment.key} className="rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium break-words">{adjustment.label}</span>
                    <span className="font-mono text-xs tabular-nums">
                      {fmt(adjustment.from, adjustment.unit)} → {fmt(adjustment.to, adjustment.unit)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs break-words text-muted-foreground">{adjustment.reason}</p>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={applyProposal} disabled={proposal.adjustments.length === 0}>
              <Wand2 className="size-4" /> Appliquer l'ajustement du Co-pilot
            </Button>
          </div>

          <TechnicalDetails label="Règles de sécurité non négociables">
            <ul className="flex flex-col gap-1">
              {HARD_SAFETY_RULES.map((rule) => (
                <li key={rule} className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0" /> <span className="break-words">{rule}</span>
                </li>
              ))}
            </ul>
          </TechnicalDetails>
        </Panel>

        <Panel
          title="3 · Profil recommandé par les simulations"
          subtitle="Enseignements des sessions de mercredi et jeudi."
          action={
            <Button variant="outline" size="sm" onClick={applyRecommended} disabled={deviations.length === 0}>
              <Sparkles className="size-4" /> Appliquer le profil
            </Button>
          }
        >
          <p className="text-sm break-words">{recommended.summary}</p>
          <ul className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
            {recommended.lessons.map((lesson) => (
              <li key={lesson} className="break-words">
                • {lesson}
              </li>
            ))}
          </ul>
          <div className="mt-3 max-w-full overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pr-3">Paramètre</th>
                  <th className="py-2 pr-3">Actuel</th>
                  <th className="py-2 pr-3">Recommandé</th>
                  <th className="py-2">Plage sûre</th>
                </tr>
              </thead>
              <tbody>
                {deviations.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-3 text-muted-foreground">
                      Les réglages courants correspondent au profil recommandé.
                    </td>
                  </tr>
                ) : (
                  deviations.map((spec) => (
                    <tr key={spec.key} className="border-b border-border/60 last:border-0">
                      <td className="py-2 pr-3 break-words">{spec.label}</td>
                      <td className="py-2 pr-3 font-mono tabular-nums">{fmt(state.settings[spec.key], spec.unit)}</td>
                      <td className="py-2 pr-3 font-mono tabular-nums">
                        {fmt(recommended.settings[spec.key], spec.unit)}
                      </td>
                      <td className="py-2 font-mono text-xs tabular-nums text-muted-foreground">
                        {fmt(spec.safeMin, spec.unit)} – {fmt(spec.safeMax, spec.unit)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel
          title="4 · Comportement en direct"
          subtitle="Pourquoi la stratégie est trop stricte ou trop permissive, et ce que fait le Co-pilot."
          action={<Pill tone={simulation.isError ? "danger" : "neutral"}>{simulation.isError ? "données indisponibles" : "cycle courant"}</Pill>}
        >
          <ul className="flex flex-col gap-2">
            {guidance.map((item) => (
              <li
                key={item.verdict}
                className={
                  "rounded-lg border p-3 " +
                  (item.tone === "danger"
                    ? "border-destructive/40 bg-destructive/10"
                    : item.tone === "warning"
                      ? "border-warning/40 bg-warning/10"
                      : item.tone === "success"
                        ? "border-success/40 bg-success/10"
                        : "border-info/40 bg-info/10")
                }
              >
                <p className="text-sm font-semibold break-words">{item.verdict}</p>
                <p className="text-xs break-words text-muted-foreground">{item.detail}</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs break-words text-muted-foreground">
            {state.mode === "observation"
              ? "Co-pilot en observation : les seuils restent exactement ceux définis à la main."
              : proposal.direction === "loosen"
                ? "Co-pilot en train de détendre les filtres responsables du blocage."
                : proposal.direction === "tighten"
                  ? "Co-pilot en train de resserrer pour éviter les offres non converties."
                  : "Co-pilot stable : les filtres ne bloquent pas la formation d'offres."}
          </p>
        </Panel>

        <Panel
          title="5 · Derniers ajustements automatiques"
          subtitle="Chaque changement est expliqué en langage clair et réversible."
          action={
            state.log.length > 0 ? (
              <Button variant="outline" size="sm" onClick={() => patch({ log: [] })}>
                <History className="size-4" /> Vider le journal
              </Button>
            ) : null
          }
        >
          {state.log.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun ajustement appliqué pour cette stratégie.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {state.log.map((entry) => (
                <li key={entry.at} className="rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={entry.direction === "loosen" ? "warning" : entry.direction === "tighten" ? "info" : "primary"}>
                      {entry.direction === "loosen"
                        ? "assouplissement"
                        : entry.direction === "tighten"
                          ? "resserrement"
                          : "profil recommandé"}
                    </Pill>
                    <span className="font-mono text-xs text-muted-foreground">
                      {new Date(entry.at).toLocaleString("fr-FR")}
                    </span>
                  </div>
                  <p className="mt-1 text-xs break-words text-muted-foreground">{entry.rationale}</p>
                  {entry.adjustments.map((adjustment) => (
                    <p key={adjustment.key} className="mt-1 font-mono text-xs break-words">
                      {adjustment.label} · {fmt(adjustment.from, adjustment.unit)} → {fmt(adjustment.to, adjustment.unit)}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Export du paquet de réglages" subtitle="Contenu appliqué à la stratégie sélectionnée.">
          <TechnicalDetails label="Afficher le JSON">
            <pre className="max-h-96 max-w-full overflow-auto rounded-lg bg-secondary/40 p-3 font-mono text-xs whitespace-pre-wrap break-all">
              {JSON.stringify({ strategy: active, mode: state.mode, settings: state.settings }, null, 2)}
            </pre>
          </TechnicalDetails>
        </Panel>
      </div>
    </AppShell>
  );
}

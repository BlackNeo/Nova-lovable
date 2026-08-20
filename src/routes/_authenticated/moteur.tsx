import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { Panel, Pill, StatCard } from "@/components/cockpit/primitives";
import {
  ENGINE_PHASES,
  ENGINE_PHASE_HINTS,
  ENGINE_PHASE_LABELS,
} from "@/lib/domain/order-events";
import {
  CONFIGURED_PAIRS_FROM_STRATEGY_CONFIG,
  CONFIG_VERSION,
  EXECUTION_DEFAULTS,
  FIELD_GROUPS,
  NUMERIC_FIELD_LABELS,
  PROVIDER_CONFIG,
  QUOTE_ASSET,
  STRATEGY_CODES,
  STRATEGY_CODE_TO_ENGINE,
  STRATEGY_LABELS,
  STRATEGY_PURPOSE,
  TIMEFRAMES,
  activeStrategyMatrix,
  globalDefaultsOf,
  overridesOf,
  symbolConfigOf,
  symbolOfPair,
  type NumericConfigKey,
  type StrategyCode,
} from "@/lib/domain/strategy-config";
import { getCanonicalProviderState } from "@/lib/providers.functions";

export const Route = createFileRoute("/_authenticated/moteur")({
  head: () => ({
    meta: [
      { title: "Configuration moteur Binance — Nova Cockpit" },
      {
        name: "description",
        content:
          "Configuration provider → symbole → stratégie du moteur Binance Spot USDC : filtres d'exécution, seuils de liquidité, cooldowns et phases de signal.",
      },
      { property: "og:title", content: "Configuration moteur Binance — Nova Cockpit" },
      {
        property: "og:description",
        content: "Paramétrage hiérarchique des stratégies Binance Spot USDC et lecture des filtres d'échange en direct.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MoteurPage,
});

const TABS = ["Provider", "Paires", "Stratégies", "Phases"] as const;
type Tab = (typeof TABS)[number];

function num(value: number, suffix?: string) {
  const formatted = Number.isInteger(value) ? value.toString() : value.toString();
  return suffix ? `${formatted} ${suffix}` : formatted;
}

function MoteurPage() {
  const [tab, setTab] = useState<Tab>("Provider");
  const [strategy, setStrategy] = useState<StrategyCode>("PULLBACK");
  const fetchState = useServerFn(getCanonicalProviderState);
  const { data: canonical } = useQuery({
    queryKey: ["canonical-provider-state", "moteur"],
    queryFn: () => fetchState(),
    refetchInterval: 30_000,
  });
  const matrix = useMemo(() => activeStrategyMatrix(), []);
  const rules = canonical?.rules ?? [];

  return (
    <AppShell
      title="Configuration moteur"
      description={`${PROVIDER_CONFIG.label} — config ${CONFIG_VERSION}, cotation ${QUOTE_ASSET}, aucune conversion USD fictive.`}
    >
      <div className="grid w-full max-w-full gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Provider" value={PROVIDER_CONFIG.label} hint={`Solde source : ${EXECUTION_DEFAULTS.balanceSource}`} />
          <StatCard label="Devise de cotation" value={QUOTE_ASSET} hint="Toute taille d'ordre est exprimée dans cette devise." />
          <StatCard
            label="Paires actives"
            value={String(CONFIGURED_PAIRS_FROM_STRATEGY_CONFIG.length)}
            hint={CONFIGURED_PAIRS_FROM_STRATEGY_CONFIG.join(" · ")}
          />
          <StatCard
            label="Timeframes"
            value={`${TIMEFRAMES.entry} / ${TIMEFRAMES.confirmation} / ${TIMEFRAMES.regime}`}
            hint="Entrée / confirmation / régime"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {TABS.map((item) => (
            <button
              key={item}
              onClick={() => setTab(item)}
              className={`rounded-full border px-3 py-1.5 text-xs transition ${
                tab === item ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-secondary"
              }`}
            >
              {item}
            </button>
          ))}
        </div>

        {tab === "Provider" ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Exécution" subtitle="Réglages appliqués à chaque intention d'ordre.">
              <dl className="grid gap-2 text-sm">
                <Row label="exchangeInfo dynamique" value={EXECUTION_DEFAULTS.dynamicExchangeInfo ? "Oui" : "Non"} />
                <Row label="Source du capital" value={EXECUTION_DEFAULTS.balanceSource} />
                <Row label="Spread max. par défaut" value={num(EXECUTION_DEFAULTS.maxSpreadPctDefault, "%")} />
                <Row label="Edge net minimum" value={num(EXECUTION_DEFAULTS.minExpectedNetEdgePctDefault, "%")} />
                <Row label="Marge de slippage" value={num(EXECUTION_DEFAULTS.slippageBufferPct, "%")} />
                <Row label="Marge de frais" value={num(EXECUTION_DEFAULTS.feesBufferPct, "%")} />
              </dl>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {EXECUTION_DEFAULTS.applyFilters.map((filter) => (
                  <Pill key={filter} tone="info">
                    {filter}
                  </Pill>
                ))}
              </div>
            </Panel>

            <Panel
              title="Filtres Binance en direct"
              subtitle={
                canonical
                  ? `Solde libre ${canonical.freeBalanceUsd} ${QUOTE_ASSET} — ${canonical.tradingBlocked ? "trading bloqué" : "trading autorisé"}.`
                  : "Chargement de l'état du provider…"
              }
            >
              <div className="w-full overflow-x-auto">
                <table className="w-full table-fixed text-xs">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="w-1/5 py-1 text-left">Paire</th>
                      <th className="py-1 text-right">tickSize</th>
                      <th className="py-1 text-right">stepSize</th>
                      <th className="py-1 text-right">minNotional</th>
                      <th className="py-1 text-right">Tradable</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {CONFIGURED_PAIRS_FROM_STRATEGY_CONFIG.map((pair) => {
                      const rule = rules.find((r) => r.pair === pair);
                      return (
                        <tr key={pair} className="border-t border-border/50">
                          <td className="py-1 break-words">{pair}</td>
                          <td className="py-1 text-right">{rule ? rule.tickSize : "—"}</td>
                          <td className="py-1 text-right">{rule ? rule.lotSize : "—"}</td>
                          <td className="py-1 text-right">{rule ? rule.minNotional : "—"}</td>
                          <td className="py-1 text-right">
                            <Pill tone={rule?.active ? "success" : "warning"}>{rule?.active ? "Oui" : "Inconnu"}</Pill>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        ) : null}

        {tab === "Paires" ? (
          <div className="grid gap-3 md:grid-cols-2">
            {CONFIGURED_PAIRS_FROM_STRATEGY_CONFIG.map((pair) => {
              const config = symbolConfigOf(pair);
              if (!config) return null;
              return (
                <Panel key={pair} title={`${symbolOfPair(pair)} · ${pair}`} subtitle={config.enabled ? "Symbole actif" : "Symbole désactivé"}>
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {config.activeStrategies.map((code) => (
                      <Pill key={code} tone="primary">
                        {STRATEGY_LABELS[code]}
                      </Pill>
                    ))}
                  </div>
                  <div className="grid gap-1.5 text-xs">
                    {config.activeStrategies.map((code) => {
                      const params = config.strategyConfigs[code];
                      if (!params) return null;
                      return (
                        <div key={code} className="rounded-lg border border-border/60 bg-surface-2/40 px-2 py-1.5 break-words">
                          <div className="font-medium">{STRATEGY_LABELS[code]}</div>
                          <div className="text-muted-foreground">
                            TP {params.tpPct}% · SL {params.slPct}% · edge net ≥ {params.minExpectedNetEdgePct}% · spread ≤ {params.maxSpreadPct}% ·
                            volume 1m ≥ {params.minQuoteVolume1m} {QUOTE_ASSET} · profondeur ≥ {params.minDepthUsd} {QUOTE_ASSET}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Panel>
              );
            })}
          </div>
        ) : null}

        {tab === "Stratégies" ? (
          <div className="grid gap-4">
            <div className="flex flex-wrap gap-2">
              {STRATEGY_CODES.map((code) => (
                <button
                  key={code}
                  onClick={() => setStrategy(code)}
                  className={`rounded-full border px-3 py-1.5 text-xs transition ${
                    strategy === code ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-secondary"
                  }`}
                >
                  {STRATEGY_LABELS[code]}
                </button>
              ))}
            </div>
            <StrategySection code={strategy} />
          </div>
        ) : null}

        {tab === "Phases" ? (
          <Panel
            title="Phases du pipeline"
            subtitle="Chaque signal traverse ces étapes ; le cockpit et les logs affichent la phase atteinte."
          >
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ENGINE_PHASES.map((phase) => (
                <div key={phase} className="rounded-lg border border-border/60 bg-surface-2/40 px-3 py-2">
                  <div className="text-sm font-medium">{ENGINE_PHASE_LABELS[phase]}</div>
                  <div className="text-xs text-muted-foreground break-words">{ENGINE_PHASE_HINTS[phase]}</div>
                </div>
              ))}
            </div>
            <div className="mt-3 text-xs text-muted-foreground">
              {matrix.length} couples paire/stratégie actifs : {matrix.map((row) => `${row.pair} · ${STRATEGY_LABELS[row.code]}`).join(" — ")}
            </div>
          </Panel>
        ) : null}
      </div>
    </AppShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/40 pb-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words text-right font-medium">{value}</dd>
    </div>
  );
}

function StrategySection({ code }: { code: StrategyCode }) {
  const globals = globalDefaultsOf(code);
  const pairs = CONFIGURED_PAIRS_FROM_STRATEGY_CONFIG.filter((pair) =>
    symbolConfigOf(pair)?.activeStrategies.includes(code),
  );
  const keys = Object.keys(NUMERIC_FIELD_LABELS) as NumericConfigKey[];

  return (
    <div className="grid gap-4">
      <Panel title={STRATEGY_LABELS[code]} subtitle={STRATEGY_PURPOSE[code]}>
        <div className="mb-3 flex flex-wrap gap-1.5">
          <Pill tone="neutral">Identifiant moteur : {STRATEGY_CODE_TO_ENGINE[code]}</Pill>
          {pairs.length > 0 ? pairs.map((pair) => <Pill key={pair} tone="primary">{pair}</Pill>) : <Pill tone="warning">Aucune paire</Pill>}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {FIELD_GROUPS.map((group) => (
            <div key={group} className="rounded-lg border border-border/60 bg-surface-2/40 px-3 py-2">
              <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">{group}</div>
              <dl className="grid gap-1 text-sm">
                {keys
                  .filter((key) => NUMERIC_FIELD_LABELS[key].group === group)
                  .map((key) => (
                    <Row
                      key={key}
                      label={NUMERIC_FIELD_LABELS[key].label}
                      value={num(globals[key], NUMERIC_FIELD_LABELS[key].suffix)}
                    />
                  ))}
              </dl>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Surcharges par paire" subtitle="Écarts appliqués par rapport aux valeurs globales de la stratégie.">
        {pairs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Stratégie non affectée à une paire.</p>
        ) : (
          <div className="grid gap-2">
            {pairs.map((pair) => {
              const rows = overridesOf(pair, code);
              return (
                <div key={pair} className="rounded-lg border border-border/60 bg-surface-2/40 px-3 py-2">
                  <div className="text-sm font-medium">{pair}</div>
                  {rows.length === 0 ? (
                    <div className="text-xs text-muted-foreground">Aucun écart : la paire suit les valeurs globales.</div>
                  ) : (
                    <ul className="mt-1 grid gap-1 text-xs sm:grid-cols-2">
                      {rows.map((row) => (
                        <li key={row.key} className="flex items-center justify-between gap-2 break-words">
                          <span className="text-muted-foreground">{NUMERIC_FIELD_LABELS[row.key].label}</span>
                          <span className="tabular-nums">
                            {num(row.global, NUMERIC_FIELD_LABELS[row.key].suffix)} → <strong>{num(row.pair, NUMERIC_FIELD_LABELS[row.key].suffix)}</strong>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

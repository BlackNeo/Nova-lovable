import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, HelpCircle, XCircle } from "lucide-react";
import { useState, type ReactNode } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { AutoFavoredCard } from "@/components/cockpit/AutoFavoredCard";
import { JsonConfigAudit } from "@/components/cockpit/JsonConfigAudit";
import { Panel, Pill, TechnicalDetails } from "@/components/cockpit/primitives";
import { ENVIRONMENT_LIST } from "@/lib/domain/environments";
import {
  computeSelectedCapital,
  configValidation,
  setEnvironment,
  updateConfig,
  updateStrategy,
  useAppState,
} from "@/lib/domain/store";
import { usd } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/configuration")({
  head: () => ({
    meta: [
      { title: "Configuration — Nova Cockpit" },
      {
        name: "description",
        content: "Provider, devises, capital, stratégies, risque, cooldowns, monitoring, logs et notifications.",
      },
      { property: "og:title", content: "Configuration — Nova Cockpit" },
      { property: "og:description", content: "Réglages simples ou avancés, validés contre Bitpanda Fusion." },
    ],
  }),
  component: ConfigurationPage,
});

function ConfigurationPage() {
  const state = useAppState((s) => s);
  const { config, canonical } = state;
  const [advanced, setAdvanced] = useState(false);
  const validation = configValidation(state);
  const preview = computeSelectedCapital(config, canonical.grossBalanceUsd);

  return (
    <AppShell
      title="Configuration"
      description="Réglez le comportement du moteur en mode simple, ou ouvrez le mode avancé pour les paramètres fins."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Pill tone={validation.valid ? "success" : "danger"} dot>
          {validation.valid ? "Configuration cohérente avec Bitpanda" : `${validation.issues.length} incohérence(s)`}
        </Pill>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} />
          Mode avancé
        </label>
      </div>

      {!validation.valid ? (
        <Panel title="Sauvegarde bloquée" subtitle="Corrigez ces points pour appliquer la configuration.">
          <ul className="space-y-2 text-sm">
            {validation.issues.map((i) => (
              <li key={i} className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
                <XCircle className="mt-0.5 size-4 shrink-0" /> {i}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <AutoFavoredCard />

      <Section
        title="Provider Bitpanda"
        help="Bitpanda Fusion est le seul provider autorisé. Aucune autre intégration n'est possible."
      >
        <Field label="Provider" value={config.provider.name} />
        <Field label="Clé API attendue" value={config.provider.apiKeyLabel} />
        <Field label="Mode" value={config.provider.readFirst ? "Lecture d'abord (read-first)" : "Lecture / écriture"} />
        {advanced ? (
          <NumberInput
            label="Timeout provider (ms)"
            value={config.provider.timeoutMs}
            onChange={(v) => updateConfig({ provider: { ...config.provider, timeoutMs: v } }, "timeout provider")}
          />
        ) : null}
      </Section>

      <Section title="Devises et paires" help="La devise de référence est USD, côté métier comme côté provider.">
        <Field label="Devise de référence" value={config.quoteCurrency} />
        <Field label="Format provider" value="BASE-USDC (ex. BTC-USDC)" />
        <Field label="Paires actives" value={`${state.pairs.length} / 10`} />
      </Section>

      <Section title="Capital et exposition" help="Vous choisissez la part du solde brut réellement mobilisée.">
        <div className="flex gap-2">
          {(["percent", "fixed"] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => updateConfig({ capital: { ...config.capital, mode } }, "mode de capital")}
              className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                config.capital.mode === mode ? "bg-primary text-primary-foreground" : "border border-border"
              }`}
            >
              {mode === "percent" ? "Pourcentage du solde" : "Montant fixe"}
            </button>
          ))}
        </div>
        {config.capital.mode === "percent" ? (
          <NumberInput
            label={`Part du solde brut (max ${config.capital.maxPercent} %)`}
            value={config.capital.percent}
            onChange={(v) => updateConfig({ capital: { ...config.capital, percent: v } }, "part du capital")}
          />
        ) : (
          <NumberInput
            label={`Montant fixe en USD (min ${config.capital.minUsd})`}
            value={config.capital.fixedUsd}
            onChange={(v) => updateConfig({ capital: { ...config.capital, fixedUsd: v } }, "capital fixe")}
          />
        )}
        <div className="rounded-lg bg-primary/10 px-3 py-2 text-sm text-primary">
          Prévisualisation : {usd(preview)} mobilisés sur {usd(canonical.grossBalanceUsd)} de solde brut.
        </div>
        {advanced ? (
          <>
            <NumberInput
              label="Minimum absolu (USD)"
              value={config.capital.minUsd}
              onChange={(v) => updateConfig({ capital: { ...config.capital, minUsd: v } }, "minimum capital")}
            />
            <NumberInput
              label="Plafond en pourcentage"
              value={config.capital.maxPercent}
              onChange={(v) => updateConfig({ capital: { ...config.capital, maxPercent: v } }, "plafond capital")}
            />
          </>
        ) : null}
      </Section>

      <Section
        title="Timeframes et durée des trades"
        help="Stratégie globale court terme : entrée 1 minute, validation 5 minutes, filtre de tendance 15 minutes. Objectif : des trades très courts, ~10 minutes en moyenne."
      >
        <div className="grid gap-2 sm:grid-cols-3">
          <SelectInput
            label="Timeframe d'entrée (timing)"
            value={config.timing.entryTimeframe}
            options={TIMEFRAME_OPTIONS}
            onChange={(v) => updateConfig({ timing: { ...config.timing, entryTimeframe: v } }, "timeframe d'entrée")}
          />
          <SelectInput
            label="Timeframe de validation du setup"
            value={config.timing.setupTimeframe}
            options={TIMEFRAME_OPTIONS}
            onChange={(v) => updateConfig({ timing: { ...config.timing, setupTimeframe: v } }, "timeframe de setup")}
          />
          <SelectInput
            label="Timeframe de confirmation de tendance"
            value={config.timing.confirmationTimeframe}
            options={TIMEFRAME_OPTIONS}
            onChange={(v) =>
              updateConfig({ timing: { ...config.timing, confirmationTimeframe: v } }, "timeframe de confirmation")
            }
          />
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <NumberInput
            label="Durée moyenne visée par trade (minutes)"
            value={config.timing.targetAverageTradeDurationMin}
            onChange={(v) =>
              updateConfig({ timing: { ...config.timing, targetAverageTradeDurationMin: v } }, "durée moyenne visée")
            }
          />
          <NumberInput
            label="Durée maximale par trade (minutes)"
            value={config.timing.maxTradeDurationMin}
            onChange={(v) =>
              updateConfig({ timing: { ...config.timing, maxTradeDurationMin: v } }, "durée maximale de trade")
            }
          />
        </div>
        <Toggle
          label="Autoriser les sorties anticipées"
          checked={config.timing.allowEarlyExit}
          onChange={(v) => updateConfig({ timing: { ...config.timing, allowEarlyExit: v } }, "sortie anticipée")}
        />
        <div className="grid gap-2 sm:grid-cols-3">
          <Toggle
            label="Sortie si le momentum s'essouffle"
            checked={config.timing.earlyExitOnMomentumFade}
            onChange={(v) =>
              updateConfig({ timing: { ...config.timing, earlyExitOnMomentumFade: v } }, "sortie momentum")
            }
          />
          <Toggle
            label="Sortie si le volume chute"
            checked={config.timing.earlyExitOnVolumeDrop}
            onChange={(v) => updateConfig({ timing: { ...config.timing, earlyExitOnVolumeDrop: v } }, "sortie volume")}
          />
          <Toggle
            label="Sortie si la structure casse"
            checked={config.timing.earlyExitOnStructureBreak}
            onChange={(v) =>
              updateConfig({ timing: { ...config.timing, earlyExitOnStructureBreak: v } }, "sortie structure")
            }
          />
        </div>
        <p className="rounded-lg bg-primary/10 px-3 py-2 text-xs text-primary">
          Les take profit et stop loss sont automatiquement plafonnés pour rester atteignables sur la durée visée
          (TP ≤ {(config.timing.targetAverageTradeDurationMin * 0.08).toFixed(2)} %, SL ≤{" "}
          {(config.timing.targetAverageTradeDurationMin * 0.05).toFixed(2)} %).
        </p>
      </Section>

      <Section
        title="Mode pullback et timing d'entrée"
        help="Après une impulsion valide en 1 minute ou 5 minutes, le moteur attend un léger retour du prix vers l'EMA rapide ou la zone de cassure, puis un rebond dans le sens du trade. Objectif : ne plus entrer trop tard sur une cassure déjà avancée."
      >
        <Toggle
          label="Activer le test pullback / retest"
          checked={config.entry.pullbackEnabled}
          onChange={(v) => updateConfig({ entry: { ...config.entry, pullbackEnabled: v } }, "mode pullback")}
        />
        <div className="grid gap-2 sm:grid-cols-2">
          <NumberInput
            label="Profondeur maximale du repli (%)"
            value={config.entry.pullbackDepthMax}
            onChange={(v) => updateConfig({ entry: { ...config.entry, pullbackDepthMax: v } }, "profondeur de repli")}
          />
          <NumberInput
            label="Fenêtre de retest (nombre de bougies)"
            value={config.entry.retestWindowCandles}
            onChange={(v) =>
              updateConfig({ entry: { ...config.entry, retestWindowCandles: v } }, "fenêtre de retest")
            }
          />
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <SelectInput
            label="Confirmation du rebond"
            value={config.entry.reboundConfirmationMode}
            options={["loose", "close", "strict"]}
            onChange={(v) =>
              updateConfig(
                { entry: { ...config.entry, reboundConfirmationMode: v as typeof config.entry.reboundConfirmationMode } },
                "confirmation du rebond",
              )
            }
          />
          <SelectInput
            label="Entrée précoce"
            value={config.entry.earlyEntryMode}
            options={["off", "aligned_1m_5m", "always"]}
            onChange={(v) =>
              updateConfig(
                { entry: { ...config.entry, earlyEntryMode: v as typeof config.entry.earlyEntryMode } },
                "entrée précoce",
              )
            }
          />
        </div>
        {advanced ? (
          <div className="grid gap-2 sm:grid-cols-3">
            <NumberInput
              label="Impulsion minimale (%)"
              value={config.entry.impulseMinPercent}
              onChange={(v) => updateConfig({ entry: { ...config.entry, impulseMinPercent: v } }, "impulsion minimale")}
            />
            <NumberInput
              label="Fenêtre d'impulsion (bougies)"
              value={config.entry.impulseWindowCandles}
              onChange={(v) =>
                updateConfig({ entry: { ...config.entry, impulseWindowCandles: v } }, "fenêtre d'impulsion")
              }
            />
            <NumberInput
              label="Écart maximal à l'EMA rapide (%)"
              value={config.entry.maxExtensionPercent}
              onChange={(v) =>
                updateConfig({ entry: { ...config.entry, maxExtensionPercent: v } }, "écart maximal d'entrée")
              }
            />
            <NumberInput
              label="Seuil d'opposition 15 minutes (%)"
              value={config.entry.bias15mOpposedPercent}
              onChange={(v) =>
                updateConfig({ entry: { ...config.entry, bias15mOpposedPercent: v } }, "seuil d'opposition 15 minutes")
              }
            />
          </div>
        ) : null}
        <p className="rounded-lg bg-primary/10 px-3 py-2 text-xs text-primary">
          « Entrée précoce » autorise une entrée sans repli lorsque la 1 minute et la 5 minutes sont alignées et que la
          15 minutes n'est pas fortement opposée. La 15 minutes reste un filtre souple de contexte, jamais un verrou.
          Chaque paire Binance peut surcharger ces réglages dans sa configuration de stratégie (aucune configuration
          globale unique). Raisons de blocage journalisées : no_pullback, failed_retest, weak_rebound, 15m_opposed,
          rsi_block, volume_block, too_extended, min_notional, lot_size, tick_size, insufficient_balance,
          quote_mismatch, unsupported_pair.
        </p>
      </Section>

      <Section title="Risque" help="Bornes appliquées à chaque signal avant confirmation.">
        <NumberInput
          label="Exposition ouverte maximale (%)"
          value={config.risk.maxOpenExposurePct}
          onChange={(v) => updateConfig({ risk: { ...config.risk, maxOpenExposurePct: v } }, "exposition maximale")}
        />
        <NumberInput
          label="Risque maximal par signal (%)"
          value={config.risk.maxPerTradePct}
          onChange={(v) => updateConfig({ risk: { ...config.risk, maxPerTradePct: v } }, "risque par signal")}
        />
        {advanced ? (
          <NumberInput
            label="Profitabilité minimale attendue (%)"
            step={0.05}
            value={config.risk.minProfitabilityPct}
            onChange={(v) => updateConfig({ risk: { ...config.risk, minProfitabilityPct: v } }, "profitabilité minimale")}
          />
        ) : null}
      </Section>

      <Section title="Cooldowns" help="Un cooldown ne bloque que la paire, la stratégie et le type de rejet concernés.">
        <NumberInput
          label="Durée par défaut (minutes)"
          value={config.cooldowns.defaultMinutes}
          onChange={(v) => updateConfig({ cooldowns: { ...config.cooldowns, defaultMinutes: v } }, "durée cooldown")}
        />
        <Toggle
          label="Portée par type de rejet"
          checked={config.cooldowns.scopedByRejectionType}
          onChange={(v) =>
            updateConfig({ cooldowns: { ...config.cooldowns, scopedByRejectionType: v } }, "portée cooldown")
          }
        />
      </Section>

      <Section title="Stratégies" help="Jusqu'à 10 paires suivies, configurables individuellement.">
        <div className="grid gap-2">
          {config.strategies.map((s) => (
            <div key={s.id} className="rounded-lg border border-border bg-surface-2/50 p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium">{s.name}</p>
                  <p className="text-xs text-muted-foreground">{s.description}</p>
                </div>
                <Toggle label="" checked={s.enabled} onChange={(v) => updateStrategy(s.id, { enabled: v })} />
              </div>
              {advanced ? (
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <NumberInput
                    label="Confiance min. (%)"
                    value={s.minConfidence}
                    onChange={(v) => updateStrategy(s.id, { minConfidence: v })}
                  />
                  <NumberInput
                    label="Cooldown (min)"
                    value={s.cooldownMinutes}
                    onChange={(v) => updateStrategy(s.id, { cooldownMinutes: v })}
                  />
                  <NumberInput
                    label="Taille max (% capital)"
                    value={s.maxNotionalPct}
                    onChange={(v) => updateStrategy(s.id, { maxNotionalPct: v })}
                  />
                </div>
              ) : null}
              <p className="mt-2 text-[11px] text-muted-foreground">
                {s.providerSymbol} · label interne {s.internalSymbol}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Monitoring" help="Seuils d'alerte de supervision.">
        <NumberInput
          label="Latence provider d'alerte (ms)"
          value={config.monitoring.latencyWarnMs}
          onChange={(v) => updateConfig({ monitoring: { ...config.monitoring, latencyWarnMs: v } }, "seuil latence")}
        />
        <NumberInput
          label="Tolérance de dérive de balance (%)"
          step={0.1}
          value={config.monitoring.balanceDriftTolerancePct}
          onChange={(v) =>
            updateConfig({ monitoring: { ...config.monitoring, balanceDriftTolerancePct: v } }, "tolérance dérive")
          }
        />
      </Section>

      <Section title="Logs et export" help="Rétention et disponibilité des exports CSV / JSON.">
        <NumberInput
          label="Rétention (nombre d'entrées)"
          value={config.logs.retention}
          onChange={(v) => updateConfig({ logs: { ...config.logs, retention: v } }, "rétention logs")}
        />
        <Toggle
          label="Exports autorisés"
          checked={config.logs.exportEnabled}
          onChange={(v) => updateConfig({ logs: { ...config.logs, exportEnabled: v } }, "exports")}
        />
      </Section>

      <Section title="Notifications" help="Choisissez ce qui mérite de vous interrompre.">
        <div className="grid gap-2 sm:grid-cols-2">
          {Object.entries(config.notifications).map(([key, value]) => (
            <Toggle
              key={key}
              label={NOTIFICATION_LABELS[key] ?? key}
              checked={value}
              onChange={(v) =>
                updateConfig({ notifications: { ...config.notifications, [key]: v } }, `notification ${key}`)
              }
            />
          ))}
        </div>
      </Section>

      <Section title="Environnement et sécurité" help="Le changement d'environnement déclenche une resynchronisation.">
        <div className="grid gap-2 sm:grid-cols-2">
          {ENVIRONMENT_LIST.map((env) => (
            <button
              key={env.id}
              onClick={() => setEnvironment(env.id)}
              className={`rounded-lg border p-3 text-left text-sm transition-colors ${
                config.environment === env.id ? "border-primary bg-primary/10" : "border-border hover:bg-secondary"
              }`}
            >
              <span className="flex items-center gap-2 font-medium">
                {config.environment === env.id ? <CheckCircle2 className="size-4 text-primary" /> : null}
                {env.label}
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">{env.description}</span>
            </button>
          ))}
        </div>
        <TechnicalDetails label="Configuration active (JSON)">
          <pre className="overflow-x-auto whitespace-pre-wrap">{JSON.stringify(config, null, 2)}</pre>
        </TechnicalDetails>
      </Section>
      <JsonConfigAudit />
    </AppShell>
  );
}

const TIMEFRAME_OPTIONS = ["1m", "3m", "5m", "15m", "30m", "1h"];

function SelectInput({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}

const NOTIFICATION_LABELS: Record<string, string> = {
  signalDetected: "Signal détecté",
  signalConfirmed: "Signal confirmé",
  signalRejected: "Signal rejeté",
  cooldown: "Cooldown activé",
  resyncRequired: "Resynchronisation requise",
  balanceAnomaly: "Anomalie de balance",
  environmentChanged: "Environnement changé",
  startStop: "Démarrage / arrêt du moteur",
};

function Section({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <Panel title={title} subtitle={help} action={<HelpCircle className="size-4 text-muted-foreground" />}>
      <div className="space-y-3">{children}</div>
    </Panel>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between rounded-lg bg-surface-2/60 px-3 py-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

function NumberInput({
  label,
  value,
  onChange,
  step = 1,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: number;
}) {
  return (
    <label className="block text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      <input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
      />
    </label>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 rounded-lg bg-surface-2/60 px-3 py-2 text-sm">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4" />
    </label>
  );
}
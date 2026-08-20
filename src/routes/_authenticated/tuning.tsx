import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, Download, Info, RotateCcw, ShieldAlert, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { AppShell } from "@/components/cockpit/AppShell";
import { Panel, Pill, StatCard, TechnicalDetails } from "@/components/cockpit/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DEFAULT_TUNING,
  EDITABLE_FIELDS,
  REJECTION_INSIGHTS,
  analyseWarnings,
  diffRows,
  readNumber,
  roundTripCostPercent,
  writeNumber,
  type TuningConfig,
} from "@/lib/domain/tuning";

export const Route = createFileRoute("/_authenticated/tuning")({
  head: () => ({
    meta: [
      { title: "Réglage pullback — Nova Cockpit" },
      {
        name: "description",
        content:
          "Analyser et ajuster la stratégie pullback en simulation : TP nets après frais, filtres de liquidité, motifs de rejet et export JSON.",
      },
      { property: "og:title", content: "Réglage pullback — Nova Cockpit" },
      {
        property: "og:description",
        content: "Dashboard technique d'ajustement de la configuration de simulation pullback.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TuningPage,
});

const GROUPS = ["Rentabilité", "Take profit", "Stop loss", "Signal", "Liquidité", "Notional"] as const;

function fmt(value: number, unit: string) {
  if (!Number.isFinite(value)) return "—";
  return unit === "USD" ? `${value.toLocaleString("fr-FR")} $` : unit === "pts" ? `${value} pts` : `${value}${unit}`;
}

function TuningPage() {
  const [baseline, setBaseline] = useState<TuningConfig>(DEFAULT_TUNING);
  const [draft, setDraft] = useState<TuningConfig>(DEFAULT_TUNING);
  const [fileName, setFileName] = useState("simulation_config_updated.json");
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const warnings = useMemo(() => analyseWarnings(draft), [draft]);
  const baseWarnings = useMemo(() => analyseWarnings(baseline), [baseline]);
  const changes = useMemo(() => diffRows(baseline, draft), [baseline, draft]);
  const cost = roundTripCostPercent(draft);
  const pullbackTp = readNumber(draft, "strategies.pullback.takeProfit.targetPctDefault");
  const notional = readNumber(draft, "global.risk.notionalUsdBase");
  const netPerTrade = ((pullbackTp - cost) / 100) * notional;
  const critical = warnings.filter((w) => w.severity === "critical").length;

  function update(path: string, value: number) {
    setDraft((current) => writeNumber(current, path, value));
  }

  async function onUpload(file: File) {
    try {
      const parsed = JSON.parse(await file.text()) as TuningConfig;
      setBaseline(parsed);
      setDraft(parsed);
      setFileName(file.name);
      setError(null);
    } catch {
      setError("Fichier illisible : JSON invalide.");
    }
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName.replace(/\.json$/i, "") + "-tuned.json";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell title="Réglage pullback" description="Analyse et ajustement de la configuration de simulation">
      <div className="flex max-w-full flex-col gap-4">
        <Panel
          title="Configuration chargée"
          subtitle={`${fileName} — version ${String((draft as Record<string, unknown>)["version"] ?? "n/a")}`}
          action={
            <div className="flex flex-wrap gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void onUpload(file);
                }}
              />
              <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                <Upload className="size-4" /> Charger un JSON
              </Button>
              <Button variant="outline" size="sm" onClick={() => setDraft(baseline)} disabled={changes.length === 0}>
                <RotateCcw className="size-4" /> Réinitialiser
              </Button>
              <Button size="sm" onClick={exportJson}>
                <Download className="size-4" /> Exporter
              </Button>
            </div>
          }
        >
          {error ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="Coût aller-retour"
              value={`${cost}%`}
              hint="frais + slippage"
              tone="warning"
              icon={<Info className="size-4" />}
            />
            <StatCard
              label="TP cible pullback"
              value={`${Number.isFinite(pullbackTp) ? pullbackTp : "—"}%`}
              hint={pullbackTp <= cost ? "sous le coût — net négatif" : `marge nette ${(pullbackTp - cost).toFixed(2)}%`}
              tone={pullbackTp <= cost ? "danger" : "success"}
            />
            <StatCard
              label="Net attendu / trade"
              value={`${netPerTrade.toFixed(2)} $`}
              hint={`notional ${notional} $`}
              tone={netPerTrade >= readNumber(draft, "global.minExpectedNetPnlUsd") ? "success" : "danger"}
            />
            <StatCard
              label="Alertes critiques"
              value={critical}
              hint={`${warnings.length} alertes au total`}
              tone={critical > 0 ? "danger" : "success"}
              icon={<ShieldAlert className="size-4" />}
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Pill tone="info">Paires actives {(draft as any).global?.allowedPairs?.length ?? 0}</Pill>
            <Pill tone="neutral">Watchlist {(draft as any).global?.watchlistPairs?.length ?? 0}</Pill>
            <Pill tone={(draft as any).global?.logging?.forceExplicitRejectionReason ? "success" : "danger"}>
              Rejets « unknown » {(draft as any).global?.logging?.forceExplicitRejectionReason ? "tracés" : "non tracés"}
            </Pill>
            <Pill tone={(draft as any).global?.simulationOnly ? "primary" : "warning"}>
              {(draft as any).global?.simulationOnly ? "Simulation uniquement" : "Exécution réelle"}
            </Pill>
          </div>
        </Panel>

        <Panel
          title="Diagnostics"
          subtitle="Rentabilité nette après frais d'abord, puis qualité du signal, liquidité et régime."
          action={<Pill tone={critical ? "danger" : "success"}>{warnings.length} alertes</Pill>}
        >
          {warnings.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucune incohérence détectée sur les paramètres édités.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {warnings.map((warning) => (
                <li
                  key={warning.id}
                  className={
                    "flex max-w-full flex-col gap-1 rounded-lg border p-3 " +
                    (warning.severity === "critical"
                      ? "border-destructive/40 bg-destructive/10"
                      : warning.severity === "warning"
                        ? "border-warning/40 bg-warning/10"
                        : "border-info/40 bg-info/10")
                  }
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <AlertTriangle className="size-4 shrink-0" />
                    <span className="text-sm font-semibold break-words">{warning.title}</span>
                    <Pill tone={warning.severity === "critical" ? "danger" : warning.severity === "warning" ? "warning" : "info"}>
                      {warning.severity === "critical" ? "critique" : warning.severity === "warning" ? "à surveiller" : "info"}
                    </Pill>
                  </div>
                  <p className="text-xs break-words text-muted-foreground">{warning.detail}</p>
                  <p className="font-mono text-xs break-words">
                    mesuré {warning.measured} · limite {warning.threshold}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Paramètres éditables" subtitle="Les valeurs modifiées sont comparées à la configuration chargée.">
          <div className="grid gap-4 lg:grid-cols-2">
            {GROUPS.map((group) => {
              const fields = EDITABLE_FIELDS.filter((field) => field.group === group);
              if (fields.length === 0) return null;
              return (
                <div key={group} className="rounded-lg border border-border p-3">
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group}</h3>
                  <div className="flex flex-col gap-3">
                    {fields.map((field) => {
                      const value = readNumber(draft, field.path);
                      const before = readNumber(baseline, field.path);
                      const changed = value !== before;
                      return (
                        <label key={field.path} className="flex flex-col gap-1">
                          <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span className="break-words">{field.label}</span>
                            {changed ? (
                              <span className="font-mono text-xs text-warning">
                                {fmt(before, field.unit)} → {fmt(value, field.unit)}
                              </span>
                            ) : (
                              <span className="font-mono text-xs text-muted-foreground">{field.unit}</span>
                            )}
                          </span>
                          <Input
                            type="number"
                            inputMode="decimal"
                            step={field.step}
                            min={field.min}
                            max={field.max}
                            value={Number.isFinite(value) ? value : ""}
                            onChange={(event) => update(field.path, Number(event.target.value))}
                            className="tabular-nums"
                          />
                          <span className="text-xs break-words text-muted-foreground">{field.help}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel
          title="Avant / après"
          subtitle={changes.length ? `${changes.length} paramètre(s) modifié(s)` : "Aucune modification en attente"}
          action={
            <Pill tone={critical <= baseWarnings.filter((w) => w.severity === "critical").length ? "success" : "danger"}>
              critiques {baseWarnings.filter((w) => w.severity === "critical").length} → {critical}
            </Pill>
          }
        >
          <div className="max-w-full overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pr-3">Paramètre</th>
                  <th className="py-2 pr-3">Avant</th>
                  <th className="py-2 pr-3">Après</th>
                  <th className="py-2">Delta</th>
                </tr>
              </thead>
              <tbody>
                {changes.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-3 text-muted-foreground">
                      Modifiez un paramètre pour visualiser la comparaison.
                    </td>
                  </tr>
                ) : (
                  changes.map((row) => {
                    const delta = row.after - row.before;
                    return (
                      <tr key={row.path} className="border-b border-border/60 last:border-0">
                        <td className="py-2 pr-3">
                          <div className="break-words">{row.label}</div>
                          <div className="font-mono text-xs break-all text-muted-foreground">{row.path}</div>
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums">{fmt(row.before, row.unit)}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums">{fmt(row.after, row.unit)}</td>
                        <td className={"py-2 font-mono tabular-nums " + (delta > 0 ? "text-success" : "text-destructive")}>
                          {delta > 0 ? "+" : ""}
                          {Number(delta.toFixed(3))}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel
          title="Lecture des rejets"
          subtitle="Chaque motif est relié au levier de configuration correspondant. Objectif : zéro rejet « unknown »."
        >
          <div className="max-w-full overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pr-3">Motif</th>
                  <th className="py-2 pr-3">Famille</th>
                  <th className="py-2 pr-3">Cause</th>
                  <th className="py-2">Levier</th>
                </tr>
              </thead>
              <tbody>
                {REJECTION_INSIGHTS.map((insight) => (
                  <tr key={insight.code} className="border-b border-border/60 last:border-0 align-top">
                    <td className="py-2 pr-3">
                      <div className="font-mono text-xs break-all">{insight.code}</div>
                      <div className="break-words text-muted-foreground">{insight.label}</div>
                    </td>
                    <td className="py-2 pr-3">
                      <Pill
                        tone={
                          insight.family === "Rentabilité"
                            ? "danger"
                            : insight.family === "Liquidité"
                              ? "warning"
                              : insight.family === "Traçabilité"
                                ? "info"
                                : "neutral"
                        }
                      >
                        {insight.family}
                      </Pill>
                    </td>
                    <td className="py-2 pr-3 break-words text-muted-foreground">{insight.cause}</td>
                    <td className="py-2 break-words">{insight.lever}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {Array.isArray((draft as any).notes) ? (
            <ul className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
              {((draft as any).notes as string[]).map((note) => (
                <li key={note} className="break-words">
                  • {note}
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>

        <Panel title="JSON résultant" subtitle="Contenu exporté tel quel.">
          <TechnicalDetails label="Afficher le JSON">
            <pre className="max-h-96 max-w-full overflow-auto rounded-lg bg-secondary/40 p-3 font-mono text-xs whitespace-pre-wrap break-all">
              {JSON.stringify(draft, null, 2)}
            </pre>
          </TechnicalDetails>
        </Panel>
      </div>
    </AppShell>
  );
}
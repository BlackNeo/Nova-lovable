import { createFileRoute } from "@tanstack/react-router";
import { Lock, ShieldCheck } from "lucide-react";

import { AppShell } from "@/components/cockpit/AppShell";
import { Panel, Pill, TechnicalDetails } from "@/components/cockpit/primitives";
import { ENVIRONMENT_LIST, policyOf } from "@/lib/domain/environments";
import { blockers, setEnvironment, useAppState } from "@/lib/domain/store";

export const Route = createFileRoute("/_authenticated/environnements")({
  head: () => ({
    meta: [
      { title: "Environnements & sécurité — Nova Cockpit" },
      {
        name: "description",
        content: "Développement, simulation, production lecture seule ou ordres actifs : permissions et garde-fous.",
      },
      { property: "og:title", content: "Environnements & sécurité — Nova Cockpit" },
      { property: "og:description", content: "Permissions API, garde-fous et bandeaux d'environnement." },
    ],
  }),
  component: EnvironnementsPage,
});

const GUARDS = [
  "Ordre bloqué si la synchronisation Bitpanda est absente",
  "Ordre bloqué si la devise ou le provider est incohérent",
  "Ordre bloqué si la balance n'est pas confirmée",
  "Ordre bloqué si l'environnement ne l'autorise pas",
  "Ordre bloqué si une contrainte Bitpanda n'est pas respectée",
  "Ordre bloqué si le capital activé est insuffisant",
];

function EnvironnementsPage() {
  const state = useAppState((s) => s);
  const current = policyOf(state.config.environment);
  const issues = blockers(state);

  return (
    <AppShell
      title="Environnements & sécurité"
      description="Chaque environnement définit ce que l'application a le droit de faire, de voir et d'exporter."
    >
      <div className="grid gap-3 lg:grid-cols-2">
        {ENVIRONMENT_LIST.map((env) => {
          const active = env.id === current.id;
          return (
            <Panel key={env.id} className={active ? "ring-1 ring-primary" : ""}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold">{env.label}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{env.description}</p>
                </div>
                {active ? <Pill tone="primary" dot>Actif</Pill> : null}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Pill tone="info">API : {env.apiPermissions}</Pill>
                <Pill tone={env.allowOrderPreview ? "success" : "neutral"}>
                  Prévisualisation {env.allowOrderPreview ? "autorisée" : "bloquée"}
                </Pill>
                <Pill tone={env.allowOrderSubmit ? "danger" : "neutral"}>
                  Envoi d'ordre {env.allowOrderSubmit ? "autorisé" : "bloqué"}
                </Pill>
                <Pill tone="neutral">Logs : {env.logLevel}</Pill>
                <Pill tone={env.allowExport ? "success" : "neutral"}>
                  Export {env.allowExport ? "activé" : "désactivé"}
                </Pill>
              </div>
              {!active ? (
                <button
                  onClick={() => setEnvironment(env.id)}
                  className="mt-4 w-full rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-secondary"
                >
                  Basculer sur cet environnement
                </button>
              ) : null}
            </Panel>
          );
        })}
      </div>

      <Panel title="Garde-fous permanents" subtitle="Actifs quel que soit l'environnement.">
        <ul className="grid gap-2 sm:grid-cols-2">
          {GUARDS.map((g) => (
            <li key={g} className="flex items-start gap-2 rounded-lg bg-surface-2/60 px-3 py-2 text-sm">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" /> {g}
            </li>
          ))}
        </ul>
        <div className="mt-4 space-y-2">
          {issues.length === 0 ? (
            <p className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">Aucun garde-fou déclenché.</p>
          ) : (
            issues.map((i) => (
              <p key={i} className="flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                <Lock className="size-4 shrink-0" /> {i}
              </p>
            ))
          )}
        </div>
        <TechnicalDetails label="Politique d'environnement active">
          <pre className="overflow-x-auto whitespace-pre-wrap">{JSON.stringify(current, null, 2)}</pre>
        </TechnicalDetails>
      </Panel>
    </AppShell>
  );
}
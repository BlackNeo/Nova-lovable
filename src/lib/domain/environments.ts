import type { Environment, EnvironmentPolicy } from "./types";

export const ENVIRONMENTS: Record<Environment, EnvironmentPolicy> = {
  development: {
    id: "development",
    label: "Développement",
    description:
      "Bac à sable local. Aucune connexion d'écriture, données provider simulées, logs verbeux.",
    apiPermissions: "none",
    allowOrderPreview: false,
    allowOrderSubmit: false,
    logLevel: "debug",
    allowExport: true,
    bannerTone: "neutral",
  },
  simulation: {
    id: "simulation",
    label: "Simulation",
    description:
      "Moteur complet en lecture seule : signaux, rejets, cooldowns et résultats simulés, sans ordre réel.",
    apiPermissions: "read",
    allowOrderPreview: true,
    allowOrderSubmit: false,
    logLevel: "standard",
    allowExport: true,
    bannerTone: "info",
  },
  production_readonly: {
    id: "production_readonly",
    label: "Production — lecture seule",
    description:
      "Synchronisation réelle Bitpanda Fusion, supervision active, prévisualisation d'ordre autorisée, envoi bloqué.",
    apiPermissions: "read",
    allowOrderPreview: true,
    allowOrderSubmit: false,
    logLevel: "audit",
    allowExport: true,
    bannerTone: "warning",
  },
  production_enabled: {
    id: "production_enabled",
    label: "Production — ordres actifs",
    description:
      "Envoi d'ordres autorisé sous réserve de toutes les garanties : synchro confirmée, devise USD, capital suffisant.",
    apiPermissions: "read_write",
    allowOrderPreview: true,
    allowOrderSubmit: true,
    logLevel: "audit",
    allowExport: true,
    bannerTone: "danger",
  },
};

export const ENVIRONMENT_LIST = Object.values(ENVIRONMENTS);

export function policyOf(env: Environment): EnvironmentPolicy {
  return ENVIRONMENTS[env];
}
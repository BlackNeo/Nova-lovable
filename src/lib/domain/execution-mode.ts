/**
 * Source unique du mode d'exécution : SIMULATION ou LIVE.
 *
 * Module PUR. `environmentCode` reste le champ persistant historique
 * (`development | simulation | production_readonly | production_enabled`) ;
 * `ExecutionMode` en est la lecture normalisée, dérivée de la politique
 * d'environnement déjà déclarée (`allowOrderSubmit`).
 *
 * Règle de sûreté : tout code d'environnement inconnu, absent ou mal formé
 * retombe sur `simulation`. Le live ne peut jamais être obtenu par défaut.
 */

import { ENVIRONMENTS } from "./environments";
import type { Environment } from "./types";

export type ExecutionMode = "simulation" | "live";

/**
 * Chemin d'exécution journalisé — additif, aucun statut d'ordre existant
 * n'est modifié.
 */
export const EXECUTION_PATHS = [
  /** Décision prise et journalisée sans aucune exécution. */
  "simulated_decision",
  /** Position simulée réellement ouverte par le moteur. */
  "simulated_execution",
  /** Ordre transmis à l'exchange en mode live. */
  "live_order_sent",
  /** Exécution live confirmée (fill / PnL réalisé). */
  "live_fill",
] as const;

export type ExecutionPath = (typeof EXECUTION_PATHS)[number];

export const EXECUTION_MODE_LABELS: Record<ExecutionMode, string> = {
  simulation: "Simulation",
  live: "Live",
};

export const EXECUTION_PATH_LABELS: Record<ExecutionPath, string> = {
  simulated_decision: "Décision simulée",
  simulated_execution: "Exécution simulée",
  live_order_sent: "Ordre live envoyé",
  live_fill: "Exécution live confirmée",
};

/** Rejet normalisé quand un envoi est tenté hors mode live. */
export const SIMULATION_GUARD_CODE = "execution_mode_simulation";

function isKnownEnvironment(code: string): code is Environment {
  return Object.prototype.hasOwnProperty.call(ENVIRONMENTS, code);
}

/**
 * Mode d'exécution d'un environnement.
 * `live` UNIQUEMENT si la politique autorise explicitement l'envoi d'ordres.
 */
export function resolveExecutionMode(environmentCode?: string | null): ExecutionMode {
  const code = (environmentCode ?? "").trim();
  if (!code || !isKnownEnvironment(code)) return "simulation";
  return ENVIRONMENTS[code].allowOrderSubmit ? "live" : "simulation";
}

export function isSimulated(mode: ExecutionMode): boolean {
  return mode !== "live";
}

/** Chemin d'exécution attendu pour un mode donné (défaut par étape). */
export function executionPathFor(mode: ExecutionMode, executed: boolean): ExecutionPath {
  if (mode === "live") return executed ? "live_fill" : "live_order_sent";
  return executed ? "simulated_execution" : "simulated_decision";
}

export interface ExecutionModeTrace {
  executionMode: ExecutionMode;
  executionPath: ExecutionPath;
  simulated: boolean;
  environmentCode: string;
  liveTradingEnabled: boolean;
}

/** Bloc de traçabilité additif injecté dans les payloads `order_events`. */
export function executionModeTrace(input: {
  environmentCode?: string | null;
  mode?: ExecutionMode;
  path?: ExecutionPath | undefined;
  executed?: boolean;
  liveTradingEnabled?: boolean;
}): ExecutionModeTrace {
  const mode = input.mode ?? resolveExecutionMode(input.environmentCode);
  return {
    executionMode: mode,
    executionPath: input.path ?? executionPathFor(mode, input.executed === true),
    simulated: isSimulated(mode),
    environmentCode: (input.environmentCode ?? "").trim() || "simulation",
    liveTradingEnabled: input.liveTradingEnabled === true,
  };
}
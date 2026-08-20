/**
 * Moteur d'arrière-plan central.
 *
 * Une seule instance pilote plusieurs boucles indépendantes avec des cadences
 * adaptées, ralenties (mais jamais coupées pour les boucles critiques) quand
 * l'application passe en arrière-plan.
 */

export type LoopId = "market" | "positions" | "balance" | "stack" | "notifications";

export type EngineRunStatus = "running" | "paused" | "degraded" | "stale" | "stopped";

export interface LoopDefinition {
  id: LoopId;
  label: string;
  /** Cadence quand l'application est au premier plan. */
  foregroundMs: number;
  /** Cadence quand l'onglet est masqué. */
  backgroundMs: number;
  /** Une boucle critique continue de tourner en arrière-plan. */
  critical: boolean;
  run: () => Promise<void>;
}

export interface LoopStatus {
  id: LoopId;
  label: string;
  intervalMs: number;
  lastRunAt: string | null;
  lastDurationMs: number | null;
  lastError: string | null;
  runs: number;
  critical: boolean;
}

export interface EngineStatusSnapshot {
  status: EngineRunStatus;
  visibility: "visible" | "hidden";
  startedAt: string | null;
  loops: LoopStatus[];
  lastError: string | null;
}

/** Au-delà de ce délai sans exécution réussie, la boucle marché est « stale ». */
const STALE_AFTER_MS = 90_000;

const timers = new Map<LoopId, ReturnType<typeof setTimeout>>();
const definitions = new Map<LoopId, LoopDefinition>();
const statuses = new Map<LoopId, LoopStatus>();
const listeners = new Set<() => void>();

let running = false;
let paused = false;
let startedAt: string | null = null;
let lastError: string | null = null;
let visibility: "visible" | "hidden" = "visible";
let snapshot: EngineStatusSnapshot = {
  status: "stopped",
  visibility: "visible",
  startedAt: null,
  loops: [],
  lastError: null,
};

function computeStatus(): EngineRunStatus {
  if (!running) return "stopped";
  if (paused) return "paused";
  const market = statuses.get("market");
  if (market?.lastError) return "degraded";
  if (market?.lastRunAt && Date.now() - Date.parse(market.lastRunAt) > STALE_AFTER_MS) return "stale";
  return "running";
}

function publish() {
  snapshot = {
    status: computeStatus(),
    visibility,
    startedAt,
    loops: [...statuses.values()],
    lastError,
  };
  listeners.forEach((listener) => listener());
}

function intervalFor(definition: LoopDefinition): number {
  return visibility === "hidden" ? definition.backgroundMs : definition.foregroundMs;
}

function schedule(definition: LoopDefinition) {
  const existing = timers.get(definition.id);
  if (existing) clearTimeout(existing);
  if (!running) return;
  // En arrière-plan, seules les boucles critiques restent planifiées.
  if (visibility === "hidden" && !definition.critical) return;

  const delay = intervalFor(definition);
  const status = statuses.get(definition.id);
  if (status) status.intervalMs = delay;

  timers.set(
    definition.id,
    setTimeout(() => {
      void execute(definition);
    }, delay),
  );
}

async function execute(definition: LoopDefinition) {
  if (!running || paused) {
    schedule(definition);
    return;
  }
  const started = Date.now();
  const status = statuses.get(definition.id)!;
  try {
    await definition.run();
    status.lastError = null;
    lastError = null;
  } catch (error) {
    status.lastError = error instanceof Error ? error.message : "erreur inconnue";
    lastError = status.lastError;
  } finally {
    status.lastRunAt = new Date().toISOString();
    status.lastDurationMs = Date.now() - started;
    status.runs += 1;
    publish();
    schedule(definition);
  }
}

function onVisibilityChange() {
  visibility = document.visibilityState === "hidden" ? "hidden" : "visible";
  for (const definition of definitions.values()) schedule(definition);
  // Retour au premier plan : reprise immédiate sans attendre le prochain tick.
  if (visibility === "visible" && running && !paused) {
    for (const definition of definitions.values()) void execute(definition);
  }
  publish();
}

export const backgroundEngine = {
  start(loops: LoopDefinition[]) {
    for (const loop of loops) {
      definitions.set(loop.id, loop);
      if (!statuses.has(loop.id)) {
        statuses.set(loop.id, {
          id: loop.id,
          label: loop.label,
          intervalMs: loop.foregroundMs,
          lastRunAt: null,
          lastDurationMs: null,
          lastError: null,
          runs: 0,
          critical: loop.critical,
        });
      }
    }
    if (running) return;
    running = true;
    paused = false;
    startedAt = new Date().toISOString();
    if (typeof document !== "undefined") {
      visibility = document.visibilityState === "hidden" ? "hidden" : "visible";
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    for (const definition of definitions.values()) void execute(definition);
    publish();
  },
  stop() {
    running = false;
    paused = false;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibilityChange);
    publish();
  },
  pause() {
    if (!running || paused) return;
    paused = true;
    publish();
  },
  resume() {
    if (!running || !paused) return;
    paused = false;
    for (const definition of definitions.values()) void execute(definition);
    publish();
  },
  getStatus(): EngineStatusSnapshot {
    return snapshot;
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
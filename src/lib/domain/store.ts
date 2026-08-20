import { useSyncExternalStore } from "react";
import { toast } from "sonner";

import { BitpandaError } from "./bitpanda";
import { syncCanonicalState } from "@/lib/provider.functions";
import { getPairStrategyConfigs, getStrategies } from "@/lib/config.functions";
import {
  DEFAULT_FEE_RATE,
  defaultPairStrategyMatrix,
  marketCostOf,
  maxTradeDurationOf,
  strategyLabel,
} from "./strategies";
import type { PairStrategyConfig } from "./strategies";
import { deriveMarket } from "./market";
import type { MarketSnapshot } from "./market";
import {
  ENTRY_BLOCK_LABELS,
  THRESHOLD_RELAX,
  evaluateEntryTiming,
  resolveEntryConfig,
  seriesBiasPercent,
} from "./entry-timing";
import { PRICE_ISSUE_LABELS, validateTradePlan } from "./price-guard";
import { SIGNAL_STATUS_LABELS, summarizeSkips } from "./signal-status";
import type { AggregatedSkip, ExecutionLock, SignalStatus } from "./signal-status";
import {
  BOOST_PROFILES,
  MIN_SCORE_BY_REGIME,
  applyRegimeBoost,
  bucketOf,
  computeSignalScore,
  detectGlobalRegime,
  detectPairRegime,
  isBear,
  isBull,
  mergeRegimes,
  pairLabel,
  shouldExtendTakeProfit,
} from "./regime";
import type { GlobalRegimeReading, MarketRegime } from "./regime";
import {
  INITIAL_CONFIG,
  LEGACY_STORAGE_PREFIXES,
  STATE_VERSION,
  STORAGE_KEY,
  isForbiddenLegacyValue,
} from "./config";
import { policyOf } from "./environments";
import { SymbolMappingError, assertProviderSymbol, toProviderSymbol } from "./symbols";
import type {
  AppConfig,
  CanonicalState,
  Cooldown,
  Direction,
  Environment,
  LogEntry,
  LogFamily,
  LogLevel,
  LogType,
  OrderPreview,
  ProviderPair,
  RejectionType,
  Signal,
  Strategy,
} from "./types";
import { isSettlementCurrency, isSupportedProviderName, PROVIDER_NAME, QUOTE_CURRENCY } from "./types";

export interface Metrics {
  generated: number;
  confirmed: number;
  rejected: number;
  syncFailures: number;
  resyncs: number;
  mismatches: number;
  mappingAnomalies: number;
  legacyBlocked: number;
  latencySamples: number[];
}

export interface StrategyStat {
  generated: number;
  confirmed: number;
  rejected: number;
  netPnlUsd: number;
}

export interface SimulationResult {
  id: string;
  ts: string;
  pair: string;
  strategyId: string;
  regime: MarketRegime;
  direction: Direction;
  notionalUsd: number;
  pnlGrossUsd: number;
  pnlNetUsd: number;
  tpExtended: boolean;
}

export interface AppState {
  hydrated: boolean;
  bootStep: number;
  bootSteps: string[];
  config: AppConfig;
  canonical: CanonicalState;
  pairs: ProviderPair[];
  signals: Signal[];
  cooldowns: Cooldown[];
  logs: LogEntry[];
  previews: OrderPreview[];
  engineRunning: boolean;
  metrics: Metrics;
  pairStrategies: PairStrategyConfig[];
  strategyStats: Record<string, StrategyStat>;
  globalStrategyEnabled: Record<string, boolean>;
  market: Record<string, MarketSnapshot>;
  /** Paires dont les données live sont invalides ou absentes (aucun trade possible). */
  unavailablePairs: string[];
  /** Verrou d'exécution actif : le moteur scanne mais n'ouvre plus d'entrée. */
  executionLock: ExecutionLock | null;
  /** Événements techniques répétitifs agrégés (jamais présentés comme des rejets). */
  skips: AggregatedSkip[];
  globalRegime: GlobalRegimeReading;
  pairRegimes: Record<string, MarketRegime>;
  simulations: SimulationResult[];
}

const BOOT_STEPS = [
  "Chargement de la configuration d'environnement",
  "Chargement de la configuration applicative",
  "Connexion à Bitpanda Fusion",
  "Récupération des paires actives",
  "Récupération de la balance",
  "Construction de l'état canonique",
  "Diffusion vers les moteurs",
];

const emptyCanonical: CanonicalState = {
  grossBalanceUsd: 0,
  selectedCapitalUsd: 0,
  usableCapitalUsd: 0,
  openExposureUsd: 0,
  freeTradableBalanceUsd: 0,
  lockedBalanceUsd: 0,
  quoteCurrency: QUOTE_CURRENCY,
  providerName: PROVIDER_NAME,
  providerEnvironment: INITIAL_CONFIG.environment,
  lastSyncAt: null,
  syncStatus: "idle",
  syncError: null,
  resyncCount: 0,
  providerLatencyMs: null,
};

let state: AppState = {
  hydrated: false,
  bootStep: 0,
  bootSteps: BOOT_STEPS,
  config: INITIAL_CONFIG,
  canonical: emptyCanonical,
  pairs: [],
  signals: [],
  cooldowns: [],
  logs: [],
  previews: [],
  engineRunning: false,
  pairStrategies: defaultPairStrategyMatrix(),
  strategyStats: {},
  globalStrategyEnabled: {},
  market: {},
  unavailablePairs: [],
  executionLock: null,
  skips: [],
  globalRegime: {
    regime: "NEUTRAL",
    breadth: 0,
    avgMomentum: 0,
    avgVolumeExpansion: 0,
    btcTrend: "FLAT",
    ethTrend: "FLAT",
  },
  pairRegimes: {},
  simulations: [],
  metrics: {
    generated: 0,
    confirmed: 0,
    rejected: 0,
    syncFailures: 0,
    resyncs: 0,
    mismatches: 0,
    mappingAnomalies: 0,
    legacyBlocked: 0,
    latencySamples: [],
  },
};

const listeners = new Set<() => void>();

function set(patch: Partial<AppState> | ((prev: AppState) => Partial<AppState>)) {
  const next = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export function getState() {
  return state;
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAppState<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => selector(state),
    () => selector(state),
  );
}

/* ------------------------------------------------------------------ logs */

let logSeq = 0;

export function log(
  family: LogFamily,
  type: LogType,
  level: LogLevel,
  message: string,
  context?: LogEntry["context"],
) {
  logSeq += 1;
  const entry: LogEntry = {
    id: `${Date.now()}-${logSeq}`,
    ts: new Date().toISOString(),
    family,
    type,
    level,
    message,
    ...(context ? { context } : {}),
  };
  set((prev) => ({ logs: [entry, ...prev.logs].slice(0, prev.config.logs.retention) }));
}

function notify(enabled: boolean, level: LogLevel, message: string, description?: string) {
  if (!enabled) return;
  const opts = description ? { description } : undefined;
  if (level === "error") toast.error(message, opts);
  else if (level === "warn") toast.warning(message, opts);
  else if (level === "success") toast.success(message, opts);
  else toast(message, opts);
}

/* ------------------------------------------------- persistence + purge */

export function purgeLegacyStorage(): number {
  if (typeof window === "undefined") return 0;
  let purged = 0;
  for (const key of Object.keys(window.localStorage)) {
    if (key === STORAGE_KEY) continue;
    const lower = key.toLowerCase();
    if (LEGACY_STORAGE_PREFIXES.some((p) => lower.includes(p))) {
      window.localStorage.removeItem(key);
      purged += 1;
    }
  }
  return purged;
}

function persist() {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ version: STATE_VERSION, config: state.config }),
  );
}

function loadPersistedConfig(): AppConfig {
  if (typeof window === "undefined") return INITIAL_CONFIG;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_CONFIG;
    const parsed = JSON.parse(raw) as { version?: number; config?: AppConfig };
    if (parsed.version !== STATE_VERSION || !parsed.config) {
      window.localStorage.removeItem(STORAGE_KEY);
      return INITIAL_CONFIG;
    }
    const config = { ...INITIAL_CONFIG, ...parsed.config, version: STATE_VERSION };
    // Garde-fou : aucune stack legacy ne peut revenir par l'état persisté.
    if (isForbiddenLegacyValue(config.capital.fixedUsd)) {
      config.capital = { ...INITIAL_CONFIG.capital };
      log(
        "runtime",
        "legacy_value_blocked",
        "warn",
        "Valeur de capital héritée bloquée et remplacée par la configuration propre.",
        { blocked: parsed.config.capital?.fixedUsd ?? null },
      );
    }
    // Le provider vient du registre backend ; seule une valeur supportée est conservée.
    config.provider = {
      ...INITIAL_CONFIG.provider,
      ...config.provider,
      name: isSupportedProviderName(config.provider?.name ?? "") ? config.provider.name : PROVIDER_NAME,
    };
    config.quoteCurrency = isSettlementCurrency(config.quoteCurrency ?? "") ? config.quoteCurrency : QUOTE_CURRENCY;
    config.strategies = (config.strategies ?? INITIAL_CONFIG.strategies).map((s) => ({
      ...s,
      providerSymbol: toProviderSymbol(s.providerSymbol || s.internalSymbol),
    }));
    return config;
  } catch {
    window.localStorage.removeItem(STORAGE_KEY);
    return INITIAL_CONFIG;
  }
}

/* ------------------------------------------------------------ canonical */

export function computeSelectedCapital(config: AppConfig, gross: number): number {
  const raw =
    config.capital.mode === "fixed"
      ? config.capital.fixedUsd
      : (gross * Math.min(config.capital.percent, config.capital.maxPercent)) / 100;
  const capped = Math.min(raw, gross);
  return Number(Math.max(0, capped).toFixed(2));
}

function recomputeCanonical(patch: Partial<CanonicalState> = {}) {
  set((prev) => {
    const base = { ...prev.canonical, ...patch };
    const openExposureUsd = prev.signals
      .filter((s) => s.status === "confirmed")
      .slice(0, 12)
      .reduce((sum, s) => sum + s.notionalUsd, 0);
    const selectedCapitalUsd = computeSelectedCapital(prev.config, base.grossBalanceUsd);
    const usableCapitalUsd = Number(
      Math.max(0, selectedCapitalUsd - base.lockedBalanceUsd - openExposureUsd).toFixed(2),
    );
    return {
      canonical: {
        ...base,
        selectedCapitalUsd,
        openExposureUsd: Number(openExposureUsd.toFixed(2)),
        usableCapitalUsd,
        freeTradableBalanceUsd: Number(
          Math.max(0, base.grossBalanceUsd - base.lockedBalanceUsd - openExposureUsd).toFixed(2),
        ),
        providerEnvironment: prev.config.environment,
      },
    };
  });
}

/** Aucun calcul métier n'est autorisé tant que la synchro n'est pas confirmée. */
export function isSyncConfirmed(s: AppState = state): boolean {
  return s.canonical.syncStatus === "synced" && s.canonical.grossBalanceUsd > 0;
}

export function blockers(s: AppState = state): string[] {
  const list: string[] = [];
  if (!isSyncConfirmed(s)) list.push("Synchronisation Bitpanda non confirmée");
  if (s.canonical.syncStatus === "mismatch")
    list.push("Divergence de balance détectée entre l'état local et l'API");
  if (!isSettlementCurrency(s.canonical.quoteCurrency)) list.push("Devise de référence incohérente");
  if (!s.canonical.providerName) list.push("Provider non autorisé");
  if (s.canonical.usableCapitalUsd <= 0) list.push("Capital activé insuffisant");
  if (!policyOf(s.config.environment).allowOrderSubmit)
    list.push(`Envoi d'ordre désactivé en environnement « ${policyOf(s.config.environment).label} »`);
  return list;
}

/* ----------------------------------------------------------------- boot */

let booting = false;

export async function boot() {
  if (booting || state.hydrated) return;
  booting = true;
  const purged = purgeLegacyStorage();
  if (purged > 0) {
    log("runtime", "legacy_value_blocked", "warn", `${purged} entrée(s) héritée(s) purgée(s).`);
  }
  set({ bootStep: 1, config: loadPersistedConfig() });
  set({ bootStep: 2, hydrated: true });
  await reloadPairStrategies();
  await syncProvider({ reason: "boot" });
  booting = false;
}

/** Matrice paire × stratégie : source de vérité serveur, fallback presets locaux. */
export async function reloadPairStrategies() {
  try {
    const [rows, globals] = await Promise.all([getPairStrategyConfigs(), getStrategies()]);
    set({
      globalStrategyEnabled: Object.fromEntries(globals.map((g) => [g.strategy_code, g.enabled])),
    });
    if (rows.length) {
      set({ pairStrategies: rows as PairStrategyConfig[] });
      log(
        "runtime",
        "config_changed",
        "info",
        `${rows.filter((r) => r.enabled).length} couples paire/stratégie actifs chargés.`,
      );
    }
  } catch (error) {
    log(
      "runtime",
      "config_changed",
      "warn",
      `Configuration des stratégies indisponible : ${error instanceof Error ? error.message : "erreur"}. Presets locaux utilisés.`,
    );
  }
}

export async function syncProvider(options: { reason: string; forced?: boolean } = { reason: "manuel" }) {
  const config = state.config;
  set((prev) => ({
    bootStep: Math.max(prev.bootStep, 3),
    canonical: { ...prev.canonical, syncStatus: "syncing", syncError: null },
  }));
  log("runtime", "sync_started", "info", `Synchronisation Bitpanda Fusion démarrée (${options.reason}).`);

  try {
    const bases: string[] = [];
    for (const s of config.strategies) {
      try {
        const symbol = assertProviderSymbol(toProviderSymbol(s.internalSymbol));
        const base = symbol.split("-")[0]!;
        if (!bases.includes(base)) bases.push(base);
      } catch (error) {
        if (error instanceof SymbolMappingError) {
          set((prev) => ({
            metrics: { ...prev.metrics, mappingAnomalies: prev.metrics.mappingAnomalies + 1 },
          }));
          log("runtime", "provider_symbol_normalized", "error", error.message, {
            strategy: s.id,
          });
        }
      }
    }

    void bases;
    const remote = await syncCanonicalState();
    if (remote.syncStatus !== "synced") {
      throw new BitpandaError(remote.error ?? "Synchronisation Bitpanda refusée par le backend.");
    }
    const snapshot = {
      pairs: remote.pairs.map((p) => ({
        providerSymbol: p.providerSymbol,
        base: p.base,
        quote: QUOTE_CURRENCY,
        active: p.active,
        minNotionalUsd: p.minNotionalUsd,
        tickSize: p.tickSize,
        stepSize: p.tickSize,
        lastPrice: p.lastPrice,
      })) satisfies ProviderPair[],
      grossBalanceUsd: remote.grossBalanceUsd,
      lockedBalanceUsd: remote.lockedBalanceUsd,
      latencyMs: remote.latencyMs,
      fetchedAt: remote.lastSyncAt,
    };
    set({ bootStep: 4 });

    for (const pair of snapshot.pairs) assertProviderSymbol(pair.providerSymbol);
    log(
      "runtime",
      "provider_symbol_normalized",
      "info",
      `${snapshot.pairs.length} paires normalisées au format BASE-${QUOTE_CURRENCY}.`,
    );

    const previousGross = state.canonical.grossBalanceUsd;
    const drift =
      previousGross > 0
        ? Math.abs(snapshot.grossBalanceUsd - previousGross) / previousGross * 100
        : 0;
    const mismatch = drift > config.monitoring.balanceDriftTolerancePct * 6;

    set((prev) => ({
      bootStep: 6,
      pairs: snapshot.pairs,
      metrics: {
        ...prev.metrics,
        resyncs: prev.metrics.resyncs + (options.forced ? 1 : 0),
        mismatches: prev.metrics.mismatches + (mismatch ? 1 : 0),
        latencySamples: [snapshot.latencyMs, ...prev.metrics.latencySamples].slice(0, 40),
      },
    }));

    recomputeCanonical({
      grossBalanceUsd: snapshot.grossBalanceUsd,
      lockedBalanceUsd: snapshot.lockedBalanceUsd,
      providerName: remote.providerName || PROVIDER_NAME,
      // Devise canonique dictée par le provider actif (USDC si wallet EUR/USDC).
      quoteCurrency: isSettlementCurrency(remote.quoteCurrency) ? remote.quoteCurrency : QUOTE_CURRENCY,
      lastSyncAt: snapshot.fetchedAt,
      providerLatencyMs: snapshot.latencyMs,
      syncStatus: mismatch ? "mismatch" : "synced",
      resyncCount: state.canonical.resyncCount + 1,
      syncError: null,
    });
    set({ bootStep: 7 });

    if (mismatch) {
      log(
        "runtime",
        "balance_mismatch_detected",
        "error",
        `Divergence de balance détectée (${drift.toFixed(2)} %). Moteur bloqué, resynchronisation requise.`,
      );
      notify(config.notifications.balanceAnomaly, "error", "Anomalie de balance", "Le moteur de production est bloqué.");
      stopEngine("divergence de balance");
    } else {
      log("runtime", "sync_succeeded", "success", "État canonique construit et diffusé aux moteurs.", {
        grossBalanceUsd: snapshot.grossBalanceUsd,
        latencyMs: snapshot.latencyMs,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur inconnue";
    set((prev) => ({
      metrics: { ...prev.metrics, syncFailures: prev.metrics.syncFailures + 1 },
      canonical: { ...prev.canonical, syncStatus: "error", syncError: message },
    }));
    log("runtime", "sync_failed", "error", `Synchronisation échouée : ${message}`);
    notify(config.notifications.resyncRequired, "error", "Synchronisation échouée", message);
    stopEngine("synchro indisponible");
  }
}

export function forceResync() {
  log("activity", "sync_started", "info", "Resynchronisation forcée demandée par l'utilisateur.");
  return syncProvider({ reason: "resynchronisation forcée", forced: true });
}

/* --------------------------------------------------------------- config */

export function updateConfig(patch: Partial<AppConfig>, label: string) {
  set((prev) => ({ config: { ...prev.config, ...patch, version: STATE_VERSION } }));
  persist();
  recomputeCanonical();
  log("activity", "config_changed", "info", `Configuration mise à jour : ${label}.`);
}

export function updateStrategy(id: string, patch: Partial<Strategy>) {
  set((prev) => ({
    config: {
      ...prev.config,
      strategies: prev.config.strategies.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    },
  }));
  persist();
  log("activity", "config_changed", "info", `Stratégie « ${id} » mise à jour.`);
}

export function setEnvironment(env: Environment) {
  const previous = state.config.environment;
  if (previous === env) return;
  set((prev) => ({ config: { ...prev.config, environment: env } }));
  persist();
  recomputeCanonical();
  log("activity", "environment_switched", "warn", `Environnement : ${previous} → ${env}.`);
  notify(state.config.notifications.environmentChanged, "warn", "Environnement changé", policyOf(env).label);
  void syncProvider({ reason: `changement d'environnement (${env})` });
}

export function configValidation(s: AppState = state) {
  const issues: string[] = [];
  if (!isSettlementCurrency(s.config.quoteCurrency))
    issues.push("Devise de règlement non supportée (USD ou USDC attendu).");
  if (!isSupportedProviderName(s.config.provider.name))
    issues.push("Provider non supporté (Bitpanda Fusion ou Binance attendu).");
  if (s.config.capital.mode === "fixed" && s.config.capital.fixedUsd < s.config.capital.minUsd)
    issues.push(`Capital fixe inférieur au minimum (${s.config.capital.minUsd} USD).`);
  if (s.config.capital.percent > s.config.capital.maxPercent)
    issues.push(`Pourcentage supérieur au plafond (${s.config.capital.maxPercent} %).`);
  if (isForbiddenLegacyValue(s.config.capital.fixedUsd))
    issues.push("Valeur de stack héritée interdite.");
  if (s.config.risk.maxPerTradePct > s.config.risk.maxOpenExposurePct)
    issues.push("Le risque par trade dépasse l'exposition maximale.");
  const activePairs = new Set(s.pairs.map((p) => p.providerSymbol));
  const orphan = s.config.strategies
    .filter((st) => st.enabled && s.pairs.length > 0 && !activePairs.has(st.providerSymbol))
    .map((st) => st.providerSymbol);
  if (orphan.length) issues.push(`Paires inactives chez Bitpanda : ${orphan.join(", ")}.`);
  return { valid: issues.length === 0, issues };
}

/* --------------------------------------------------------------- moteur */

let engineTimer: ReturnType<typeof setInterval> | null = null;

export function startEngine() {
  if (!isSyncConfirmed()) {
    log("runtime", "sync_failed", "error", "Démarrage refusé : synchronisation Bitpanda non confirmée.");
    notify(true, "error", "Démarrage refusé", "Aucun calcul avant synchronisation confirmée.");
    return;
  }
  if (engineTimer) return;
  set({ engineRunning: true });
  lastSignalTs = Date.now();
  log("runtime", "engine_started", "success", "Moteur de supervision démarré.");
  notify(state.config.notifications.startStop, "success", "Moteur démarré");
  engineTimer = setInterval(() => engineTick(), 6000);
  engineTick();
}

export function stopEngine(reason = "arrêt manuel") {
  if (engineTimer) {
    clearInterval(engineTimer);
    engineTimer = null;
  }
  if (!state.engineRunning) return;
  set({ engineRunning: false });
  log("runtime", "engine_stopped", "warn", `Moteur arrêté (${reason}).`);
  notify(state.config.notifications.startStop, "warn", "Moteur arrêté", reason);
}

function cooldownKey(providerSymbol: string, strategyId: string, type: RejectionType) {
  return state.config.cooldowns.scopedByRejectionType
    ? `${providerSymbol}::${strategyId}::${type}`
    : `${providerSymbol}::${strategyId}`;
}

function expireCooldowns() {
  const now = Date.now();
  const expired = state.cooldowns.filter((c) => new Date(c.endsAt).getTime() <= now);
  if (!expired.length) return;
  set((prev) => ({ cooldowns: prev.cooldowns.filter((c) => new Date(c.endsAt).getTime() > now) }));
  expired.forEach((c) =>
    log("runtime", "cooldown_ended", "info", `Cooldown terminé : ${c.providerSymbol} / ${c.rejectionType}.`),
  );
}

function startCooldownFor(
  providerSymbol: string,
  strategyId: string,
  minutes: number,
  type: RejectionType,
  reason: string,
) {
  const key = cooldownKey(providerSymbol, strategyId, type);
  if (state.cooldowns.some((c) => c.key === key)) return;
  const duration = minutes || state.config.cooldowns.defaultMinutes;
  const cooldown: Cooldown = {
    key,
    providerSymbol,
    strategyId,
    rejectionType: type,
    startedAt: new Date().toISOString(),
    endsAt: new Date(Date.now() + duration * 60_000).toISOString(),
    reason,
  };
  set((prev) => ({ cooldowns: [cooldown, ...prev.cooldowns] }));
  log("runtime", "cooldown_started", "warn", `Cooldown ${duration} min — ${providerSymbol} / ${strategyLabel(strategyId)} (${type}).`, {
    reason,
  });
  notify(state.config.notifications.cooldown, "warn", "Cooldown activé", `${providerSymbol} — ${reason}`);
}

export const REJECTION_LABELS: Record<RejectionType, string> = {
  profitability: "Profitabilité insuffisante",
  risk: "Risque trop élevé",
  regime: "Régime de marché défavorable",
  sync: "Synchronisation absente",
  mapping: "Mapping de symbole invalide",
  capital: "Capital activé insuffisant",
  provider_limit: "Contrainte Bitpanda non respectée",
  environment: "Action interdite dans cet environnement",
};

let signalSeq = 0;
let rotationCursor = 0;

function num(params: Record<string, string | number | boolean>, key: string, fallback: number): number {
  const value = params[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Couples paire × stratégie réellement évaluables à cet instant. */
export function activeCandidates(s: AppState = state) {
  return s.pairStrategies
    .filter((row) => row.enabled)
    .filter((row) => s.globalStrategyEnabled[row.strategyId] !== false)
    .filter((row) => s.pairs.some((p) => p.providerSymbol === row.pairCode))
    .filter((row) => !s.cooldowns.some((c) => c.providerSymbol === row.pairCode && c.strategyId === row.strategyId))
    .sort((a, b) => a.priorityRank - b.priorityRank || a.pairCode.localeCompare(b.pairCode));
}

function bumpStat(strategyId: string, patch: Partial<StrategyStat>) {
  set((prev) => {
    const current = prev.strategyStats[strategyId] ?? { generated: 0, confirmed: 0, rejected: 0, netPnlUsd: 0 };
    return {
      strategyStats: {
        ...prev.strategyStats,
        [strategyId]: {
          generated: current.generated + (patch.generated ?? 0),
          confirmed: current.confirmed + (patch.confirmed ?? 0),
          rejected: current.rejected + (patch.rejected ?? 0),
          netPnlUsd: Number((current.netPnlUsd + (patch.netPnlUsd ?? 0)).toFixed(2)),
        },
      },
    };
  });
}

/* ------------------------------------------------------ régime marché */

/** Fraîcheur de la synchro Bitpanda : au-delà de 3 minutes, plus aucun signal. */
const SYNC_FRESHNESS_MS = 3 * 60_000;

export function bitpandaSyncFresh(s: AppState = state): boolean {
  if (!isSyncConfirmed(s)) return false;
  if (!s.canonical.lastSyncAt) return false;
  return Date.now() - new Date(s.canonical.lastSyncAt).getTime() <= SYNC_FRESHNESS_MS;
}

/* ------------------------------------- agrégation des skips + verrou moteur */

/** Fenêtre d'agrégation : au-delà, un nouveau résumé est produit. */
const SKIP_WINDOW_MS = 2 * 60_000;

/**
 * Enregistre un événement technique répétitif sans polluer la vue business :
 * les occurrences identiques sont comptées et résumées.
 */
function recordSkip(status: SignalStatus, reason: string, pairs: string[]) {
  const now = new Date().toISOString();
  let summarize = false;
  set((prev) => {
    const existing = prev.skips.find((s) => s.status === status && s.reason === reason);
    if (!existing) {
      summarize = true;
      return {
        skips: [{ status, reason, count: pairs.length || 1, lastAt: now, pairs }, ...prev.skips].slice(0, 20),
      };
    }
    const stale = Date.now() - Date.parse(existing.lastAt) > SKIP_WINDOW_MS;
    if (stale) summarize = true;
    return {
      skips: prev.skips.map((s) =>
        s === existing
          ? {
              ...s,
              count: stale ? pairs.length || 1 : s.count + (pairs.length || 1),
              lastAt: now,
              pairs: Array.from(new Set([...pairs, ...s.pairs])).slice(0, 12),
            }
          : s,
      ),
    };
  });

  // Un seul log par fenêtre : plus de cascade de quasi-doublons.
  if (summarize) {
    log("runtime", "signal_rejected", "info", `${SIGNAL_STATUS_LABELS[status]} — ${reason}.`, {
      pairs: pairs.join(", ") || "—",
      technical: true,
    });
  }
}

export function skipSummaries(s: AppState = state): string[] {
  return summarizeSkips(s.skips);
}

/** Active un verrou d'exécution : le moteur continue de scanner, sans nouvelle entrée. */
function engageLock(reason: string, autoReleaseConditions: string[], scope: ExecutionLock["scope"] = "global") {
  const current = state.executionLock;
  if (current && current.reason === reason && current.scope === scope) {
    set({ executionLock: { ...current, skipped: current.skipped + 1 } });
    return;
  }
  set({
    executionLock: { reason, scope, startedAt: new Date().toISOString(), autoReleaseConditions, skipped: 1 },
  });
  log("runtime", "signal_rejected", "warn", `Entrées temporairement gelées : ${reason}`, { technical: true });
}

function releaseLock(condition: string) {
  if (!state.executionLock) return;
  const previous = state.executionLock;
  set({ executionLock: null });
  log(
    "runtime",
    "cooldown_ended",
    "success",
    `Verrou d'exécution levé (${condition}) après ${previous.skipped} entrée(s) ignorée(s).`,
  );
}

export function executionLockOf(s: AppState = state): ExecutionLock | null {
  return s.executionLock;
}

/** Recalcule les instantanés de marché à partir des prix Bitpanda synchronisés. */
function refreshMarket() {
  const snapshots: Record<string, MarketSnapshot> = {};
  const unavailable: string[] = [];
  for (const pair of state.pairs) {
    const snapshot = deriveMarket(
      pair.providerSymbol,
      bucketOf(pair.providerSymbol),
      pair.lastPrice,
      state.market[pair.providerSymbol],
    );
    if (!snapshot) {
      unavailable.push(pair.providerSymbol);
      continue;
    }
    snapshots[pair.providerSymbol] = snapshot;
  }

  if (unavailable.length) {
    recordSkip(
      "invalid_market_data",
      `${PRICE_ISSUE_LABELS.placeholderPriceDetected} ou prix absent chez le provider`,
      unavailable,
    );
  }

  const globalReading = detectGlobalRegime(snapshots);
  const previousGlobal = state.globalRegime.regime;
  const pairRegimes: Record<string, MarketRegime> = {};
  const changed: string[] = [];

  for (const [pairCode, snapshot] of Object.entries(snapshots)) {
    const effective = mergeRegimes(globalReading.regime, detectPairRegime(snapshot));
    pairRegimes[pairCode] = effective;
    if (state.pairRegimes[pairCode] !== effective) changed.push(`${pairCode}:${effective}`);
  }

  set({ market: snapshots, globalRegime: globalReading, pairRegimes, unavailablePairs: unavailable });

  if (previousGlobal !== globalReading.regime) {
    log(
      "runtime",
      "global_regime_updated",
      globalReading.regime === "NEUTRAL" ? "info" : "warn",
      `Régime global : ${previousGlobal} → ${globalReading.regime}.`,
      {
        breadth: globalReading.breadth,
        avgMomentum: globalReading.avgMomentum,
        avgVolumeExpansion: globalReading.avgVolumeExpansion,
        btcTrend: globalReading.btcTrend,
        ethTrend: globalReading.ethTrend,
      },
    );
  }
  if (changed.length) {
    log("runtime", "pair_regime_updated", "info", `Régime mis à jour : ${changed.join(", ")}.`);
  }
}

export function effectiveRegimeOf(pair: string, s: AppState = state): MarketRegime {
  return s.pairRegimes[pair] ?? "NEUTRAL";
}

/* ------------------------------------------------------- boucle moteur */

/** Nombre de couples évalués par tick (rotation équitable sur l'univers). */
const EVALUATIONS_PER_TICK = 3;

/**
 * Auto-resynchronisation de la simulation : si aucun signal n'est produit
 * pendant cette fenêtre en mode `production_simulation` (tout environnement
 * autre que `production_enabled`), le moteur relance une génération complète.
 * La production réelle n'est jamais concernée.
 */
export const SIM_IDLE_RESYNC_MS = 90_000;

let lastSignalTs = Date.now();
let lastSimAutoResyncTs = 0;

/** Horodatage du dernier signal produit (exposé pour les tests / la supervision). */
export function lastSignalAt(): number {
  return lastSignalTs;
}

export function isSimulationEnvironment(s: AppState = state): boolean {
  return s.config.environment !== "production_enabled";
}

/**
 * Détecte une simulation « vide » et force une nouvelle génération :
 * purge des cooldowns, levée du verrou et évaluation de tous les candidats.
 * Retourne true si une resynchronisation a été déclenchée.
 */
export function autoResyncIdleSimulation(now: number = Date.now()): boolean {
  if (!isSimulationEnvironment()) return false;
  if (!state.engineRunning) return false;
  if (now - lastSignalTs < SIM_IDLE_RESYNC_MS) return false;
  if (now - lastSimAutoResyncTs < SIM_IDLE_RESYNC_MS) return false;

  lastSimAutoResyncTs = now;
  lastSignalTs = now;
  const purged = state.cooldowns.length;
  set({ cooldowns: [], skips: [] });
  if (state.executionLock) releaseLock("auto-resynchronisation simulation");
  log(
    "runtime",
    "sync_started",
    "info",
    `Simulation vide depuis ${Math.round(SIM_IDLE_RESYNC_MS / 1000)} s — nouvelle génération forcée (${purged} cooldown(s) purgé(s)).`,
    { technical: true },
  );
  const candidates = activeCandidates();
  candidates.forEach((row) => evaluateCandidate(row));
  recomputeCanonical();
  return true;
}

export function engineTick() {
  expireCooldowns();
  if (!isSyncConfirmed()) {
    stopEngine("synchro perdue");
    return;
  }
  refreshMarket();

  const candidates = activeCandidates();
  if (!candidates.length) return;

  for (let i = 0; i < Math.min(EVALUATIONS_PER_TICK, candidates.length); i += 1) {
    rotationCursor = (rotationCursor + 1) % candidates.length;
    evaluateCandidate(candidates[rotationCursor]!);
  }
  autoResyncIdleSimulation();
  recomputeCanonical();
}

function evaluateCandidate(row: PairStrategyConfig) {
  const { config, canonical } = state;
  const pair = state.pairs.find((p) => p.providerSymbol === row.pairCode);
  const label = `${pairLabel(row.pairCode)} (${row.pairCode})`;

  if (!pair) {
    set((prev) => ({ metrics: { ...prev.metrics, mappingAnomalies: prev.metrics.mappingAnomalies + 1 } }));
    log("runtime", "signal_rejected", "warn", `${row.pairCode} — paire non mappée chez Bitpanda Fusion.`);
    return;
  }
  if (!row.pairCode.endsWith(`-${QUOTE_CURRENCY}`)) {
    log("runtime", "signal_rejected", "error", `${row.pairCode} — devise de cotation invalide (USD uniquement).`);
    return;
  }

  const regime = effectiveRegimeOf(row.pairCode);
  const snapshot = state.market[row.pairCode];
  const boost = BOOST_PROFILES[regime];

  // A. Aucune évaluation possible sans données de marché valides.
  if (!snapshot || !bitpandaSyncFresh()) {
    recordSkip(
      "invalid_market_data",
      snapshot ? "synchronisation Bitpanda périmée" : "prix live indisponible ou invalide",
      [row.pairCode],
    );
    return;
  }

  // Paramètres de base de la paire, adaptés au régime effectif.
  const params = applyRegimeBoost(row.params, regime);
  log("runtime", "regime_boost_applied", "info", `${label} · ${strategyLabel(row.strategyId)} — boost ${regime} appliqué.`, {
    tpMultiplier: boost.tpMultiplier,
    cooldownMultiplier: boost.cooldownMultiplier,
    strategy: row.strategyId,
  });

  const tpPercent = num(params, "tpPercent", 1);
  const slPercent = num(params, "slPercent", 0.6);
  const cooldownMinutes = num(params, "cooldownMinutes", config.cooldowns.defaultMinutes);
  const minNetProfitUsd = num(params, "minExpectedNetProfitUsd", 0);
  // Seuils assouplis : le filtre de qualité repose désormais sur le retest.
  const minVolumeFactor = Number(
    (num(params, "minVolumeFactor", num(params, "volumeFactor", 1)) * THRESHOLD_RELAX.volumeFactor).toFixed(3),
  );
  const strict = params["strictMode"] === true;

  // Stratégie globale court terme : entrée 1m, validation 5m, tendance 15m.
  // Les niveaux sont plafonnés pour rester atteignables sur la durée cible.
  const timing = config.timing;
  // Coûts Bitpanda de l'aller-retour : un plafond de TP sous ce seuil rendrait
  // tout signal structurellement non rentable (cause de l'arrêt des signaux).
  const roundTripCostPercent = (DEFAULT_FEE_RATE * 2 + marketCostOf(row.pairCode).spreadRate + marketCostOf(row.pairCode).slippageRate) * 100;
  const viableTpPercent = Number(((roundTripCostPercent + config.risk.minProfitabilityPct) * 1.35).toFixed(3));
  const tpCap = Math.max(Number((timing.targetAverageTradeDurationMin * 0.08).toFixed(3)), viableTpPercent);
  const slCap = Math.max(Number((timing.targetAverageTradeDurationMin * 0.05).toFixed(3)), viableTpPercent * 0.7);
  const fastTpPercent = Math.min(tpPercent, tpCap);
  const fastSlPercent = Math.min(slPercent, slCap);

  // Biais directionnel déterministe : momentum réel arbitré par le régime.
  const momentum = snapshot.momentumScore;
  const volumeFactor = snapshot.volumeFactor;
  const structure = snapshot.structureScore;
  const directionalBias = momentum + (isBull(regime) ? 0.12 : isBear(regime) ? -0.12 : 0);
  const direction: Direction = directionalBias >= 0 ? "long" : "short";
  const aligned = direction === "long" ? momentum : -momentum;
  const baseScore = Math.max(
    0,
    Math.min(100, 50 + aligned * 28 + (volumeFactor - 1) * 22 + (direction === "long" ? structure : -structure) * 12),
  );
  const score = computeSignalScore(baseScore, direction, regime);
  const confidence = Math.round(score);
  const minScore = MIN_SCORE_BY_REGIME[regime];

  // --- Timing d'entrée : 1m = déclenchement, 5m = validation, 15m = contexte.
  // Séries chronologiques (la plus ancienne en premier) issues des prix live.
  const series1m = [...snapshot.history].reverse();
  const series5m = series1m.filter((_, i) => (series1m.length - 1 - i) % 5 === 0);
  const entryConfig = resolveEntryConfig(config.entry);
  const entryTiming = evaluateEntryTiming({
    series1m,
    series5m,
    direction,
    bias15mPercent: snapshot.emaGapPercent || seriesBiasPercent(series5m, 6),
    config: entryConfig,
  });
  if (!entryTiming.allowed && entryTiming.code) {
    recordSkip("detected", `${entryTiming.code} — ${ENTRY_BLOCK_LABELS[entryTiming.code]}`, [row.pairCode]);
    log(
      "runtime",
      "signal_rejected",
      "info",
      `${label} · ${strategyLabel(row.strategyId)} — entrée refusée [${entryTiming.code}] : ${entryTiming.detail}`,
      {
        code: entryTiming.code,
        strategy: row.strategyId,
        impulsePercent: entryTiming.impulsePercent,
        pullbackDepthPercent: entryTiming.pullbackDepthPercent,
        extensionPercent: entryTiming.extensionPercent,
        technical: false,
      },
    );
    return;
  }

  const notionalUsd = Number(
    Math.min(
      (canonical.selectedCapitalUsd * config.risk.maxPerTradePct) / 100,
      canonical.usableCapitalUsd,
    ).toFixed(2),
  );

  // Modèle de coûts Bitpanda : frais aller/retour + spread + slippage de la paire.
  const cost = marketCostOf(row.pairCode);
  const costRate = DEFAULT_FEE_RATE * 2 + cost.spreadRate + cost.slippageRate;
  const tpExtended = shouldExtendTakeProfit(direction, regime, snapshot);
  const effectiveTpPercent = tpExtended
    ? Number(Math.min(fastTpPercent * 1.25, tpCap * 1.25).toFixed(4))
    : fastTpPercent;
  const expectedMovePct = Number((effectiveTpPercent * (0.35 + (score / 100) * 0.85)).toFixed(3));
  const grossPnlUsd = Number(((notionalUsd * expectedMovePct) / 100).toFixed(2));
  const netPnlUsd = Number((grossPnlUsd - notionalUsd * costRate).toFixed(2));

  const entryPrice = snapshot.price;
  const tp =
    direction === "long"
      ? entryPrice * (1 + effectiveTpPercent / 100)
      : entryPrice * (1 - effectiveTpPercent / 100);
  const sl =
    direction === "long" ? entryPrice * (1 - fastSlPercent / 100) : entryPrice * (1 + fastSlPercent / 100);
  const targetPrice =
    direction === "long"
      ? entryPrice * (1 + expectedMovePct / 100)
      : entryPrice * (1 - expectedMovePct / 100);
  const maxDurationMin = maxTradeDurationOf(row.strategyId, timing.maxTradeDurationMin);
  const expectedDurationMin = Math.max(
    2,
    Math.min(
      maxDurationMin,
      Math.round(timing.targetAverageTradeDurationMin * (1.5 - score / 100)),
    ),
  );

  // B. Plan de trade techniquement invalide : aucun signal, event technique seul.
  const planIssue = validateTradePlan({ direction, entryPrice, takeProfit: tp, stopLoss: sl });
  if (planIssue) {
    recordSkip("invalid_market_data", PRICE_ISSUE_LABELS[planIssue], [row.pairCode]);
    return;
  }

  // C. Pré-filtre de finançabilité : on ne fabrique pas de faux trade.
  const maxExposureUsd = (canonical.selectedCapitalUsd * config.risk.maxOpenExposurePct) / 100;
  const remainingExposureUsd = Number((maxExposureUsd - canonical.openExposureUsd).toFixed(2));
  const unfundable =
    canonical.usableCapitalUsd <= 0
      ? "capital activé insuffisant"
      : notionalUsd < pair.minNotionalUsd
        ? `notionnel finançable ${notionalUsd} USD sous le minimum Bitpanda (${pair.minNotionalUsd} USD)`
        : null;
  if (unfundable) {
    recordSkip("skipped_unfundable", unfundable, [row.pairCode]);
    engageLock(unfundable, [
      "une position se ferme",
      "le minimum provider redevient atteignable",
      "le capital libre augmente",
    ]);
    return;
  }
  if (remainingExposureUsd < notionalUsd) {
    recordSkip("skipped_exposure_locked", "exposition maximale atteinte sur le capital activé", [row.pairCode]);
    engageLock("exposition maximale atteinte sur le capital activé", [
      "une position se ferme",
      "le capital sélectionné augmente",
    ]);
    return;
  }
  releaseLock("capital et exposition de nouveau disponibles");

  const policy = policyOf(config.environment);
  let rejectionType: RejectionType | null = null;
  let rejectionReason: string | null = null;

  if (score < minScore) {
    rejectionType = "regime";
    rejectionReason = `Score ${score} sous le minimum ${minScore} exigé en régime ${regime}.`;
  } else if (volumeFactor < minVolumeFactor) {
    rejectionType = "regime";
    rejectionReason = `volume_block — volume ${volumeFactor} sous le facteur requis ${minVolumeFactor} (régime ${regime}).`;
  } else if (strict && Math.abs(momentum) < 0.1) {
    rejectionType = "regime";
    rejectionReason = "rsi_block — marché neutre : confirmation supplémentaire absente (mode strict).";
  } else if (netPnlUsd <= Math.max(minNetProfitUsd, 0)) {
    rejectionType = "profitability";
    rejectionReason = `Profit net simulé ${netPnlUsd} USD (frais + spread + slippage) sous le seuil ${minNetProfitUsd} USD.`;
  } else if (expectedMovePct < config.risk.minProfitabilityPct) {
    rejectionType = "profitability";
    rejectionReason = `Gain attendu ${expectedMovePct} % sous le minimum ${config.risk.minProfitabilityPct} %.`;
  } else if (!policy.allowOrderPreview) {
    rejectionType = "environment";
    rejectionReason = `Environnement « ${policy.label} » : aucune action d'ordre.`;
  }

  signalSeq += 1;
  const signal: Signal = {
    id: `SIG-${Date.now()}-${signalSeq}`,
    createdAt: new Date().toISOString(),
    internalSymbol: row.pairCode,
    providerSymbol: pair.providerSymbol,
    strategyId: row.strategyId,
    strategyName: strategyLabel(row.strategyId),
    direction,
    entryPrice: Number(entryPrice.toFixed(6)),
    takeProfit: Number(tp.toFixed(6)),
    stopLoss: Number(sl.toFixed(6)),
    currentPrice: Number(snapshot.price.toFixed(6)),
    targetPrice: Number(targetPrice.toFixed(6)),
    confidence,
    expectedDurationMin,
    maxDurationMin,
    simulated: config.environment !== "production_enabled",
    simulatedOrderId: null,
    notionalUsd,
    status: rejectionType ? "rejected" : "confirmed",
    rejectionType,
    rejectionReason,
    environment: config.environment,
    capitalSnapshotUsd: canonical.selectedCapitalUsd,
    simulatedPnlUsd: rejectionType ? null : netPnlUsd,
    signalStatus: !rejectionType
      ? "approved_for_simulation"
      : rejectionType === "profitability"
        ? "rejected_profitability"
        : "rejected_risk",
    regime,
    score,
    grossPnlUsd: rejectionType ? null : grossPnlUsd,
    tpExtended: rejectionType ? false : tpExtended,
  };

  set((prev) => ({
    signals: [signal, ...prev.signals].slice(0, 200),
    metrics: {
      ...prev.metrics,
      generated: prev.metrics.generated + 1,
      confirmed: prev.metrics.confirmed + (rejectionType ? 0 : 1),
      rejected: prev.metrics.rejected + (rejectionType ? 1 : 0),
    },
  }));
  lastSignalTs = Date.now();
  bumpStat(row.strategyId, {
    generated: 1,
    confirmed: rejectionType ? 0 : 1,
    rejected: rejectionType ? 1 : 0,
    netPnlUsd: rejectionType ? 0 : netPnlUsd,
  });

  if (rejectionType) {
    log(
      "runtime",
      rejectionType === "profitability" ? "profitability_rejected" : "signal_rejected",
      "warn",
      `${label} · ${strategyLabel(row.strategyId)} [${regime}] — ${REJECTION_LABELS[rejectionType]} : ${rejectionReason}`,
      { strategy: row.strategyId, regime, score },
    );
    startCooldownFor(
      pair.providerSymbol,
      row.strategyId,
      Math.round(cooldownMinutes),
      rejectionType,
      REJECTION_LABELS[rejectionType],
    );
    notify(
      config.notifications.signalRejected,
      "warn",
      "Signal rejeté",
      `${label} — ${REJECTION_LABELS[rejectionType]}`,
    );
    return;
  }

  log(
    "runtime",
    "signal_created",
    "success",
    `${label} · ${strategyLabel(row.strategyId)} ${direction.toUpperCase()} confirmé [${regime}] (score ${score}, net ${netPnlUsd} USD).`,
    { notionalUsd, strategy: row.strategyId, regime, score },
  );
  notify(
    config.notifications.signalConfirmed,
    "success",
    "Signal confirmé",
    `${label} ${direction.toUpperCase()} · ${strategyLabel(row.strategyId)}`,
  );

  if (tpExtended) {
    log(
      "runtime",
      "tp_extension_activated",
      "info",
      `${label} — extension du take profit autorisée en régime ${regime} (tendance 1h alignée).`,
      { strategy: row.strategyId, tpPercent: effectiveTpPercent },
    );
  }

  // Simulation de production systématique, puis prévisualisation d'ordre
  // seulement si l'environnement autorise explicitement la soumission.
  simulateOrder(signal, grossPnlUsd, netPnlUsd, regime, tpExtended);
  if (policy.allowOrderSubmit) createOrderPreview(signal);
}

/** Simulation de production : coûts Bitpanda intégralement déduits. */
function simulateOrder(
  signal: Signal,
  pnlGrossUsd: number,
  pnlNetUsd: number,
  regime: MarketRegime,
  tpExtended: boolean,
) {
  const result: SimulationResult = {
    id: `SIM-${signal.id}`,
    ts: new Date().toISOString(),
    pair: signal.providerSymbol,
    strategyId: signal.strategyId,
    regime,
    direction: signal.direction,
    notionalUsd: signal.notionalUsd,
    pnlGrossUsd,
    pnlNetUsd,
    tpExtended,
  };
  set((prev) => ({ simulations: [result, ...prev.simulations].slice(0, 200) }));
  // Le signal devient un ordre simulé : statut et référence tracés.
  set((prev) => ({
    signals: prev.signals.map((s) =>
      s.id === signal.id ? { ...s, simulated: true, simulatedOrderId: result.id, signalStatus: "simulated_open" } : s,
    ),
  }));
  log(
    "runtime",
    "simulation_order_created",
    "info",
    `Simulation ${signal.providerSymbol} · ${strategyLabel(signal.strategyId)} — brut ${pnlGrossUsd} USD, net ${pnlNetUsd} USD.`,
    { regime, strategy: signal.strategyId },
  );
}

/* --------------------------------------------------------------- ordres */

export function createOrderPreview(signal: Signal): OrderPreview {
  const reasons = blockers();
  const policy = policyOf(state.config.environment);
  const allowed = policy.allowOrderPreview && reasons.length === 0;
  const preview: OrderPreview = {
    id: `PRV-${Date.now()}`,
    createdAt: new Date().toISOString(),
    providerSymbol: signal.providerSymbol,
    direction: signal.direction,
    notionalUsd: signal.notionalUsd,
    price: signal.entryPrice,
    allowed,
    blockReason: allowed ? null : (reasons[0] ?? `Environnement « ${policy.label} »`),
    environment: state.config.environment,
  };
  set((prev) => ({ previews: [preview, ...prev.previews].slice(0, 50) }));
  if (allowed) {
    log("runtime", "order_preview_created", "info", `Prévisualisation d'ordre ${preview.providerSymbol} créée.`);
  } else {
    log("runtime", "order_blocked_by_environment", "error", `Ordre bloqué : ${preview.blockReason}`);
  }
  return preview;
}

/* --------------------------------------------------------------- export */

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportRows(
  rows: readonly Record<string, unknown>[] | readonly object[],
  format: "csv" | "json",
  name: string,
) {
  if (!policyOf(state.config.environment).allowExport || !state.config.logs.exportEnabled) {
    toast.error("Export désactivé dans cet environnement.");
    return;
  }
  const plain = rows.map((row) => ({ ...(row as Record<string, unknown>) }));
  if (format === "json") {
    download(`${name}.json`, JSON.stringify(rows, null, 2), "application/json");
  } else {
    const headers = Array.from(new Set(plain.flatMap((r) => Object.keys(r))));
    const csv = [
      headers.join(","),
      ...plain.map((r) =>
        headers
          .map((h) => {
            const value = r[h];
            const str = value === null || value === undefined ? "" : String(value);
            return `"${str.replace(/"/g, '""')}"`;
          })
          .join(","),
      ),
    ].join("\n");
    download(`${name}.csv`, csv, "text/csv");
  }
  log("activity", "user_exported_logs", "info", `Export ${format.toUpperCase()} — ${name} (${rows.length} lignes).`);
  toast.success(`Export ${format.toUpperCase()} généré`);
}

export function trackPageView(page: string, type: LogType = "user_opened_production_page") {
  log("activity", type, "info", `Page consultée : ${page}.`);
}
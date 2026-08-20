/**
 * Types canoniques de l'application.
 * Provider unique autorisé : Bitpanda Fusion. Devise de référence : USD.
 */

export const PROVIDER_NAME = "Bitpanda Fusion" as const;
/** Providers acceptés côté front (le backend arbitre lequel est actif). */
export const SUPPORTED_PROVIDER_NAMES = ["Bitpanda Fusion", "Binance", "bitpanda_fusion", "binance"] as const;
export type SupportedProviderName = (typeof SUPPORTED_PROVIDER_NAMES)[number];

export function isSupportedProviderName(value: string): value is SupportedProviderName {
  return (SUPPORTED_PROVIDER_NAMES as readonly string[]).includes(value);
}
export const QUOTE_CURRENCY = "USDC" as const;

/**
 * Devises de règlement acceptées comme devise canonique de trading.
 * Le provider actif impose la sienne (wallet EUR/USDC -> USDC).
 */
export const SETTLEMENT_CURRENCIES = ["USD", "USDC", "USDT"] as const;
export type SettlementCurrency = (typeof SETTLEMENT_CURRENCIES)[number];

export function isSettlementCurrency(value: string): boolean {
  return (SETTLEMENT_CURRENCIES as readonly string[]).includes(value);
}

export type Environment =
  | "development"
  | "simulation"
  | "production_readonly"
  | "production_enabled";

export interface EnvironmentPolicy {
  id: Environment;
  label: string;
  description: string;
  apiPermissions: "none" | "read" | "read_write";
  allowOrderPreview: boolean;
  allowOrderSubmit: boolean;
  logLevel: "debug" | "standard" | "audit";
  allowExport: boolean;
  bannerTone: "info" | "neutral" | "warning" | "danger";
}

export type SyncStatus = "idle" | "syncing" | "synced" | "error" | "mismatch";

/** Source de vérité unique — aucun module ne doit stocker sa propre vérité financière. */
export interface CanonicalState {
  grossBalanceUsd: number;
  selectedCapitalUsd: number;
  usableCapitalUsd: number;
  openExposureUsd: number;
  freeTradableBalanceUsd: number;
  lockedBalanceUsd: number;
  /** Devise canonique renvoyée par le provider actif (USD, USDC…). */
  quoteCurrency: string;
  /** Code du provider actif (bitpanda_fusion, binance, …). */
  providerName: string;
  providerEnvironment: Environment;
  lastSyncAt: string | null;
  syncStatus: SyncStatus;
  syncError: string | null;
  resyncCount: number;
  providerLatencyMs: number | null;
}

export interface ProviderPair {
  providerSymbol: string; // BASE-USDC
  base: string;
  quote: string;
  active: boolean;
  minNotionalUsd: number;
  tickSize: number;
  stepSize: number;
  lastPrice: number;
}

export interface ProviderSnapshot {
  pairs: ProviderPair[];
  grossBalanceUsd: number;
  lockedBalanceUsd: number;
  latencyMs: number;
  fetchedAt: string;
}

export type Direction = "long" | "short";

export type RejectionType =
  | "profitability"
  | "risk"
  | "regime"
  | "sync"
  | "mapping"
  | "capital"
  | "provider_limit"
  | "environment";

export interface Signal {
  id: string;
  createdAt: string;
  internalSymbol: string; // ex: BTC/USDT (label historique)
  providerSymbol: string; // ex: BTC-USDC (canonique provider)
  strategyId: string;
  strategyName: string;
  direction: Direction;
  entryPrice: number;
  takeProfit: number;
  stopLoss: number;
  /** Dernier prix live de la paire (source moteur), null si indisponible. */
  currentPrice?: number | null;
  /** Objectif réaliste attendu sur la durée cible (≠ niveau TP dur). */
  targetPrice?: number | null;
  confidence: number; // 0..100
  expectedDurationMin: number;
  /** Durée maximale avant sortie forcée (stratégie court terme). */
  maxDurationMin?: number;
  /** Le signal est exécuté en simulation (aucun ordre réel envoyé). */
  simulated?: boolean;
  /** Identifiant de l'ordre simulé généré à partir du signal. */
  simulatedOrderId?: string | null;
  notionalUsd: number;
  status: "confirmed" | "rejected";
  rejectionType: RejectionType | null;
  rejectionReason: string | null;
  environment: Environment;
  capitalSnapshotUsd: number;
  simulatedPnlUsd: number | null;
  /** Statut détaillé de la machine d'état (voir signal-status.ts). */
  signalStatus?: string;
  /** Régime effectif de la paire au moment de l'évaluation. */
  regime?: string;
  /** Score final après pondération par le régime. */
  score?: number;
  grossPnlUsd?: number | null;
  tpExtended?: boolean;
}

export interface Cooldown {
  key: string; // pair::strategy::rejectionType
  providerSymbol: string;
  strategyId: string;
  rejectionType: RejectionType;
  startedAt: string;
  endsAt: string;
  reason: string;
}

export type LogFamily = "activity" | "runtime";
export type LogLevel = "info" | "success" | "warn" | "error";

export type LogType =
  | "sync_started"
  | "sync_succeeded"
  | "sync_failed"
  | "balance_mismatch_detected"
  | "legacy_value_blocked"
  | "signal_created"
  | "signal_rejected"
  | "global_regime_updated"
  | "pair_regime_updated"
  | "regime_boost_applied"
  | "simulation_order_created"
  | "tp_extension_activated"
  | "cooldown_started"
  | "cooldown_ended"
  | "provider_symbol_normalized"
  | "profitability_rejected"
  | "order_preview_created"
  | "order_blocked_by_environment"
  | "config_changed"
  | "environment_switched"
  | "user_opened_production_page"
  | "user_exported_logs"
  | "engine_started"
  | "engine_stopped";

export interface LogEntry {
  id: string;
  ts: string;
  family: LogFamily;
  type: LogType;
  level: LogLevel;
  message: string;
  context?: Record<string, string | number | boolean | null>;
}

export interface Strategy {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  internalSymbol: string;
  providerSymbol: string;
  direction: "both" | Direction;
  minConfidence: number;
  cooldownMinutes: number;
  maxNotionalPct: number; // % du capital sélectionné
}

export type CapitalMode = "fixed" | "percent";

/** Timeframes et durées de la stratégie globale court terme. */
export interface TimingConfig {
  /** Timing d'entrée. */
  entryTimeframe: string;
  /** Validation principale du setup. */
  setupTimeframe: string;
  /** Filtre de tendance. */
  confirmationTimeframe: string;
  targetAverageTradeDurationMin: number;
  maxTradeDurationMin: number;
  allowEarlyExit: boolean;
  earlyExitOnMomentumFade: boolean;
  earlyExitOnVolumeDrop: boolean;
  earlyExitOnStructureBreak: boolean;
}

export interface AppConfig {
  version: number;
  provider: {
    name: SupportedProviderName;
    apiKeyLabel: string;
    readFirst: boolean;
    timeoutMs: number;
  };
  quoteCurrency: string;
  environment: Environment;
  timing: TimingConfig;
  /** Timing d'entrée global : impulsion, pullback, retest, rebond. */
  entry: import("./entry-timing").EntryTimingConfig;
  capital: {
    mode: CapitalMode;
    fixedUsd: number;
    percent: number;
    minUsd: number;
    maxPercent: number;
  };
  risk: {
    maxOpenExposurePct: number;
    maxPerTradePct: number;
    minProfitabilityPct: number;
  };
  cooldowns: {
    defaultMinutes: number;
    scopedByRejectionType: boolean;
  };
  monitoring: {
    latencyWarnMs: number;
    balanceDriftTolerancePct: number;
  };
  logs: {
    retention: number;
    exportEnabled: boolean;
  };
  notifications: {
    signalDetected: boolean;
    signalConfirmed: boolean;
    signalRejected: boolean;
    cooldown: boolean;
    resyncRequired: boolean;
    balanceAnomaly: boolean;
    environmentChanged: boolean;
    startStop: boolean;
  };
  strategies: Strategy[];
}

export interface OrderPreview {
  id: string;
  createdAt: string;
  providerSymbol: string;
  direction: Direction;
  notionalUsd: number;
  price: number;
  allowed: boolean;
  blockReason: string | null;
  environment: Environment;
}
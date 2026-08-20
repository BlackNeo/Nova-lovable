import { toInternalLabel, toProviderSymbol } from "./symbols";
import { ENTRY_DEFAULTS } from "./entry-timing";
import type { AppConfig, Strategy } from "./types";
import { PROVIDER_NAME, QUOTE_CURRENCY } from "./types";

/** Version du schéma d'état persisté. Toute version inférieure est purgée. */
export const STATE_VERSION = 1;
export const STORAGE_KEY = `nova-cockpit:state:v${STATE_VERSION}`;

/** Clés d'anciennes applications à purger systématiquement au boot. */
export const LEGACY_STORAGE_PREFIXES = [
  "swift-signal",
  "swift_signal",
  "signal-buddy",
  "trading-stack",
  "stack",
  "balance",
  "preset",
  "nova-cockpit:state:v0",
];

/** Stacks legacy interdites : jamais réinjectées comme capital. */
export const FORBIDDEN_LEGACY_STACKS = [23, 80, 100, 109];

export function isForbiddenLegacyValue(value: number): boolean {
  if (!Number.isFinite(value) || value <= 0) return false;
  return FORBIDDEN_LEGACY_STACKS.some((base) => Math.floor(value) === base);
}

const TRACKED = [
  "BTC",
  "ETH",
  "SOL",
  "LTC",
  "BNB",
  "XRP",
  "ADA",
  "AVAX",
  "DOT",
  "LINK",
] as const;

export const MAX_TRACKED_PAIRS = 10;

function strategy(base: string, index: number): Strategy {
  const swift = index % 2 === 0;
  return {
    id: `${base.toLowerCase()}-${swift ? "swift" : "momentum"}`,
    name: swift ? `Swift ${base}` : `Momentum ${base}`,
    description: swift
      ? "Impulsions court terme avec filtre anti faux positifs et sortie rapide."
      : "Suivi de tendance intraday avec confirmation de volume.",
    enabled: index < 6,
    internalSymbol: toInternalLabel(base),
    providerSymbol: toProviderSymbol(base),
    direction: "both",
    minConfidence: swift ? 62 : 68,
    cooldownMinutes: swift ? 8 : 15,
    maxNotionalPct: swift ? 12 : 18,
  };
}

/** Configuration initiale propre : USD + Bitpanda Fusion comme provider unique. */
export const INITIAL_CONFIG: AppConfig = {
  version: STATE_VERSION,
  provider: {
    name: PROVIDER_NAME,
    apiKeyLabel: "BITPANDA_FUSION_API_KEY",
    readFirst: true,
    timeoutMs: 8000,
  },
  quoteCurrency: QUOTE_CURRENCY,
  environment: "simulation",
  timing: {
    entryTimeframe: "1m",
    setupTimeframe: "5m",
    confirmationTimeframe: "15m",
    targetAverageTradeDurationMin: 10,
    maxTradeDurationMin: 15,
    allowEarlyExit: true,
    earlyExitOnMomentumFade: true,
    earlyExitOnVolumeDrop: true,
    earlyExitOnStructureBreak: true,
  },
  entry: { ...ENTRY_DEFAULTS },
  capital: {
    mode: "percent",
    fixedUsd: 500,
    percent: 40,
    minUsd: 50,
    maxPercent: 80,
  },
  risk: {
    maxOpenExposurePct: 60,
    maxPerTradePct: 15,
    minProfitabilityPct: 0.45,
  },
  cooldowns: {
    defaultMinutes: 10,
    scopedByRejectionType: true,
  },
  monitoring: {
    latencyWarnMs: 450,
    balanceDriftTolerancePct: 1.5,
  },
  logs: {
    retention: 500,
    exportEnabled: true,
  },
  notifications: {
    signalDetected: true,
    signalConfirmed: true,
    signalRejected: true,
    cooldown: true,
    resyncRequired: true,
    balanceAnomaly: true,
    environmentChanged: true,
    startStop: true,
  },
  strategies: TRACKED.slice(0, MAX_TRACKED_PAIRS).map(strategy),
};
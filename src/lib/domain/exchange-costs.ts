/**
 * Modèle de coûts NORMALISÉ PAR EXCHANGE.
 *
 * Objectif : `expectedNetPnlUsd` doit refléter les conditions réelles du
 * provider actif — barème maker/taker explicite et slippage estimé propre à
 * l'exchange — au lieu d'un net purement théorique.
 *
 * Cascade de résolution (jamais de valeur codée en dur côté appelant) :
 *   frais réels du compte (`ExchangeProvider.getFees`)
 *     → défauts documentés de l'exchange (`EXCHANGE_COST_DEFAULTS`)
 *       → défauts profil historiques (compatibilité stricte).
 *
 * Le profil paire × stratégie garde toujours le dernier mot quand il définit
 * explicitement un taux : aucun flux de simulation existant n'est modifié.
 *
 * Module PUR : aucun accès réseau, aucun secret.
 */

import type { ProviderCode } from "../providers/types";
import type { TradeCostProfile } from "./trade-costs";

/** Paramètres de slippage estimé, exprimés en % du notionnel. */
export interface ExchangeSlippageModel {
  /** Slippage plancher structurel de l'exchange. */
  basePct: number;
  /** Impact marginal par unité de profondeur consommée. */
  depthImpactFactor: number;
  minPct: number;
  maxPct: number;
}

/** Origine effective du barème appliqué (traçabilité dans les logs). */
export type ExchangeCostSource = "account" | "exchange_default" | "profile_fallback";

export interface ExchangeCostModel {
  providerCode: string;
  makerRate: number;
  takerRate: number;
  slippage: ExchangeSlippageModel;
  source: ExchangeCostSource;
  tier: string | null;
  error: string | null;
}

/** Barème appliqué quand aucun taux de compte n'est exploitable. */
export interface ExchangeCostDefaults {
  makerRate: number;
  takerRate: number;
  slippage: ExchangeSlippageModel;
}

/**
 * Défauts par exchange. Bitpanda Fusion reste sur le barème historique
 * (0,10 % / 0,15 %) ; Binance Spot utilise le barème public 0,10 % avec un
 * carnet plus profond, donc un slippage de base plus faible.
 */
export const EXCHANGE_COST_DEFAULTS: Record<ProviderCode, ExchangeCostDefaults> = {
  // Bitpanda Fusion : barème historique conservé à l'identique (compatibilité
  // stricte des simulations déjà journalisées).
  bitpanda_fusion: {
    makerRate: 0.001,
    takerRate: 0.001,
    slippage: { basePct: 0.02, depthImpactFactor: 0.4, minPct: 0.01, maxPct: 0.3 },
  },
  // Binance Spot : 0,10 % maker/taker, carnet plus profond donc slippage plus
  // faible à profondeur consommée équivalente.
  binance: {
    makerRate: 0.001,
    takerRate: 0.001,
    slippage: { basePct: 0.012, depthImpactFactor: 0.3, minPct: 0.005, maxPct: 0.25 },
  },
};

/** Barème neutre pour un provider inconnu : on retombe sur le profil. */
const UNKNOWN_DEFAULTS: ExchangeCostDefaults = {
  makerRate: 0.001,
  takerRate: 0.001,
  slippage: { basePct: 0.02, depthImpactFactor: 0.4, minPct: 0.01, maxPct: 0.3 },
};

export function exchangeCostDefaults(providerCode: string | null | undefined): ExchangeCostDefaults {
  if (!providerCode) return UNKNOWN_DEFAULTS;
  return EXCHANGE_COST_DEFAULTS[providerCode as ProviderCode] ?? UNKNOWN_DEFAULTS;
}

/** Frais tels qu'exposés par le contrat `ExchangeProvider` (forme minimale). */
export interface ExchangeFeeSnapshot {
  makerRate?: number | null;
  takerRate?: number | null;
  accountFeeRate?: number | null;
  tier?: string | null;
  source?: "account" | "default";
  error?: string | null;
  /** Métadonnées de slippage éventuellement publiées par le provider. */
  slippage?: Partial<ExchangeSlippageModel> | null;
}

function positive(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value < 0.05 ? value : null;
}

function mergeSlippage(base: ExchangeSlippageModel, patch?: Partial<ExchangeSlippageModel> | null): ExchangeSlippageModel {
  if (!patch) return base;
  const num = (value: number | undefined, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
  const minPct = num(patch.minPct, base.minPct);
  return {
    basePct: num(patch.basePct, base.basePct),
    depthImpactFactor: num(patch.depthImpactFactor, base.depthImpactFactor),
    minPct,
    maxPct: Math.max(minPct, num(patch.maxPct, base.maxPct)),
  };
}

/**
 * Construit le modèle de coûts du provider actif.
 * `fees` absent ou inexploitable → défauts de l'exchange, sans erreur bloquante.
 */
export function resolveExchangeCostModel(input: {
  providerCode: string | null | undefined;
  fees?: ExchangeFeeSnapshot | null;
  /** Surcharges explicites (configuration), prioritaires sur les défauts. */
  overrides?: Partial<ExchangeCostDefaults> | null;
}): ExchangeCostModel {
  const defaults = exchangeCostDefaults(input.providerCode);
  const slippageBase = mergeSlippage(defaults.slippage, input.overrides?.slippage ?? null);
  const slippage = mergeSlippage(slippageBase, input.fees?.slippage ?? null);
  const overrideMaker = positive(input.overrides?.makerRate);
  const overrideTaker = positive(input.overrides?.takerRate);

  const accountMaker = positive(input.fees?.makerRate) ?? positive(input.fees?.accountFeeRate);
  const accountTaker = positive(input.fees?.takerRate) ?? positive(input.fees?.accountFeeRate);
  const hasAccount = input.fees?.source === "account" && (accountMaker !== null || accountTaker !== null);

  const makerRate = hasAccount
    ? (accountMaker ?? accountTaker ?? overrideMaker ?? defaults.makerRate)
    : (overrideMaker ?? defaults.makerRate);
  const takerRate = hasAccount
    ? (accountTaker ?? accountMaker ?? overrideTaker ?? defaults.takerRate)
    : (overrideTaker ?? defaults.takerRate);

  return {
    providerCode: input.providerCode ?? "unknown",
    makerRate,
    takerRate,
    slippage,
    source: hasAccount ? "account" : input.providerCode ? "exchange_default" : "profile_fallback",
    tier: input.fees?.tier ?? null,
    error: input.fees?.error ?? null,
  };
}

/**
 * Fusionne le modèle exchange dans un profil de coûts paire × stratégie.
 * Le profil reste prioritaire : l'exchange ne comble que les valeurs absentes.
 */
export function mergeCostProfile(
  model: ExchangeCostModel | null | undefined,
  profile: TradeCostProfile,
  /**
   * Socle par défaut du profil : une valeur de profil égale au socle est
   * considérée comme NON explicite, donc remplaçable par le modèle exchange.
   * Une valeur réglée à la main (JSON/DB) reste toujours prioritaire.
   */
  profileDefaults?: Partial<TradeCostProfile> | null,
): TradeCostProfile {
  if (!model) return profile;
  const pick = (key: keyof TradeCostProfile, exchangeValue: number): number => {
    const current = profile[key];
    if (typeof current !== "number" || !Number.isFinite(current)) return exchangeValue;
    const fallback = profileDefaults?.[key];
    if (typeof fallback === "number" && current === fallback) return exchangeValue;
    return current;
  };
  return {
    ...profile,
    makerFeeRate: pick("makerFeeRate", model.makerRate),
    takerFeeRate: pick("takerFeeRate", model.takerRate),
    baseSlippagePct: pick("baseSlippagePct", model.slippage.basePct),
    depthImpactFactor: pick("depthImpactFactor", model.slippage.depthImpactFactor),
    minSlippagePct: pick("minSlippagePct", model.slippage.minPct),
    maxSlippagePct: pick("maxSlippagePct", model.slippage.maxPct),
  };
}

/** Champs scalaires additifs journalisés avec chaque décision. */
export function costModelTrace(model: ExchangeCostModel | null | undefined) {
  if (!model) return {};
  return {
    feeModelSource: model.source,
    makerRate: model.makerRate,
    takerRate: model.takerRate,
    slippageBasePct: model.slippage.basePct,
    slippageMaxPct: model.slippage.maxPct,
    costProviderCode: model.providerCode,
  };
}

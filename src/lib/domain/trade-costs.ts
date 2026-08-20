/**
 * Modèle de coûts d'exécution par paire — frais, spread et slippage.
 *
 * Le slippage n'est plus un taux fixe : il combine un slippage de base propre
 * à la paire et un impact proportionnel au rapport taille d'ordre / profondeur
 * réelle du carnet, plafonné par le profil.
 */

import { mergeCostProfile, type ExchangeCostModel } from "./exchange-costs";
import type { SwiftProfile } from "./swift-profile";

/** Champs de profil réellement consommés par le modèle de coûts. */
export type TradeCostProfile = Pick<
  SwiftProfile,
  "baseSlippagePct" | "depthImpactFactor" | "maxSlippagePct"
> &
  Partial<
    Pick<SwiftProfile, "minSlippagePct" | "makerFeeRate" | "takerFeeRate" | "entryExecution" | "exitExecution">
  >;

export interface TradeCostInput {
  /** Notionnel réellement envoyé, en devise de règlement. */
  notionalUsd: number;
  /** Spread courant en % du prix. */
  spreadPercent: number;
  /** Profondeur exploitable du carnet (min bid/ask), en devise de règlement. */
  depthUsd: number;
  /**
   * Taux de frais réel du compte chez le provider (0.001 = 0,1 %).
   * Quand il est fourni et > 0, il prime sur les taux maker/taker du profil.
   */
  feeRate?: number;
  profile: TradeCostProfile;
  /**
   * Modèle de coûts de l'exchange actif (frais maker/taker + slippage estimé).
   * Additif : absent → comportement historique strictement inchangé.
   */
  costModel?: ExchangeCostModel | null;
  /**
   * Socle par défaut du profil : permet au modèle exchange de remplacer les
   * valeurs non personnalisées sans écraser les réglages explicites.
   */
  profileDefaults?: Partial<TradeCostProfile> | null;
  /** Sortie estimée (notionnel de sortie) ; par défaut identique à l'entrée. */
  exitNotionalUsd?: number;
}

export interface TradeCosts {
  entryFeeUsd: number;
  exitFeeUsd: number;
  spreadCostUsd: number;
  slippageUsd: number;
  /** Taux de slippage effectif appliqué (% du notionnel). */
  slippagePct: number;
  /** Part de la profondeur consommée par l'ordre (%). */
  depthUsagePct: number;
  totalCostUsd: number;
  /** PnL brut attendu : notionnel de sortie − notionnel d'entrée. */
  expectedGrossPnlUsd: number;
  /** Frais aller-retour (entrée + sortie). */
  expectedFeesUsd: number;
  /** Coût de slippage modélisé. */
  expectedSlippageUsd: number;
  /** Coût de spread (isolé des frais et du slippage). */
  expectedSpreadUsd: number;
  /** Net attendu = brut − frais − slippage − spread. */
  expectedNetPnlUsd: number;
  /** Paramètres de coûts réellement appliqués (traçabilité). */
  applied: {
    entryFeeRate: number;
    exitFeeRate: number;
    entryExecution: "maker" | "taker";
    exitExecution: "maker" | "taker";
    minSlippagePct: number;
    maxSlippagePct: number;
    feeRateSource: "account" | "profile" | "exchange_account" | "exchange_default";
    /** Provider dont le barème a été appliqué (null si profil seul). */
    costProviderCode: string | null;
  };
}

function round(value: number): number {
  return Number.isFinite(value) ? Number(value.toFixed(4)) : 0;
}

function rate(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && (value as number) >= 0 ? (value as number) : fallback;
}

/**
 * Estime le coût aller-retour d'un ordre simulé pour une paire donnée.
 * Profondeur nulle ou inconnue → slippage plafonné (hypothèse pessimiste).
 */
export function estimateTradeCosts(input: TradeCostInput): TradeCosts {
  const notional = Math.max(0, input.notionalUsd);
  const exitNotional = Math.max(0, input.exitNotionalUsd ?? notional);
  const spreadPct = Number.isFinite(input.spreadPercent) && input.spreadPercent > 0 ? input.spreadPercent : 0;
  const depth = Number.isFinite(input.depthUsd) && input.depthUsd > 0 ? input.depthUsd : 0;

  // Frais : le taux réel du compte prime ; sinon maker/taker du profil selon
  // le mode d'exécution simulé de chaque jambe.
  const costModel = input.costModel ?? null;
  // Profil effectif : les valeurs non personnalisées héritent du barème exchange.
  const profile = mergeCostProfile(costModel, input.profile, input.profileDefaults ?? null);
  const accountFee = Number.isFinite(input.feeRate) && (input.feeRate as number) > 0 ? (input.feeRate as number) : null;
  const makerFee = rate(profile.makerFeeRate, 0.001);
  const takerFee = rate(profile.takerFeeRate, 0.001);
  const entryExecution = profile.entryExecution ?? "taker";
  const exitExecution = profile.exitExecution ?? "taker";
  // Barème maker/taker explicite : les frais réels du compte exchange priment,
  // jambe par jambe, sur le taux plat historique.
  const exchangeAccount = costModel && costModel.source === "account" ? costModel : null;
  const legRate = (execution: "maker" | "taker") =>
    exchangeAccount
      ? execution === "maker"
        ? exchangeAccount.makerRate
        : exchangeAccount.takerRate
      : (accountFee ?? (execution === "maker" ? makerFee : takerFee));
  const entryFeeRate = legRate(entryExecution);
  const exitFeeRate = legRate(exitExecution);

  const minSlippagePct = rate(profile.minSlippagePct, 0);
  const maxSlippagePct = Math.max(minSlippagePct, profile.maxSlippagePct);
  const depthUsage = depth > 0 ? notional / depth : 1;
  const modelled = profile.baseSlippagePct + profile.depthImpactFactor * depthUsage * 100;
  const slippagePct = Math.min(maxSlippagePct, Math.max(minSlippagePct, modelled));

  const entryFeeUsd = notional * entryFeeRate;
  const exitFeeUsd = exitNotional * exitFeeRate;
  const spreadCostUsd = notional * (spreadPct / 100);
  const slippageUsd = notional * (slippagePct / 100);
  const feesUsd = entryFeeUsd + exitFeeUsd;
  const grossPnlUsd = exitNotional - notional;
  const netPnlUsd = grossPnlUsd - feesUsd - slippageUsd - spreadCostUsd;

  return {
    entryFeeUsd: round(entryFeeUsd),
    exitFeeUsd: round(exitFeeUsd),
    spreadCostUsd: round(spreadCostUsd),
    slippageUsd: round(slippageUsd),
    slippagePct: round(slippagePct),
    depthUsagePct: round(depthUsage * 100),
    totalCostUsd: round(entryFeeUsd + exitFeeUsd + spreadCostUsd + slippageUsd),
    expectedGrossPnlUsd: round(grossPnlUsd),
    expectedFeesUsd: round(feesUsd),
    expectedSlippageUsd: round(slippageUsd),
    expectedSpreadUsd: round(spreadCostUsd),
    expectedNetPnlUsd: round(netPnlUsd),
    applied: {
      entryFeeRate,
      exitFeeRate,
      entryExecution,
      exitExecution,
      minSlippagePct,
      maxSlippagePct,
      feeRateSource: exchangeAccount
        ? "exchange_account"
        : accountFee !== null
          ? "account"
          : costModel
            ? "exchange_default"
            : "profile",
      costProviderCode: costModel?.providerCode ?? null,
    },
  };
}
/**
 * Co-pilot AI (couche déterministe) : avant de rejeter un setup ou de déclarer
 * le moteur arrêté, on vérifie si le problème est corrigeable de façon fiable.
 *
 * Module pur (aucun accès réseau / base) : utilisable côté moteur et côté UI.
 *
 * Principes :
 *  - Qualité d'entrée > fréquence : on n'assouplit jamais un setup faible.
 *  - Le RSI reste actif mais ne bloque jamais SEUL un setup par ailleurs solide.
 *  - Les filtres de volume peuvent être assouplis temporairement en marché calme
 *    sur les paires liquides.
 *  - La rentabilité minimale ne bloque que si l'écart est réellement significatif.
 *  - BTC / ETH : plus stricts dès que le signal est faible ou proche des seuils.
 */

import { resolveConfidenceThreshold } from "./confidence-threshold";
import { evaluateVolumeZone, isVolumeBlockCode, type VolumeZoneDecision } from "./volume-decision";
import type { SwiftProfile } from "./swift-profile";
import type { RsiDecisionStatus } from "./rsi-decision";

export type PairTier = "favored" | "standard" | "strict";

/** Paires privilégiées : elles génèrent les opportunités les plus exploitables. */
const FAVORED = ["SOL", "XRP", "LINK", "DOGE", "SUI"];
/** Paires majeures : exigence renforcée quand le signal est faible. */
const STRICT = ["BTC", "ETH"];

export function baseAssetOf(pair: string): string {
  return (pair.split(/[-/]/)[0] ?? pair).replace(/(USDC|USDT|USD)$/i, "").toUpperCase();
}

export function pairTierOf(pair: string): PairTier {
  const base = baseAssetOf(pair);
  if (STRICT.includes(base)) return "strict";
  if (FAVORED.includes(base)) return "favored";
  return "standard";
}

export type RsiState = "oversold" | "weak" | "neutral" | "strong" | "overbought";

export function rsiStateOf(rsi: number): RsiState {
  if (!Number.isFinite(rsi)) return "neutral";
  if (rsi < 30) return "oversold";
  if (rsi < 45) return "weak";
  if (rsi < 60) return "neutral";
  if (rsi < 78) return "strong";
  return "overbought";
}

export interface SetupSnapshot {
  pair: string;
  strategy: string;
  /** RSI 5m courant. */
  rsi: number;
  /** Volume notionnel de la dernière minute (devise de règlement). */
  quoteVolume1mUsd: number;
  /** Volume notionnel des 5 dernières minutes. */
  quoteVolume5mUsd: number;
  /** Seuils de volume configurés pour la paire. */
  minQuoteVolume1mUsd: number;
  minQuoteVolume5mUsd: number;
  /** Net attendu après frais / spread / slippage, sur le notionnel réellement envoyé. */
  expectedNetUsd: number;
  /** Net minimal exigé pour la paire. */
  minNetUsd: number;
  /** Spread courant en % du prix. */
  spreadPercent: number;
  maxSpreadPercent: number;
  /** Mode de timing d'entrée résolu (pullback, retest, early…). */
  entryMode: string;
  /** Nombre de contrôles de readiness validés / total. */
  checksPassed: number;
  checksTotal: number;
  /** Profondeur du carnet côté bid / ask (devise de règlement). Optionnel. */
  bidDepthUsd?: number;
  askDepthUsd?: number;
  minDepthUsd?: number;
  /** Volume relatif 1m vs 5m et son minimum configuré. Optionnel. */
  relativeVolume?: number;
  minRelativeVolume?: number;
  /** Priorité de la stratégie (1 = la plus prioritaire). */
  priorityRank?: number;
  /** Régime de marché de la paire (contextualise le RSI). */
  regime?: string;
  /** Décision RSI contextuelle déjà calculée par la readiness. */
  rsiDecisionStatus?: RsiDecisionStatus;
  /** Raisons normalisées de cette décision (codes machine). */
  rsiDecisionReasons?: string[];
}

/**
 * Score de confiance 0-100 : qualité intrinsèque du setup, indépendamment du
 * filtre qui bloque. Sert de garde-fou à toute correction du Co-pilot.
 */
export function confidenceScore(s: SetupSnapshot): number {
  const total = Math.max(1, s.checksTotal);
  let score = (s.checksPassed / total) * 55;

  const rsi = rsiStateOf(s.rsi);
  score += rsi === "strong" ? 15 : rsi === "neutral" ? 11 : rsi === "weak" ? 5 : rsi === "oversold" ? 3 : 0;

  const volRatio = s.minQuoteVolume1mUsd > 0 ? s.quoteVolume1mUsd / s.minQuoteVolume1mUsd : 1;
  score += volRatio >= 1 ? 12 : volRatio >= 0.7 ? 7 : volRatio >= 0.5 ? 3 : 0;

  const netRatio = s.minNetUsd > 0 ? s.expectedNetUsd / s.minNetUsd : 1;
  score += netRatio >= 1.3 ? 12 : netRatio >= 1 ? 9 : netRatio >= 0.85 ? 5 : 0;

  const spreadOk = s.maxSpreadPercent > 0 ? s.spreadPercent <= s.maxSpreadPercent : true;
  score += spreadOk ? 6 : 0;

  if (s.entryMode === "pullback" || s.entryMode === "retest") score += 4;
  if (pairTierOf(s.pair) === "strict" && rsi !== "strong") score -= 6;

  // Pondération par stratégie : chaque cœur Swift privilégie sa propre qualité
  // de setup (retest propre pour le pullback, expansion réelle pour le breakout).
  if (s.strategy === "pullback") {
    if (s.entryMode === "retest") score += 5;
    else if (s.entryMode !== "pullback") score -= 5;
  } else if (s.strategy === "breakout-atr") {
    const rel = s.minRelativeVolume && s.minRelativeVolume > 0 ? (s.relativeVolume ?? 0) / s.minRelativeVolume : 1;
    score += rel >= 1.2 ? 6 : rel >= 1 ? 3 : -5;
    if (rsi === "strong") score += 3;
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

export type CopilotAction = "accept" | "relax" | "revaluate" | "reject";

/**
 * Décision du bloc volume pour un setup : trois zones, seuils configurables.
 * Point d'entrée unique du `volume_block` dans le Co-pilot.
 */
export function volumeZoneOf(s: SetupSnapshot, notionalUsd?: number): VolumeZoneDecision {
  return evaluateVolumeZone({
    pair: s.pair,
    strategy: s.strategy,
    quoteVolume1mUsd: s.quoteVolume1mUsd,
    minQuoteVolume1mUsd: s.minQuoteVolume1mUsd,
    quoteVolume5mUsd: s.quoteVolume5mUsd,
    minQuoteVolume5mUsd: s.minQuoteVolume5mUsd,
    ...(s.relativeVolume !== undefined ? { relativeVolume: s.relativeVolume } : {}),
    ...(s.minRelativeVolume !== undefined ? { minRelativeVolume: s.minRelativeVolume } : {}),
    ...(notionalUsd !== undefined ? { notionalUsd } : {}),
  });
}

export interface CopilotVerdict {
  action: CopilotAction;
  /** Le setup peut-il continuer vers l'exécution ? */
  allow: boolean;
  confidence: number;
  tier: PairTier;
  rsiState: RsiState;
  /** Corrections appliquées de façon fiable par le Co-pilot. */
  corrections: string[];
  reason: string;
}

/** Confiance minimale pour autoriser une correction, par niveau de paire. */
const RELAX_MIN_CONFIDENCE: Record<PairTier, number> = { favored: 62, standard: 68, strict: 80 };

/**
 * Réévalue un blocage : renvoie une correction fiable quand elle existe,
 * sinon confirme le rejet avec sa raison lisible.
 *
 * @param blockCode code machine du filtre bloquant (ou null si aucun blocage).
 */
export function copilotReview(input: { setup: SetupSnapshot; blockCode: string | null }): CopilotVerdict {
  const s = input.setup;
  const tier = pairTierOf(s.pair);
  const confidence = confidenceScore(s);
  const rsiState = rsiStateOf(s.rsi);
  const min = RELAX_MIN_CONFIDENCE[tier];
  const base = { confidence, tier, rsiState } as const;

  if (!input.blockCode) {
    return { ...base, action: "accept", allow: true, corrections: [], reason: "Setup conforme à tous les filtres." };
  }

  const code = input.blockCode;
  const reject = (reason: string): CopilotVerdict => ({ ...base, action: "reject", allow: false, corrections: [], reason });
  const relax = (correction: string, reason: string): CopilotVerdict => ({
    ...base,
    action: "relax",
    allow: true,
    corrections: [correction],
    reason,
  });

  // 1) RSI : filtre actif, mais jamais bloquant à lui seul sur un setup solide.
  if (code === "rsi_block") {
    const decided = s.rsiDecisionStatus;
    const why = s.rsiDecisionReasons?.length ? ` [${s.rsiDecisionReasons.join(", ")}]` : "";
    // La décision contextuelle prime : un hard_block est définitif, un
    // soft_block reste corrigeable si la confiance suit.
    if (decided === "allow") {
      return relax("rsi_context_pass", `RSI validé par le contexte de régime.${why}`);
    }
    if (decided === "hard_block") {
      return reject(`RSI bloquant (hard block contextuel).${why}`);
    }
    if (decided === undefined && rsiState === "overbought") {
      return reject("RSI en zone de surachat : entrée long trop tardive.");
    }
    if (confidence < min) {
      return reject(
        `RSI sous le seuil (soft block) et confiance ${confidence} < ${min} (${tier}) : setup insuffisamment solide.${why}`,
      );
    }
    return relax(
      "rsi_soft_pass",
      `RSI ${s.rsi.toFixed(1)} sous le seuil (soft block) mais seul filtre en défaut · confiance ${confidence} : entrée maintenue.${why}`,
    );
  }

  // 2) Volume : trois zones (ok ≥ softRatio · soft block avec taille réduite ·
  //    hard reject < hardRatio). Seuils configurables par paire × stratégie.
  if (isVolumeBlockCode(code)) {
    const zone = volumeZoneOf(s);
    if (zone.status === "hard_reject") {
      return reject(zone.reason);
    }
    if (confidence < min) {
      return {
        ...base,
        action: "revaluate",
        allow: false,
        corrections: [],
        reason: `${zone.reason} Confiance ${confidence} < ${min} : réévaluation demandée au prochain cycle.`,
      };
    }
    return relax(zone.code, `Marché calme : ${zone.reason} Setup solide (confiance ${confidence}).`);
  }

  // 3) Rentabilité : ne bloque que si l'écart est réellement significatif.
  if (code === "profitability" || code === "profitability_block") {
    const gapPct = s.minNetUsd > 0 ? ((s.minNetUsd - s.expectedNetUsd) / s.minNetUsd) * 100 : 0;
    const tolerance = tier === "strict" ? 8 : 18;
    if (s.expectedNetUsd <= 0) return reject("Net attendu nul ou négatif après frais : aucune exécution.");
    if (gapPct > tolerance) {
      return reject(`Net attendu ${s.expectedNetUsd.toFixed(3)} USD, ${gapPct.toFixed(0)} % sous le minimum : écart significatif.`);
    }
    return relax(
      "profitability_tolerance",
      `Net attendu ${s.expectedNetUsd.toFixed(3)} USD à ${gapPct.toFixed(0)} % du minimum : écart non significatif.`,
    );
  }

  // 4) Tout le reste (spread, profondeur, structure du marché, conformité
  //    Binance, données incohérentes) reste un rejet ferme : jamais de
  //    correction sur un risque d'exécution.
  return reject(`Filtre ${code} non corrigeable de façon fiable par le Co-pilot.`);
}

/* --------------------------------------------------------- état du moteur */

export type EngineRuntimeState = "active" | "stopped" | "balance_refresh" | "copilot_corrected";

export interface EngineStateVerdict {
  state: EngineRuntimeState;
  /** Le cycle peut-il continuer à ouvrir des positions ? */
  canTrade: boolean;
  label: string;
  reason: string;
  /** Une resynchronisation automatique doit-elle être tentée ? */
  autoResync: boolean;
}

/** Écart de solde en deçà duquel une resynchronisation automatique est fiable. */
export const AUTO_RESYNC_MAX_DRIFT_PCT = 3;

/**
 * Distingue un vrai arrêt critique, un simple rafraîchissement du solde et un
 * écart corrigeable par le Co-pilot. Un refresh de solde n'est JAMAIS un arrêt.
 */
export function classifyEngineState(input: {
  emergencyStopped: boolean;
  detectionEnabled: boolean;
  ordersEnabled: boolean;
  tradingBlocked: boolean;
  driftPct: number;
  /** Une resynchronisation vient-elle d'être appliquée avec succès ? */
  resyncApplied?: boolean;
  stateReason?: string | null;
  blockReason?: string | null;
}): EngineStateVerdict {
  if (input.emergencyStopped) {
    return {
      state: "stopped",
      canTrade: false,
      label: "Arrêt réel (urgence)",
      reason: input.stateReason ?? "Arrêt d'urgence actif : relance manuelle requise.",
      autoResync: false,
    };
  }
  if (!input.detectionEnabled || !input.ordersEnabled) {
    return {
      state: "stopped",
      canTrade: false,
      label: "Arrêt réel",
      reason: input.stateReason ?? "Moteur arrêté : relance manuelle requise.",
      autoResync: false,
    };
  }
  if (input.tradingBlocked) {
    const drift = Math.abs(input.driftPct);
    if (input.resyncApplied) {
      return {
        state: "copilot_corrected",
        canTrade: true,
        label: "Corrigé par le Co-pilot AI",
        reason: `Écart d'exposition de ${drift.toFixed(2)} % résorbé par resynchronisation automatique.`,
        autoResync: false,
      };
    }
    if (drift <= AUTO_RESYNC_MAX_DRIFT_PCT) {
      return {
        state: "balance_refresh",
        canTrade: false,
        label: "Rafraîchissement du solde",
        reason: `Écart d'exposition de ${drift.toFixed(2)} % : rafraîchissement du solde en cours, le moteur reste actif.`,
        autoResync: true,
      };
    }
    return {
      state: "stopped",
      canTrade: false,
      label: "Arrêt réel (incohérence portefeuille)",
      reason:
        input.blockReason ??
        `Écart d'exposition de ${drift.toFixed(2)} % non corrigeable automatiquement : exécution interdite.`,
      autoResync: false,
    };
  }
  return { state: "active", canTrade: true, label: "Actif", reason: "Moteur actif, aucune condition d'arrêt critique.", autoResync: false };
}

/* ------------------------------------------------------- format décision */

export interface DecisionRecord {
  pair: string;
  strategy: string;
  confidence: number;
  quoteVolume1mUsd: number;
  quoteVolume5mUsd: number;
  rsi: number;
  rsiState: RsiState;
  expectedNetUsd: number;
  accepted: boolean;
  reason: string;
  engineState: EngineRuntimeState;
  corrections: string[];
}

export function buildDecisionRecord(input: {
  setup: SetupSnapshot;
  verdict: CopilotVerdict;
  engineState: EngineRuntimeState;
}): DecisionRecord {
  const { setup, verdict } = input;
  return {
    pair: setup.pair,
    strategy: setup.strategy,
    confidence: verdict.confidence,
    quoteVolume1mUsd: Math.round(setup.quoteVolume1mUsd),
    quoteVolume5mUsd: Math.round(setup.quoteVolume5mUsd),
    rsi: Number(setup.rsi.toFixed(1)),
    rsiState: verdict.rsiState,
    expectedNetUsd: Number(setup.expectedNetUsd.toFixed(3)),
    accepted: verdict.allow,
    reason: verdict.reason,
    engineState: input.engineState,
    corrections: verdict.corrections,
  };
}

export const ENGINE_STATE_LABELS: Record<EngineRuntimeState, string> = {
  active: "Actif",
  stopped: "Stoppé réellement",
  balance_refresh: "Interrompu par refresh du solde",
  copilot_corrected: "Corrigé par Co-pilot AI",
};

/** Rendu texte d'une décision, au format attendu dans le cockpit et les logs. */
export function formatDecision(d: DecisionRecord): string {
  return [
    `Paire : ${d.pair}`,
    `Stratégie : ${d.strategy}`,
    `Score de confiance : ${d.confidence}/100`,
    `Volume 1m : ${d.quoteVolume1mUsd} · Volume 5m : ${d.quoteVolume5mUsd}`,
    `RSI : ${d.rsi} (${d.rsiState})`,
    `Net attendu : ${d.expectedNetUsd} USD`,
    `${d.accepted ? "Acceptation" : "Rejet"} : ${d.reason}`,
    `État du moteur : ${ENGINE_STATE_LABELS[d.engineState]}`,
  ].join("\n");
}

/* ============================================================= pipeline v2
 * detected → soft validation → copilot review → offer | reject
 *
 * Objectif : la détection ne devient JAMAIS un rejet direct, sauf condition
 * critique. Volume, RSI et rentabilité minimale deviennent des entrées de
 * décision « souples » ; le Co-pilot arbitre en dernier.
 */

export type DecisionStage = "detected" | "soft_validation" | "copilot_review" | "offer" | "rejected";

/** Action finale du Co-pilot pour un setup détecté. */
export type CopilotFinalAction = "offer" | "soft_pass_reject" | "hard_reject";

/** Codes de filtre traités comme souples (jamais bloquants seuls). */
const SOFT_CODES = new Set([
  "rsi_block",
  "volume_block",
  "profitability",
  "profitability_block",
  "binance_quote_volume_1m_below_min",
  "binance_quote_volume_5m_below_min",
  "binance_relative_volume_below_min",
]);

/** Codes toujours critiques : risque d'exécution ou données inexploitables. */
const CRITICAL_CODES = new Set([
  "engine_stopped",
  "trading_blocked",
  "exposure_mismatch",
  "market_data_missing",
  "price_guard",
  "invalid_execution_data",
]);

/** Multiplicateur au-delà duquel un spread devient « extrême » (rejet dur). */
export const EXTREME_SPREAD_FACTOR = 2.2;
/** Fraction du minimum de profondeur en deçà de laquelle la liquidité est critique. */
export const CRITICAL_DEPTH_RATIO = 0.4;
/**
 * Plancher de volume historique par niveau de paire.
 * Conservé pour référence / analyse : le `volume_block` est désormais piloté
 * par les zones configurables de `volume-decision.ts`.
 */
export const VOLUME_FALLBACK_FLOOR: Record<PairTier, number> = { favored: 0.45, standard: 0.55, strict: 0.8 };
/** Écart de rentabilité toléré (%) avant rejet dur, par niveau de paire. */
const NET_TOLERANCE_PCT: Record<PairTier, number> = { favored: 35, standard: 25, strict: 12 };
/** Confiance minimale pour émettre une offre, par niveau de paire. */
const OFFER_MIN_CONFIDENCE: Record<PairTier, number> = { favored: 52, standard: 58, strict: 72 };
/** Quota d'offres déclenchées simultanément par cycle. */
export const MAX_OFFERS_PER_CYCLE = 4;
export const MAX_FAVORED_OFFERS_PER_CYCLE = 3;

export interface SoftFinding {
  code: string;
  /** true = condition critique : rejet dur immédiat, pas d'arbitrage. */
  critical: boolean;
  detail: string;
}

export interface SoftValidation {
  stage: DecisionStage;
  /** Filtres en défaut mais jugés souples : transmis au Co-pilot. */
  soft: SoftFinding[];
  /** Filtres critiques : rejet dur sans arbitrage. */
  critical: SoftFinding[];
  /**
   * Zone grise de rentabilité : 0 < net attendu < minimum paire/stratégie.
   * Le setup reste un candidat valable, conservé pour analyse ex-post,
   * mais n'est jamais exécuté. Champ additif (optionnel).
   */
  candidateNotExecuted?: boolean;
  /**
   * Décision du bloc volume en trois zones (champ additif, optionnel).
   * Présent dès qu'un code volume est traité.
   */
  volumeZone?: VolumeZoneDecision;
}

function isMissingData(s: SetupSnapshot): boolean {
  return (
    !Number.isFinite(s.expectedNetUsd) ||
    !Number.isFinite(s.spreadPercent) ||
    s.quoteVolume1mUsd < 0 ||
    s.checksTotal <= 0
  );
}

/**
 * Étape 2 du pipeline : convertit chaque blocage en entrée souple ou critique.
 * Un blocage souple n'interrompt pas le pipeline : il part en revue Co-pilot.
 */
export function softValidate(input: {
  setup: SetupSnapshot;
  blockCodes: readonly string[];
  /** Profil paire × stratégie résolu (optionnel : sinon règles par tier). */
  profile?: SwiftProfile | null;
}): SoftValidation {
  const s = input.setup;
  const tier = pairTierOf(s.pair);
  const profile = input.profile ?? null;
  const netTolerance = profile ? profile.netTolerancePct : NET_TOLERANCE_PCT[tier];
  // Le profil restreint (mais n'élargit jamais) ce que le Co-pilot peut relâcher.
  const relaxable = profile ? new Set(profile.relaxableCodes) : null;
  const soft: SoftFinding[] = [];
  const critical: SoftFinding[] = [];
  // Zone grise de rentabilité (bloc profitability uniquement).
  let candidateNotExecuted = false;
  // Décision volume (trois zones) : renseignée si un code volume est présent.
  let volumeZone: VolumeZoneDecision | undefined;

  if (isMissingData(s)) {
    critical.push({ code: "invalid_execution_data", critical: true, detail: "Données d'exécution absentes ou incohérentes." });
  }
  if (s.expectedNetUsd <= 0) {
    critical.push({ code: "net_non_positive", critical: true, detail: "Net attendu nul ou négatif après frais." });
  }
  if (profile && !profile.tradable) {
    critical.push({
      code: "pair_strategy_not_tradable",
      critical: true,
      detail: `${s.pair} / ${s.strategy} hors noyau Swift Trading : observation seule.`,
    });
  }

  for (const code of input.blockCodes) {
    if (!code) continue;
    if (CRITICAL_CODES.has(code)) {
      critical.push({ code, critical: true, detail: `Condition critique : ${code}.` });
      continue;
    }
    const isProfitabilityCode = code === "profitability" || code === "profitability_block";
    // Le bloc rentabilité est arbitré par sa propre logique à 3 zones :
    // il n'est plus escaladé en critique par le garde-fou `relaxableCodes`.
    if (relaxable && SOFT_CODES.has(code) && !relaxable.has(code) && !isProfitabilityCode) {
      critical.push({
        code,
        critical: true,
        detail: `Filtre ${code} non relâchable pour ${s.pair} / ${s.strategy}.`,
      });
      continue;
    }

    if (code === "binance_spread_above_max") {
      const extreme = s.maxSpreadPercent > 0 && s.spreadPercent > s.maxSpreadPercent * EXTREME_SPREAD_FACTOR;
      const finding: SoftFinding = {
        code,
        critical: extreme,
        detail: `Spread ${s.spreadPercent.toFixed(3)} % (max ${s.maxSpreadPercent} %)${extreme ? " : spread extrême" : " : dépassement modéré"}.`,
      };
      (extreme ? critical : soft).push(finding);
      continue;
    }

    if (code === "binance_depth_below_min" || code === "binance_order_too_large_for_liquidity") {
      const depth = Math.min(s.bidDepthUsd ?? 0, s.askDepthUsd ?? 0);
      const min = s.minDepthUsd ?? 0;
      const ratio = min > 0 ? depth / min : 1;
      const severe = min > 0 && ratio < CRITICAL_DEPTH_RATIO;
      const finding: SoftFinding = {
        code,
        critical: severe,
        detail: `Profondeur ${Math.round(depth)} = ${Math.round(ratio * 100)} % du minimum${severe ? " : liquidité critique" : " : liquidité juste"}.`,
      };
      (severe ? critical : soft).push(finding);
      continue;
    }

    if (SOFT_CODES.has(code)) {
      if (code === "rsi_block") {
        const decided = s.rsiDecisionStatus;
        const why = s.rsiDecisionReasons?.length ? ` [${s.rsiDecisionReasons.join(", ")}]` : "";
        if (decided === "hard_block" || (decided === undefined && rsiStateOf(s.rsi) === "overbought")) {
          critical.push({
            code,
            critical: true,
            detail: `RSI hard block : entrée refusée.${why || " RSI en surachat : entrée long trop tardive."}`,
          });
          continue;
        }
        soft.push({
          code,
          critical: false,
          detail: `RSI ${decided === "allow" ? "validé par le régime" : "en soft block"} : écart tolérable.${why}`,
        });
        continue;
      }
      if (isVolumeBlockCode(code)) {
        // Trois zones explicites :
        //  - ratio >= softRatio            → aucun blocage volume
        //  - hardRatio <= ratio < softRatio → soft block, taille réduite
        //  - ratio < hardRatio             → rejet dur (inchangé)
        const zone = volumeZoneOf(s);
        volumeZone = zone;
        if (zone.status === "hard_reject") {
          critical.push({ code, critical: true, detail: zone.reason });
          continue;
        }
        if (zone.status === "ok") {
          // Le volume n'est plus un défaut : aucune entrée souple.
          continue;
        }
        soft.push({ code, critical: false, detail: zone.reason });
        continue;
      }
      if (isProfitabilityCode) {
        // Trois zones explicites :
        //  - net <= 0            → rejet dur (déjà couvert par `net_non_positive`)
        //  - 0 < net < minimum   → zone grise : candidat non exécuté (soft)
        //  - net >= minimum      → aucun défaut de rentabilité
        if (s.expectedNetUsd <= 0) {
          critical.push({
            code,
            critical: true,
            detail: `Net attendu ${s.expectedNetUsd.toFixed(3)} USD nul ou négatif : rejet dur.`,
          });
          continue;
        }
        if (s.minNetUsd > 0 && s.expectedNetUsd < s.minNetUsd) {
          const gap = ((s.minNetUsd - s.expectedNetUsd) / s.minNetUsd) * 100;
          candidateNotExecuted = true;
          soft.push({
            code,
            critical: false,
            detail: `Zone grise de rentabilité : net ${s.expectedNetUsd.toFixed(3)} USD < minimum ${s.minNetUsd.toFixed(
              3,
            )} USD (${gap.toFixed(0)} % sous le seuil, tolérance historique ${netTolerance} %) : candidat conservé pour analyse ex-post, non exécuté.`,
          });
          continue;
        }
        // Net au-dessus du minimum : la rentabilité n'est pas un défaut.
        continue;
      }
      soft.push({ code, critical: false, detail: `Filtre souple ${code}.` });
      continue;
    }

    // Filtre inconnu : souple par défaut sauf si la confiance est très basse,
    // l'arbitrage Co-pilot tranchera.
    soft.push({ code, critical: false, detail: `Filtre ${code} transmis à l'arbitrage Co-pilot.` });
  }

  return {
    stage: critical.length > 0 ? "rejected" : "copilot_review",
    soft,
    critical,
    candidateNotExecuted: candidateNotExecuted && critical.length === 0,
    ...(volumeZone ? { volumeZone } : {}),
  };
}

export interface CopilotDecision {
  stage: DecisionStage;
  action: CopilotFinalAction;
  /** Le setup peut-il déclencher une offre ? */
  offer: boolean;
  confidence: number;
  tier: PairTier;
  rsiState: RsiState;
  softPassed: string[];
  corrections: string[];
  reason: string;
  /**
   * Rentabilité en zone grise (0 < net < minimum paire/stratégie) : le setup
   * est un candidat valable non exécuté, tracé pour analyse ex-post.
   * Champ additif (optionnel) : les champs existants restent inchangés.
   */
  candidateNotExecuted?: boolean;
  /**
   * Bloc volume — champs additifs optionnels (jamais requis par les logs
   * existants). `sizeReductionFactor < 1` signifie que la taille de position
   * doit être réduite avant exécution.
   */
  volumeStatus?: VolumeZoneDecision["status"];
  volumeRatio?: number;
  sizeReductionFactor?: number;
  volumeZoneReason?: string;
}

/**
 * Étape 3 du pipeline : le Co-pilot arbitre en dernier ressort.
 *
 * @param quotaLeft offres encore autorisées sur le cycle (quota global).
 * @param favoredQuotaLeft offres encore autorisées sur les paires privilégiées.
 */
export function copilotArbitrate(input: {
  setup: SetupSnapshot;
  blockCodes: readonly string[];
  quotaLeft?: number;
  favoredQuotaLeft?: number;
  /** Profil paire × stratégie résolu (optionnel : sinon règles par tier). */
  profile?: SwiftProfile | null;
}): CopilotDecision {
  const s = input.setup;
  const tier = pairTierOf(s.pair);
  const confidence = confidenceScore(s);
  const rsiState = rsiStateOf(s.rsi);
  const profile = input.profile ?? null;
  const validation = softValidate({ setup: s, blockCodes: input.blockCodes, profile });
  const zone = validation.volumeZone;
  // Champs volume additifs propagés à toutes les issues de l'arbitrage.
  const volumeFields = zone
    ? {
        volumeStatus: zone.status,
        volumeRatio: zone.ratio,
        sizeReductionFactor: zone.sizeFactor,
        volumeZoneReason: zone.reason,
      }
    : {};
  const base = { confidence, tier, rsiState, corrections: [] as string[], ...volumeFields };

  if (validation.critical.length > 0) {
    return {
      ...base,
      stage: "rejected",
      action: "hard_reject",
      offer: false,
      softPassed: [],
      reason: `Rejet dur : ${validation.critical.map((f) => f.detail).join(" · ")}`,
    };
  }

  // Zone grise de rentabilité : jamais exécutée, jamais rejetée durement.
  if (validation.candidateNotExecuted) {
    const softCodesGray = validation.soft.map((f) => f.code);
    return {
      ...base,
      stage: "rejected",
      action: "soft_pass_reject",
      offer: false,
      softPassed: softCodesGray,
      corrections: [
        "candidate_not_executed",
        ...(softCodesGray.includes("rsi_block") ? ["rsi_soft_pass"] : []),
      ],
      candidateNotExecuted: true,
      reason: `Candidat non exécuté (zone grise de rentabilité) : ${validation.soft
        .map((f) => f.detail)
        .join(" · ")}`,
    };
  }

  const quotaLeft = Math.min(
    input.quotaLeft ?? MAX_OFFERS_PER_CYCLE,
    profile ? profile.maxOffersPerCycle : MAX_OFFERS_PER_CYCLE,
  );
  const favoredQuotaLeft = input.favoredQuotaLeft ?? MAX_FAVORED_OFFERS_PER_CYCLE;
  if (quotaLeft <= 0 || (tier === "favored" && favoredQuotaLeft <= 0)) {
    return {
      ...base,
      stage: "rejected",
      action: "soft_pass_reject",
      offer: false,
      softPassed: validation.soft.map((f) => f.code),
      reason: "Quota d'offres simultanées atteint sur ce cycle : setup conservé mais non déclenché.",
    };
  }

  const softCodes = validation.soft.map((f) => f.code);
  const majorSoft = validation.soft.filter((f) => f.code !== "rsi_block").length;
  // Le RSI ne bloque jamais seul : il est toujours soft-passé.
  const corrections = softCodes.includes("rsi_block") ? ["rsi_soft_pass"] : [];
  // confidence_block : seuil résolu par paire × stratégie (config → profil → tier → 72).
  const thresholdResult = resolveConfidenceThreshold(s.pair, s.strategy, {
    profileThreshold: profile ? profile.offerMinConfidence : null,
    tierThreshold: OFFER_MIN_CONFIDENCE[tier],
  });
  const minConfidence = thresholdResult.value;
  // Une paire privilégiée avec structure saine tolère un filtre majeur de plus.
  const allowedMajor = profile ? profile.allowedMajorSoft : tier === "favored" ? 2 : 1;

  if (softCodes.length === 0) {
    return {
      ...base,
      stage: "offer",
      action: "offer",
      offer: true,
      softPassed: [],
      reason: "Setup conforme à tous les filtres : offre émise.",
    };
  }

  if (majorSoft > allowedMajor) {
    return {
      ...base,
      stage: "rejected",
      action: "soft_pass_reject",
      offer: false,
      softPassed: softCodes,
      corrections,
      reason: `${majorSoft} filtres majeurs en défaut (max ${allowedMajor} pour ${profile ? profile.key : `une paire ${tier}`}) : ${validation.soft.map((f) => f.detail).join(" · ")}`,
    };
  }

  if (confidence < minConfidence) {
    return {
      ...base,
      stage: "rejected",
      action: "soft_pass_reject",
      offer: false,
      softPassed: softCodes,
      corrections,
      reason: `Confiance ${confidence} < ${minConfidence} requise (${thresholdResult.label} · ${profile ? profile.key : tier}) malgré soft-pass sur ${softCodes.join(", ")}.`,
    };
  }

  return {
    ...base,
    stage: "offer",
    action: "offer",
    offer: true,
    softPassed: softCodes,
    corrections: [
      ...corrections,
      ...softCodes.filter((c) => c !== "rsi_block").map((c) => `soft_pass_${c}`),
      ...(zone && zone.status === "soft_block_reduced_size" ? [zone.code] : []),
    ],
    reason: `Soft-pass Co-pilot sur ${softCodes.join(", ")} · confiance ${confidence} ≥ ${minConfidence} (${thresholdResult.label}) : offre émise. ${validation.soft
      .map((f) => f.detail)
      .join(" · ")}`,
  };
}

/** Trace complète exigée pour chaque setup détecté. */
export interface SetupDecisionTrace {
  pair: string;
  strategy: string;
  confidence: number;
  quoteVolume1mUsd: number;
  quoteVolume5mUsd: number;
  rsiState: RsiState;
  spreadPercent: number;
  bidDepthUsd: number;
  askDepthUsd: number;
  expectedNetUsd: number;
  stage: DecisionStage;
  finalAction: CopilotFinalAction;
  reason: string;
}

export function buildDecisionTrace(setup: SetupSnapshot, decision: CopilotDecision): SetupDecisionTrace {
  return {
    pair: setup.pair,
    strategy: setup.strategy,
    confidence: decision.confidence,
    quoteVolume1mUsd: Math.round(setup.quoteVolume1mUsd),
    quoteVolume5mUsd: Math.round(setup.quoteVolume5mUsd),
    rsiState: decision.rsiState,
    spreadPercent: Number(setup.spreadPercent.toFixed(4)),
    bidDepthUsd: Math.round(setup.bidDepthUsd ?? 0),
    askDepthUsd: Math.round(setup.askDepthUsd ?? 0),
    expectedNetUsd: Number(setup.expectedNetUsd.toFixed(3)),
    stage: decision.stage,
    finalAction: decision.action,
    reason: decision.reason,
  };
}

export const FINAL_ACTION_LABELS: Record<CopilotFinalAction, string> = {
  offer: "Offre émise",
  soft_pass_reject: "Rejet après soft-pass",
  hard_reject: "Rejet dur",
};

/** Rendu texte de la décision, format attendu dans le cockpit et les logs. */
export function formatSetupDecision(t: SetupDecisionTrace): string {
  return [
    `Paire : ${t.pair}`,
    `Stratégie : ${t.strategy}`,
    `Confiance : ${t.confidence}/100`,
    `Volume 1m : ${t.quoteVolume1mUsd} · Volume 5m : ${t.quoteVolume5mUsd}`,
    `RSI : ${t.rsiState}`,
    `Spread : ${t.spreadPercent} %`,
    `Profondeur bid/ask : ${t.bidDepthUsd} / ${t.askDepthUsd}`,
    `Net attendu : ${t.expectedNetUsd} USD`,
    `Étape : ${t.stage}`,
    `Décision Co-pilot : ${FINAL_ACTION_LABELS[t.finalAction]}`,
    `Raison : ${t.reason}`,
  ].join("\n");
}
/**
 * Gestion du risque par exchange, par paire et par stratégie.
 *
 * Module PUR (aucun accès réseau / base) : il résout des limites déclarées
 * dans `src/config/binance-pairs.json` (bloc additif `riskLimits`) et rend un
 * verdict exploitable par l'étape pretrade — `ok`, `reduced` (taille rabotée)
 * ou `rejected` (aucune exécution).
 *
 * Règle de préservation : strictement additif. Aucun champ de log existant
 * n'est renommé ni retypé, aucun bloc Copilot n'est modifié.
 */

import { z } from "zod";

import rawConfig from "@/config/binance-pairs.json";

/** Limites élémentaires, toutes optionnelles (absence = pas de limite). */
const limitSchema = z.object({
  /** Budget total mobilisable (notionnel cumulé) sur le périmètre. */
  maxBudgetUsd: z.number().min(0).optional(),
  /** Exposition ouverte simultanée maximale sur le périmètre. */
  maxExposureUsd: z.number().min(0).optional(),
  /** Nombre maximum de positions ouvertes sur le périmètre. */
  maxOpenPositions: z.number().int().min(0).optional(),
  /** Perte réalisée du jour tolérée, en devise de règlement. */
  maxDrawdownUsd: z.number().min(0).optional(),
  /** Perte réalisée du jour tolérée, en % du budget exchange. */
  maxDrawdownPct: z.number().min(0).max(100).optional(),
});

const pairRiskSchema = limitSchema.extend({
  strategies: z.record(z.string(), limitSchema).optional(),
});

const riskLimitsSchema = z.object({
  enabled: z.boolean().default(true),
  defaults: limitSchema.default({}),
  exchanges: z.record(z.string(), limitSchema).default({}),
  strategies: z.record(z.string(), limitSchema).default({}),
  pairs: z.record(z.string(), pairRiskSchema).default({}),
});

export type RiskLimitValues = z.infer<typeof limitSchema>;
export type RiskLimitsConfig = z.infer<typeof riskLimitsSchema>;

/** Périmètre d'où provient chaque limite retenue (traçabilité). */
export type RiskLimitScope = "pair_strategy" | "pair" | "strategy" | "exchange" | "defaults";

export interface ResolvedRiskLimits extends RiskLimitValues {
  providerCode: string;
  pair: string;
  strategy: string;
  /** Périmètre d'origine de chaque limite effective. */
  sources: Partial<Record<keyof RiskLimitValues, RiskLimitScope>>;
  /** Résumé lisible de la source dominante (cockpit / logs). */
  source: RiskLimitScope;
  enabled: boolean;
}

function parseRiskConfig(input: unknown): RiskLimitsConfig {
  const parsed = riskLimitsSchema.safeParse(input ?? {});
  if (parsed.success) return parsed.data;
  console.error(
    "[config JSON] bloc riskLimits invalide, limites désactivées",
    parsed.error.issues.map((i) => `${i.path.join(".") || "(racine)"} : ${i.message}`),
  );
  return riskLimitsSchema.parse({ enabled: false });
}

export const RISK_LIMITS: RiskLimitsConfig = parseRiskConfig(
  (rawConfig as Record<string, unknown>)["riskLimits"],
);

const LIMIT_KEYS: (keyof RiskLimitValues)[] = [
  "maxBudgetUsd",
  "maxExposureUsd",
  "maxOpenPositions",
  "maxDrawdownUsd",
  "maxDrawdownPct",
];

/**
 * Cascade de résolution — la plus précise gagne :
 * `pairs[pair].strategies[strategy]` → `pairs[pair]` → `strategies[strategy]`
 * → `exchanges[providerCode]` → `defaults`.
 */
export function resolveRiskLimits(input: {
  providerCode: string;
  pair: string;
  strategy: string;
  config?: RiskLimitsConfig;
}): ResolvedRiskLimits {
  const config = input.config ?? RISK_LIMITS;
  const pairEntry = config.pairs[input.pair];
  const layers: { scope: RiskLimitScope; values: RiskLimitValues | undefined }[] = [
    { scope: "pair_strategy", values: pairEntry?.strategies?.[input.strategy] },
    { scope: "pair", values: pairEntry },
    { scope: "strategy", values: config.strategies[input.strategy] },
    { scope: "exchange", values: config.exchanges[input.providerCode] },
    { scope: "defaults", values: config.defaults },
  ];

  const resolved: RiskLimitValues = {};
  const sources: Partial<Record<keyof RiskLimitValues, RiskLimitScope>> = {};
  for (const key of LIMIT_KEYS) {
    for (const layer of layers) {
      const value = layer.values?.[key];
      if (typeof value === "number") {
        resolved[key] = value;
        sources[key] = layer.scope;
        break;
      }
    }
  }
  const dominant =
    layers.find((layer) => Object.values(sources).includes(layer.scope))?.scope ?? "defaults";

  return {
    ...resolved,
    providerCode: input.providerCode,
    pair: input.pair,
    strategy: input.strategy,
    sources,
    source: dominant,
    enabled: config.enabled,
  };
}

export type RiskStatus = "ok" | "reduced" | "rejected";

/** Exposition mesurée au moment du contrôle (snapshot de cycle). */
export interface RiskExposureSnapshot {
  /** Exposition ouverte totale sur l'exchange actif. */
  exchangeExposureUsd: number;
  /** Exposition ouverte sur la paire. */
  pairExposureUsd: number;
  /** Exposition ouverte sur la stratégie. */
  strategyExposureUsd: number;
  /** Positions ouvertes totales / paire / stratégie. */
  exchangeOpenPositions: number;
  pairOpenPositions: number;
  strategyOpenPositions: number;
  /** PnL réalisé du jour (négatif = drawdown). */
  dailyRealizedPnlUsd: number;
}

export interface RiskVerdict {
  status: RiskStatus;
  /** Notionnel autorisé (0 si rejeté). */
  allowedNotionalUsd: number;
  /** Code machine du blocage / de la réduction (null si `ok`). */
  riskCode: string | null;
  /** Raisons lisibles, français, ordonnées. */
  reasons: string[];
  limits: ResolvedRiskLimits;
  exposure: RiskExposureSnapshot;
}

export const EMPTY_EXPOSURE: RiskExposureSnapshot = {
  exchangeExposureUsd: 0,
  pairExposureUsd: 0,
  strategyExposureUsd: 0,
  exchangeOpenPositions: 0,
  pairOpenPositions: 0,
  strategyOpenPositions: 0,
  dailyRealizedPnlUsd: 0,
};

const round = (v: number) => Number(v.toFixed(2));

/**
 * Évalue les limites de risque pour un candidat.
 *
 * Politique : on RÉDUIT d'abord la taille à la marge restante ; on ne rejette
 * que si le drawdown du jour est atteint, si le compteur de positions est
 * saturé, ou si la marge restante tombe sous le notionnel minimum de la paire.
 */
export function evaluateRiskLimits(input: {
  limits: ResolvedRiskLimits;
  requestedNotionalUsd: number;
  minNotionalUsd: number;
  exposure: RiskExposureSnapshot;
}): RiskVerdict {
  const { limits, exposure } = input;
  const requested = Math.max(0, input.requestedNotionalUsd);
  const minNotional = Math.max(0, input.minNotionalUsd);
  const base: Omit<RiskVerdict, "status" | "allowedNotionalUsd" | "riskCode" | "reasons"> = {
    limits,
    exposure,
  };
  const ok = (): RiskVerdict => ({
    ...base,
    status: "ok",
    allowedNotionalUsd: round(requested),
    riskCode: null,
    reasons: [],
  });
  if (!limits.enabled) return ok();

  const reject = (riskCode: string, reason: string): RiskVerdict => ({
    ...base,
    status: "rejected",
    allowedNotionalUsd: 0,
    riskCode,
    reasons: [reason],
  });

  // 1) Drawdown du jour (exchange) — rejet sec, aucune réduction possible.
  const loss = exposure.dailyRealizedPnlUsd < 0 ? Math.abs(exposure.dailyRealizedPnlUsd) : 0;
  const drawdownCaps: number[] = [];
  if (typeof limits.maxDrawdownUsd === "number") drawdownCaps.push(limits.maxDrawdownUsd);
  if (typeof limits.maxDrawdownPct === "number" && typeof limits.maxBudgetUsd === "number")
    drawdownCaps.push((limits.maxBudgetUsd * limits.maxDrawdownPct) / 100);
  const drawdownCap = drawdownCaps.length > 0 ? Math.min(...drawdownCaps) : null;
  if (drawdownCap !== null && loss >= drawdownCap) {
    return reject(
      "risk_exchange_drawdown_hit",
      `Drawdown journalier atteint sur ${limits.providerCode} : perte réalisée ${round(loss)} ≥ limite ${round(drawdownCap)}.`,
    );
  }

  // 2) Compteurs de positions ouvertes.
  const positionChecks: { count: number; limit: number | undefined; label: string }[] = [
    { count: exposure.pairOpenPositions, limit: limits.sources.maxOpenPositions === "pair" || limits.sources.maxOpenPositions === "pair_strategy" ? limits.maxOpenPositions : undefined, label: `paire ${limits.pair}` },
    { count: exposure.strategyOpenPositions, limit: limits.sources.maxOpenPositions === "strategy" ? limits.maxOpenPositions : undefined, label: `stratégie ${limits.strategy}` },
    { count: exposure.exchangeOpenPositions, limit: limits.sources.maxOpenPositions === "exchange" || limits.sources.maxOpenPositions === "defaults" ? limits.maxOpenPositions : undefined, label: `exchange ${limits.providerCode}` },
  ];
  for (const check of positionChecks) {
    if (typeof check.limit === "number" && check.count >= check.limit) {
      return reject(
        "risk_max_positions_reached",
        `Positions ouvertes maximales atteintes (${check.label}) : ${check.count}/${check.limit}.`,
      );
    }
  }

  // 3) Marges d'exposition restantes, périmètre par périmètre.
  const margins: { remaining: number; code: string; reason: (allowed: number) => string; blockReason: string }[] = [];
  const budget = limits.maxBudgetUsd;
  if (typeof budget === "number") {
    const remaining = budget - exposure.exchangeExposureUsd;
    margins.push({
      remaining,
      code: "risk_exchange_budget_exceeded",
      reason: (allowed) =>
        `Budget exchange ${limits.providerCode} : taille ramenée à ${allowed} (exposition ${round(exposure.exchangeExposureUsd)} / budget ${round(budget)}).`,
      blockReason: `Budget exchange ${limits.providerCode} insuffisant : exposition ${round(exposure.exchangeExposureUsd)} / budget ${round(budget)}, marge restante ${round(Math.max(0, remaining))} < notionnel minimum ${round(minNotional)}.`,
    });
  }
  const exposureCap = limits.maxExposureUsd;
  if (typeof exposureCap === "number") {
    const scope = limits.sources.maxExposureUsd ?? "defaults";
    const current =
      scope === "strategy"
        ? exposure.strategyExposureUsd
        : scope === "exchange" || scope === "defaults"
          ? exposure.exchangeExposureUsd
          : exposure.pairExposureUsd;
    const label =
      scope === "strategy"
        ? `stratégie ${limits.strategy}`
        : scope === "exchange" || scope === "defaults"
          ? `exchange ${limits.providerCode}`
          : `paire ${limits.pair}`;
    const code = scope === "strategy" ? "risk_strategy_exposure_exceeded" : scope === "exchange" || scope === "defaults" ? "risk_exchange_exposure_exceeded" : "risk_pair_exposure_exceeded";
    const remaining = exposureCap - current;
    margins.push({
      remaining,
      code,
      reason: (allowed) =>
        `Exposition ${label} : taille ramenée à ${allowed} (exposition ${round(current)} / plafond ${round(exposureCap)}).`,
      blockReason: `Surexposition ${label} : exposition ${round(current)} / plafond ${round(exposureCap)}, marge restante ${round(Math.max(0, remaining))} < notionnel minimum ${round(minNotional)}.`,
    });
  }

  if (margins.length === 0) return ok();

  const tightest = margins.reduce((acc, m) => (m.remaining < acc.remaining ? m : acc));
  const allowed = round(Math.max(0, Math.min(requested, tightest.remaining)));

  if (allowed >= requested) return ok();
  if (allowed < minNotional || allowed <= 0) {
    return reject(tightest.code, tightest.blockReason);
  }
  return {
    ...base,
    status: "reduced",
    allowedNotionalUsd: allowed,
    riskCode: "risk_reduced_to_remaining_budget",
    reasons: [tightest.reason(allowed)],
  };
}
import { describe, expect, it } from "vitest";

import {
  EMPTY_EXPOSURE,
  RISK_LIMITS,
  evaluateRiskLimits,
  resolveRiskLimits,
  type RiskExposureSnapshot,
} from "./risk-limits";

const exposure = (patch: Partial<RiskExposureSnapshot> = {}): RiskExposureSnapshot => ({
  ...EMPTY_EXPOSURE,
  ...patch,
});

describe("resolveRiskLimits", () => {
  it("charge le bloc riskLimits du JSON", () => {
    expect(RISK_LIMITS.enabled).toBe(true);
  });

  it("applique la cascade paire × stratégie", () => {
    const limits = resolveRiskLimits({ providerCode: "binance", pair: "ETH-USDC", strategy: "pullback" });
    expect(limits.maxExposureUsd).toBe(120);
    expect(limits.sources.maxExposureUsd).toBe("pair_strategy");
    expect(limits.maxBudgetUsd).toBe(500);
    expect(limits.sources.maxBudgetUsd).toBe("exchange");
  });

  it("retombe sur les limites d'exchange puis les défauts", () => {
    const limits = resolveRiskLimits({ providerCode: "bitpanda_fusion", pair: "XYZ-USDC", strategy: "swift" });
    expect(limits.maxBudgetUsd).toBe(300);
    expect(limits.maxExposureUsd).toBe(400);
    expect(limits.sources.maxExposureUsd).toBe("defaults");
  });
});

describe("evaluateRiskLimits", () => {
  const limits = resolveRiskLimits({ providerCode: "binance", pair: "BTC-USDC", strategy: "pullback" });

  it("laisse passer un candidat dans les clous", () => {
    const verdict = evaluateRiskLimits({
      limits,
      requestedNotionalUsd: 50,
      minNotionalUsd: 5,
      exposure: exposure({ exchangeExposureUsd: 100, pairExposureUsd: 20 }),
    });
    expect(verdict.status).toBe("ok");
    expect(verdict.allowedNotionalUsd).toBe(50);
  });

  it("réduit la taille à la marge restante", () => {
    const verdict = evaluateRiskLimits({
      limits,
      requestedNotionalUsd: 50,
      minNotionalUsd: 5,
      exposure: exposure({ exchangeExposureUsd: 200, pairExposureUsd: 180 }),
    });
    expect(verdict.status).toBe("reduced");
    expect(verdict.allowedNotionalUsd).toBe(20);
    expect(verdict.riskCode).toBe("risk_reduced_to_remaining_budget");
  });

  it("rejette quand la marge restante passe sous le notionnel minimum", () => {
    const verdict = evaluateRiskLimits({
      limits,
      requestedNotionalUsd: 50,
      minNotionalUsd: 10,
      exposure: exposure({ exchangeExposureUsd: 200, pairExposureUsd: 197 }),
    });
    expect(verdict.status).toBe("rejected");
    expect(verdict.allowedNotionalUsd).toBe(0);
    expect(verdict.riskCode).toBe("risk_pair_exposure_exceeded");
  });

  it("rejette sur drawdown journalier de l'exchange", () => {
    const verdict = evaluateRiskLimits({
      limits,
      requestedNotionalUsd: 20,
      minNotionalUsd: 5,
      exposure: exposure({ dailyRealizedPnlUsd: -30 }),
    });
    expect(verdict.status).toBe("rejected");
    expect(verdict.riskCode).toBe("risk_exchange_drawdown_hit");
  });

  it("rejette quand le nombre de positions ouvertes de la paire est saturé", () => {
    const verdict = evaluateRiskLimits({
      limits,
      requestedNotionalUsd: 20,
      minNotionalUsd: 5,
      exposure: exposure({ pairOpenPositions: 2 }),
    });
    expect(verdict.status).toBe("rejected");
    expect(verdict.riskCode).toBe("risk_max_positions_reached");
  });

  it("ne fait rien si le bloc est désactivé", () => {
    const verdict = evaluateRiskLimits({
      limits: { ...limits, enabled: false },
      requestedNotionalUsd: 999,
      minNotionalUsd: 5,
      exposure: exposure({ dailyRealizedPnlUsd: -999 }),
    });
    expect(verdict.status).toBe("ok");
  });
});
import { describe, expect, it } from "vitest";

import { estimateTradeCosts } from "./trade-costs";
import { COST_DEFAULTS, resolveSwiftProfile } from "./swift-profile";

const profile = { baseSlippagePct: 0.02, depthImpactFactor: 0.4, maxSlippagePct: 0.3 };

describe("modèle de coûts", () => {
  it("respecte net = brut - frais - slippage - spread", () => {
    const c = estimateTradeCosts({
      notionalUsd: 100,
      exitNotionalUsd: 101,
      spreadPercent: 0.05,
      depthUsd: 50_000,
      profile,
    });
    expect(c.expectedGrossPnlUsd).toBeCloseTo(1, 4);
    expect(c.expectedNetPnlUsd).toBeCloseTo(
      c.expectedGrossPnlUsd - c.expectedFeesUsd - c.expectedSlippageUsd - c.expectedSpreadUsd,
      3,
    );
  });

  it("applique le plancher de slippage minimal configurable", () => {
    const c = estimateTradeCosts({
      notionalUsd: 100,
      spreadPercent: 0,
      depthUsd: 10_000_000,
      profile: { baseSlippagePct: 0, depthImpactFactor: 0, maxSlippagePct: 0.3, minSlippagePct: 0.05 },
    });
    expect(c.slippagePct).toBeCloseTo(0.05, 4);
    expect(c.expectedSlippageUsd).toBeCloseTo(0.05, 4);
  });

  it("distingue frais maker et taker selon le mode d'exécution", () => {
    const base = { notionalUsd: 1000, spreadPercent: 0, depthUsd: 1_000_000 };
    const taker = estimateTradeCosts({
      ...base,
      profile: { ...profile, makerFeeRate: 0.0002, takerFeeRate: 0.001 },
    });
    const maker = estimateTradeCosts({
      ...base,
      profile: {
        ...profile,
        makerFeeRate: 0.0002,
        takerFeeRate: 0.001,
        entryExecution: "maker",
        exitExecution: "maker",
      },
    });
    expect(taker.expectedFeesUsd).toBeCloseTo(2, 4);
    expect(maker.expectedFeesUsd).toBeCloseTo(0.4, 4);
    expect(maker.applied.entryExecution).toBe("maker");
  });

  it("laisse le taux réel du compte primer sur maker/taker", () => {
    const c = estimateTradeCosts({
      notionalUsd: 1000,
      spreadPercent: 0,
      depthUsd: 1_000_000,
      feeRate: 0.0025,
      profile: { ...profile, makerFeeRate: 0.0002, takerFeeRate: 0.001 },
    });
    expect(c.applied.feeRateSource).toBe("account");
    expect(c.expectedFeesUsd).toBeCloseTo(5, 4);
  });

  it("peut rendre le net négatif malgré un brut positif", () => {
    const c = estimateTradeCosts({
      notionalUsd: 100,
      exitNotionalUsd: 100.05,
      spreadPercent: 0.05,
      depthUsd: 200,
      profile,
    });
    expect(c.expectedGrossPnlUsd).toBeGreaterThan(0);
    expect(c.expectedNetPnlUsd).toBeLessThan(0);
  });

  it("expose les paramètres de coûts dans le profil résolu", () => {
    const p = resolveSwiftProfile("BTC-USDC", "pullback");
    expect(p.makerFeeRate).toBe(COST_DEFAULTS.makerFeeRate);
    expect(p.takerFeeRate).toBe(COST_DEFAULTS.takerFeeRate);
    expect(p.minSlippagePct).toBe(COST_DEFAULTS.minSlippagePct);
  });
});

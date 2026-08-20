import { describe, expect, it } from "vitest";

import { evaluateLiquidity } from "./liquidity";
import { percentileOf, resolveDynamicLiquidity, staticThresholds } from "./liquidity-thresholds";
import type { LiquidityConfig, LiquidityDynamicsConfig } from "./pair-config";

const btcConfig: LiquidityConfig = {
  maxSpreadPct: 0.15,
  minQuoteVolume1mUsd: 250_000,
  minQuoteVolume5mUsd: 1_000_000,
  minRelativeVolume1mVs5m: 0.052,
  minBidAskDepthUsd: 50_000,
  maxOrderSizeVs1mQuoteVolumePct: 3.52,
  maxOrderSizeVsTopBookDepthPct: 20,
};

const solConfig: LiquidityConfig = {
  maxSpreadPct: 0.25,
  minQuoteVolume1mUsd: 100_000,
  minQuoteVolume5mUsd: 400_000,
  minRelativeVolume1mVs5m: 0.0405,
  minBidAskDepthUsd: 20_000,
  maxOrderSizeVs1mQuoteVolumePct: 4.4,
  maxOrderSizeVsTopBookDepthPct: 28,
};

const dyn = (over: Partial<LiquidityDynamicsConfig> = {}): LiquidityDynamicsConfig => ({
  enabled: true,
  mode: "hybrid",
  volumePercentile: 0.35,
  depthPercentile: 0.35,
  percentileLookback: 60,
  volatilitySensitivity: 0.6,
  referenceAtrPct: 0.35,
  minFactor: 0.5,
  maxFactor: 1.5,
  depthMinFactor: 0.6,
  depthMaxFactor: 1.4,
  ...over,
});

describe("percentileOf", () => {
  it("renvoie 0 sur série vide et interpole sinon", () => {
    expect(percentileOf([], 0.5)).toBe(0);
    expect(percentileOf([10, 20, 30, 40, 50], 0.5)).toBe(30);
    expect(percentileOf([10, 20], 0.5)).toBe(15);
  });
});

describe("resolveDynamicLiquidity", () => {
  it("mode static : seuils strictement identiques à la configuration", () => {
    const t = staticThresholds("BTC-USDC", btcConfig);
    expect(t.quoteVolume1m.effective).toBe(btcConfig.minQuoteVolume1mUsd);
    expect(t.depth.effective).toBe(btcConfig.minBidAskDepthUsd);
    expect(t.adjusted).toBe(false);
  });

  it("désactivé : bascule en statique même en mode hybrid", () => {
    const t = resolveDynamicLiquidity({
      pair: "SOL-USDC",
      config: solConfig,
      dynamics: dyn({ enabled: false }),
      context: { atr5mPercent: 0.1 },
    });
    expect(t.mode).toBe("static");
    expect(t.quoteVolume1m.effective).toBe(solConfig.minQuoteVolume1mUsd);
  });

  it("marché calme : abaisse les seuils ; marché agité : les relève", () => {
    const calm = resolveDynamicLiquidity({
      pair: "SOL-USDC",
      config: solConfig,
      dynamics: dyn({ mode: "volatility", referenceAtrPct: 0.45 }),
      context: { atr5mPercent: 0.2 },
    });
    expect(calm.quoteVolume1m.effective).toBeLessThan(solConfig.minQuoteVolume1mUsd);

    const wild = resolveDynamicLiquidity({
      pair: "SOL-USDC",
      config: solConfig,
      dynamics: dyn({ mode: "volatility", referenceAtrPct: 0.45 }),
      context: { atr5mPercent: 0.9 },
    });
    expect(wild.quoteVolume1m.effective).toBeGreaterThan(solConfig.minQuoteVolume1mUsd);
  });

  it("respecte les bornes minFactor / maxFactor", () => {
    const t = resolveDynamicLiquidity({
      pair: "SOL-USDC",
      config: solConfig,
      dynamics: dyn({ mode: "volatility", volatilitySensitivity: 2, minFactor: 0.6, maxFactor: 1.2 }),
      context: { atr5mPercent: 0.01 },
    });
    expect(t.quoteVolume1m.appliedFactor).toBe(0.6);
    expect(t.depth.appliedFactor).toBeGreaterThanOrEqual(0.6);
  });

  it("percentile : ramène un seuil trop haut vers l'activité réelle", () => {
    const samples = Array.from({ length: 40 }, () => 60_000);
    const t = resolveDynamicLiquidity({
      pair: "SOL-USDC",
      config: solConfig,
      dynamics: dyn({ mode: "percentile" }),
      context: { recentQuoteVolumes1mUsd: samples },
    });
    expect(t.volumePercentileFactor).toBeCloseTo(0.6, 3);
    expect(t.quoteVolume1m.effective).toBeCloseTo(60_000, 0);
  });
});

describe("evaluateLiquidity — pair-aware", () => {
  const snapshot = (over: Partial<Parameters<typeof evaluateLiquidity>[0]["snapshot"]> = {}) => ({
    spreadPercent: 0.05,
    quoteVolume1mUsd: 70_000,
    quoteVolume5mUsd: 320_000,
    bidDepthUsd: 14_000,
    askDepthUsd: 15_000,
    ...over,
  });

  it("SOL passe en marché calme là où BTC reste bloqué", () => {
    const context = { atr5mPercent: 0.18 };
    const sol = evaluateLiquidity({
      pair: "SOL-USDC",
      config: solConfig,
      orderNotionalUsd: 400,
      snapshot: snapshot(),
      thresholds: resolveDynamicLiquidity({
        pair: "SOL-USDC",
        config: solConfig,
        dynamics: dyn({ referenceAtrPct: 0.45, minFactor: 0.4, depthMinFactor: 0.55 }),
        context,
      }),
    });
    expect(sol.ok).toBe(true);
    expect(sol.volumeContext.effectiveMinQuoteVolume1mUsd).toBeLessThan(solConfig.minQuoteVolume1mUsd);
    expect(sol.depthContext.ok).toBe(true);

    const btc = evaluateLiquidity({
      pair: "BTC-USDC",
      config: btcConfig,
      orderNotionalUsd: 400,
      snapshot: snapshot(),
      thresholds: resolveDynamicLiquidity({
        pair: "BTC-USDC",
        config: btcConfig,
        dynamics: dyn({ referenceAtrPct: 0.22, minFactor: 0.8, depthMinFactor: 0.85 }),
        context,
      }),
    });
    expect(btc.ok).toBe(false);
    expect(btc.code).toBe("binance_quote_volume_1m_below_min");
    expect(btc.volumeContext.reason).toContain("volume insuffisant");
  });

  it("expose un depthContext explicite quand la profondeur bloque", () => {
    const verdict = evaluateLiquidity({
      pair: "SOL-USDC",
      config: solConfig,
      orderNotionalUsd: 100,
      snapshot: snapshot({ quoteVolume1mUsd: 500_000, quoteVolume5mUsd: 2_000_000, bidDepthUsd: 500, askDepthUsd: 500 }),
      thresholds: resolveDynamicLiquidity({ pair: "SOL-USDC", config: solConfig, dynamics: dyn(), context: {} }),
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.code).toBe("binance_depth_below_min");
    expect(verdict.depthContext.ok).toBe(false);
    expect(verdict.depthContext.effectiveMinDepthUsd).toBeGreaterThan(0);
    expect(verdict.depthContext.reason).toContain("profondeur insuffisante");
  });

  it("sans seuils dynamiques fournis, se comporte comme avant", () => {
    const verdict = evaluateLiquidity({
      pair: "SOL-USDC",
      config: solConfig,
      orderNotionalUsd: 100,
      snapshot: snapshot({ quoteVolume1mUsd: 99_000 }),
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.code).toBe("binance_quote_volume_1m_below_min");
    expect(verdict.volumeContext.effectiveMinQuoteVolume1mUsd).toBe(solConfig.minQuoteVolume1mUsd);
  });
});
import { describe, expect, it } from "vitest";
import { EXCHANGE_COST_DEFAULTS, mergeCostProfile, resolveExchangeCostModel } from "./exchange-costs";
import { PROFILE_COST_BASELINE } from "./swift-profile";
import { estimateTradeCosts } from "./trade-costs";

const baseProfile = { ...PROFILE_COST_BASELINE };

describe("modèle de coûts par exchange", () => {
  it("retombe sur le barème de l'exchange sans frais de compte", () => {
    const model = resolveExchangeCostModel({ providerCode: "binance" });
    expect(model.source).toBe("exchange_default");
    expect(model.takerRate).toBe(EXCHANGE_COST_DEFAULTS.binance.takerRate);
    expect(model.slippage.basePct).toBe(EXCHANGE_COST_DEFAULTS.binance.slippage.basePct);
  });

  it("privilégie les frais réels du compte", () => {
    const model = resolveExchangeCostModel({
      providerCode: "binance",
      fees: { makerRate: 0.0008, takerRate: 0.0012, accountFeeRate: 0.0012, source: "account", tier: "VIP1" },
    });
    expect(model.source).toBe("account");
    expect(model.makerRate).toBe(0.0008);
    expect(model.takerRate).toBe(0.0012);
    expect(model.tier).toBe("VIP1");
  });

  it("ne remplace jamais un réglage de profil explicite", () => {
    const model = resolveExchangeCostModel({ providerCode: "binance" });
    const merged = mergeCostProfile(model, { ...baseProfile, baseSlippagePct: 0.09 }, baseProfile);
    expect(merged.baseSlippagePct).toBe(0.09);
    expect(merged.maxSlippagePct).toBe(EXCHANGE_COST_DEFAULTS.binance.slippage.maxPct);
  });

  it("applique maker et taker distinctement selon la jambe", () => {
    const model = resolveExchangeCostModel({
      providerCode: "binance",
      fees: { makerRate: 0.0002, takerRate: 0.001, accountFeeRate: 0.001, source: "account" },
    });
    const costs = estimateTradeCosts({
      notionalUsd: 1000,
      exitNotionalUsd: 1010,
      spreadPercent: 0.02,
      depthUsd: 50_000,
      profile: { ...baseProfile, entryExecution: "maker", exitExecution: "taker" },
      costModel: model,
      profileDefaults: baseProfile,
    });
    expect(costs.applied.entryFeeRate).toBe(0.0002);
    expect(costs.applied.exitFeeRate).toBe(0.001);
    expect(costs.applied.feeRateSource).toBe("exchange_account");
    expect(costs.applied.costProviderCode).toBe("binance");
    expect(costs.expectedNetPnlUsd).toBeCloseTo(
      costs.expectedGrossPnlUsd - costs.expectedFeesUsd - costs.expectedSlippageUsd - costs.expectedSpreadUsd,
      3,
    );
  });

  it("le net attendu dépend du provider actif", () => {
    const input = {
      notionalUsd: 1000,
      exitNotionalUsd: 1008,
      spreadPercent: 0.02,
      depthUsd: 20_000,
      profile: baseProfile,
      profileDefaults: baseProfile,
    } as const;
    const bitpanda = estimateTradeCosts({ ...input, costModel: resolveExchangeCostModel({ providerCode: "bitpanda_fusion" }) });
    const binance = estimateTradeCosts({ ...input, costModel: resolveExchangeCostModel({ providerCode: "binance" }) });
    expect(binance.expectedSlippageUsd).toBeLessThan(bitpanda.expectedSlippageUsd);
    expect(binance.expectedNetPnlUsd).toBeGreaterThan(bitpanda.expectedNetPnlUsd);
  });

  it("sans modèle exchange, le comportement historique est inchangé", () => {
    const legacy = estimateTradeCosts({ notionalUsd: 500, exitNotionalUsd: 505, spreadPercent: 0.03, depthUsd: 10_000, profile: baseProfile });
    expect(legacy.applied.feeRateSource).toBe("profile");
    expect(legacy.applied.costProviderCode).toBeNull();
  });
});

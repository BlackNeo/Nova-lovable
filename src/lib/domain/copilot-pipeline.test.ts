import { describe, expect, it } from "vitest";

import { copilotArbitrate, softValidate, type SetupSnapshot } from "./copilot";

const base = (patch: Partial<SetupSnapshot> = {}): SetupSnapshot => ({
  pair: "SOLUSDC",
  strategy: "pullback",
  rsi: 55,
  quoteVolume1mUsd: 70_000,
  quoteVolume5mUsd: 400_000,
  minQuoteVolume1mUsd: 100_000,
  minQuoteVolume5mUsd: 400_000,
  expectedNetUsd: 0.28,
  minNetUsd: 0.3,
  spreadPercent: 0.02,
  maxSpreadPercent: 0.06,
  bidDepthUsd: 9_000,
  askDepthUsd: 9_500,
  minDepthUsd: 10_000,
  entryMode: "pullback",
  checksPassed: 7,
  checksTotal: 8,
  ...patch,
});

describe("softValidate", () => {
  it("traite volume, RSI et rentabilité comme des entrées souples", () => {
    const v = softValidate({ setup: base(), blockCodes: ["rsi_block", "profitability_block"] });
    expect(v.critical).toHaveLength(0);
    expect(v.soft.map((f) => f.code)).toEqual(["rsi_block", "profitability_block"]);
  });

  it("rejette durement un spread extrême", () => {
    const v = softValidate({ setup: base({ spreadPercent: 0.4 }), blockCodes: ["binance_spread_above_max"] });
    expect(v.critical.map((f) => f.code)).toContain("binance_spread_above_max");
  });

  it("laisse passer un dépassement de spread modéré", () => {
    const v = softValidate({ setup: base({ spreadPercent: 0.08 }), blockCodes: ["binance_spread_above_max"] });
    expect(v.critical).toHaveLength(0);
  });

  it("rejette durement une liquidité critique", () => {
    const v = softValidate({
      setup: base({ bidDepthUsd: 2_000, askDepthUsd: 2_000 }),
      blockCodes: ["binance_depth_below_min"],
    });
    expect(v.critical.map((f) => f.code)).toContain("binance_depth_below_min");
  });
});

describe("volume_block — trois zones", () => {
  const volumeSetup = (ratio: number) =>
    base({ quoteVolume1mUsd: 100_000 * ratio, quoteVolume5mUsd: 400_000, expectedNetUsd: 0.35 });

  it("volume à 21 % : rejet dur, aucune exécution", () => {
    const d = copilotArbitrate({
      setup: volumeSetup(0.21),
      blockCodes: ["binance_quote_volume_1m_below_min"],
    });
    expect(d.action).toBe("hard_reject");
    expect(d.offer).toBe(false);
    expect(d.volumeStatus).toBe("hard_reject");
    expect(d.sizeReductionFactor).toBe(0);
  });

  it("volume à 65 % : soft block avec taille réduite au lieu d'un rejet", () => {
    const d = copilotArbitrate({
      setup: volumeSetup(0.65),
      blockCodes: ["binance_quote_volume_1m_below_min"],
    });
    expect(d.volumeStatus).toBe("soft_block_reduced_size");
    expect(d.sizeReductionFactor).toBeCloseTo(0.75, 3);
    expect(d.offer).toBe(true);
    expect(d.corrections.join(" ")).toContain("volume_soft_block_reduced_size_65pct");
  });

  it("volume à 90 % : aucun blocage volume, taille pleine", () => {
    const d = copilotArbitrate({
      setup: volumeSetup(0.9),
      blockCodes: ["binance_quote_volume_1m_below_min"],
    });
    expect(d.volumeStatus).toBe("ok");
    expect(d.sizeReductionFactor).toBe(1);
    expect(d.offer).toBe(true);
    expect(d.softPassed).not.toContain("binance_quote_volume_1m_below_min");
  });
});

describe("copilotArbitrate", () => {
  it("émet une offre quand le RSI est le seul filtre en défaut", () => {
    const d = copilotArbitrate({ setup: base({ expectedNetUsd: 0.35, rsi: 48 }), blockCodes: ["rsi_block"] });
    expect(d.offer).toBe(true);
    expect(d.corrections).toContain("rsi_soft_pass");
  });

  it("émet une offre sur paire privilégiée avec volume faible et RSI en défaut", () => {
    const d = copilotArbitrate({ setup: base(), blockCodes: ["rsi_block", "binance_quote_volume_1m_below_min"] });
    expect(d.offer).toBe(true);
  });

  it("reste strict sur BTC quand la confiance est faible", () => {
    const d = copilotArbitrate({
      setup: base({ pair: "BTCUSDC", rsi: 44, checksPassed: 4 }),
      blockCodes: ["binance_quote_volume_1m_below_min"],
    });
    expect(d.offer).toBe(false);
  });

  it("rejette durement un spread extrême sans arbitrage", () => {
    const d = copilotArbitrate({ setup: base({ spreadPercent: 0.5 }), blockCodes: ["binance_spread_above_max"] });
    expect(d.action).toBe("hard_reject");
  });

  it("respecte le quota d'offres simultanées", () => {
    const d = copilotArbitrate({ setup: base(), blockCodes: ["rsi_block"], quotaLeft: 0 });
    expect(d.offer).toBe(false);
  });
});

describe("zone grise de rentabilité", () => {
  it("ETH net 0.084 < min 0.096 devient soft_pass_reject avec candidate_not_executed", () => {
    const d = copilotArbitrate({
      setup: base({ pair: "ETHUSDC", expectedNetUsd: 0.084, minNetUsd: 0.096 }),
      blockCodes: ["profitability_block"],
    });
    expect(d.action).toBe("soft_pass_reject");
    expect(d.candidateNotExecuted).toBe(true);
    expect(d.corrections).toContain("candidate_not_executed");
    expect(d.offer).toBe(false);
  });

  it("garde un rejet dur quand le net est négatif", () => {
    const d = copilotArbitrate({
      setup: base({ pair: "ETHUSDC", expectedNetUsd: -0.05, minNetUsd: 0.096 }),
      blockCodes: ["profitability_block"],
    });
    expect(d.action).toBe("hard_reject");
    expect(d.candidateNotExecuted).toBeFalsy();
  });

  it("émet une offre quand le net dépasse le minimum, même avec une confiance faible", () => {
    const d = copilotArbitrate({
      setup: base({ pair: "ETHUSDC", expectedNetUsd: 0.2, minNetUsd: 0.096, checksPassed: 3, rsi: 40 }),
      blockCodes: ["profitability_block"],
    });
    expect(d.offer).toBe(true);
    expect(d.action).toBe("offer");
  });
});

describe("seuil de confiance par paire × stratégie", () => {
  // Setup identique : seule la paire change, donc seul le seuil configuré diffère.
  const setup = (pair: string) =>
    base({ pair, strategy: "pullback", rsi: 44, checksPassed: 6, expectedNetUsd: 0.35 });

  it("ETH-USDC pullback accepte une confiance sous 72 grâce à son seuil configuré (60)", () => {
    const d = copilotArbitrate({ setup: setup("ETH-USDC"), blockCodes: ["rsi_block"] });
    expect(d.confidence).toBeLessThan(72);
    expect(d.confidence).toBeGreaterThanOrEqual(60);
    expect(d.offer).toBe(true);
    expect(d.reason).toContain("config paire/stratégie");
  });

  it("la même confiance est refusée sur une combinaison sans configuration (seuil 72)", () => {
    const d = copilotArbitrate({ setup: setup("BTC-USDC"), blockCodes: ["rsi_block"] });
    expect(d.offer).toBe(false);
    expect(d.reason).toContain("< 72 requise");
  });
});
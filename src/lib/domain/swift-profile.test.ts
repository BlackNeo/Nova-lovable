import { describe, expect, it } from "vitest";

import {
  CORE_PAIRS,
  FALLBACK_MIN_EXPECTED_NET_USD,
  isCorePair,
  minExpectedNetUsdFor,
  profileFieldsFromDb,
  resolveSwiftProfile,
} from "./swift-profile";
import { estimateTradeCosts } from "./trade-costs";
import { copilotArbitrate, type SetupSnapshot } from "./copilot";

describe("profils paire × stratégie", () => {
  it("expose le noyau Swift Trading", () => {
    for (const pair of ["BTC-USDC", "ETH-USDC", "BNB-USDC", "SOL-USDC", "LTC-USDC"]) {
      expect(CORE_PAIRS).toContain(pair);
      expect(isCorePair(pair)).toBe(true);
    }
    expect(isCorePair("DOGE-USDC")).toBe(false);
  });

  it("différencie les seuils selon la stratégie sur une même paire", () => {
    const pullback = resolveSwiftProfile("SOL-USDC", "pullback");
    const breakout = resolveSwiftProfile("SOL-USDC", "breakout-atr");
    expect(pullback.offerMinConfidence).toBeLessThan(breakout.offerMinConfidence);
    expect(pullback.netTolerancePct).toBeGreaterThan(breakout.netTolerancePct);
    expect(pullback.source).toBe("json");
  });

  it("applique l'override DB en dernier", () => {
    const p = resolveSwiftProfile("BTC-USDC", "pullback", { minExpectedNetUsd: 0.5, tpPercent: 1.2 });
    expect(p.minExpectedNetUsd).toBe(0.5);
    expect(p.source).toBe("db");
  });

  it("ignore un override DB invalide", () => {
    expect(profileFieldsFromDb({ minExpectedNetUsd: -3 })).toEqual({});
    expect(profileFieldsFromDb({ tpPercent: 1 })).toEqual({});
  });

  it("marque une paire hors noyau comme non tradable", () => {
    expect(resolveSwiftProfile("DOGE-USDC", "pullback").tradable).toBe(false);
  });
});

describe("seuils de rentabilité nette paire × stratégie", () => {
  it("applique les seuils configurés par paire et stratégie", () => {
    expect(minExpectedNetUsdFor("BTC-USDC", "pullback")).toBe(0.05);
    expect(minExpectedNetUsdFor("SOL-USDC", "breakout-atr")).toBe(0.08);
    expect(minExpectedNetUsdFor("BTC-USDC", "pullback")).not.toBe(
      minExpectedNetUsdFor("SOL-USDC", "breakout-atr"),
    );
  });

  it("retombe sur le fallback configurable sans règle spécifique", () => {
    expect(minExpectedNetUsdFor("BTC-USDC", "strategie-inconnue")).toBe(FALLBACK_MIN_EXPECTED_NET_USD);
  });

  it("laisse l'override DB primer sur le JSON", () => {
    expect(minExpectedNetUsdFor("BTC-USDC", "pullback", { minExpectedNetUsd: 0.42 })).toBe(0.42);
  });

  it("refuse un net sous le seuil même avec un brut positif", () => {
    const grossUsd = 0.3;
    const feesUsd = 0.26;
    const netUsd = grossUsd - feesUsd; // 0.04 : positif en brut, sous le seuil SOL breakout
    expect(grossUsd).toBeGreaterThan(0);
    expect(netUsd).toBeLessThan(minExpectedNetUsdFor("SOL-USDC", "breakout-atr"));
  });
});

describe("coûts d'exécution", () => {
  const profile = resolveSwiftProfile("BTC-USDC", "pullback");

  it("augmente le slippage quand la profondeur diminue", () => {
    const deep = estimateTradeCosts({ notionalUsd: 100, spreadPercent: 0.02, depthUsd: 500_000, feeRate: 0.001, profile });
    const thin = estimateTradeCosts({ notionalUsd: 100, spreadPercent: 0.02, depthUsd: 2_000, feeRate: 0.001, profile });
    expect(thin.slippagePct).toBeGreaterThan(deep.slippagePct);
    expect(thin.totalCostUsd).toBeGreaterThan(deep.totalCostUsd);
  });

  it("plafonne le slippage sans profondeur connue", () => {
    const none = estimateTradeCosts({ notionalUsd: 100, spreadPercent: 0.02, depthUsd: 0, feeRate: 0.001, profile });
    expect(none.slippagePct).toBe(profile.maxSlippagePct);
  });
});

describe("arbitrage Co-pilot piloté par le profil", () => {
  const setup = (strategy: string): SetupSnapshot => ({
    pair: "SOL-USDC",
    strategy,
    rsi: 55,
    quoteVolume1mUsd: 4_000,
    quoteVolume5mUsd: 20_000,
    minQuoteVolume1mUsd: 6_000,
    minQuoteVolume5mUsd: 20_000,
    expectedNetUsd: 0.2,
    minNetUsd: 0.1,
    spreadPercent: 0.05,
    maxSpreadPercent: 0.3,
    entryMode: "pullback",
    checksPassed: 7,
    checksTotal: 8,
    relativeVolume: 0.2,
    minRelativeVolume: 0.2,
  });

  it("relâche le volume pour le pullback mais pas pour le breakout-ATR", () => {
    const codes = ["binance_quote_volume_1m_below_min"];
    const pullback = copilotArbitrate({
      setup: setup("pullback"),
      blockCodes: codes,
      profile: resolveSwiftProfile("SOL-USDC", "pullback"),
    });
    const breakout = copilotArbitrate({
      setup: setup("breakout-atr"),
      blockCodes: codes,
      profile: resolveSwiftProfile("SOL-USDC", "breakout-atr"),
    });
    expect(pullback.offer).toBe(true);
    expect(breakout.offer).toBe(false);
    expect(breakout.action).toBe("hard_reject");
  });

  it("rejette durement une combinaison hors noyau", () => {
    const d = copilotArbitrate({
      setup: { ...setup("pullback"), pair: "DOGE-USDC" },
      blockCodes: [],
      profile: resolveSwiftProfile("DOGE-USDC", "pullback"),
    });
    expect(d.offer).toBe(false);
    expect(d.reason).toContain("hors noyau");
  });
});
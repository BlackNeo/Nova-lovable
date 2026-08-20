import { describe, expect, it } from "vitest";

import {
  BINANCE_CONFIG,
  CANONICAL_QUOTE,
  CONFIG_DIAGNOSTICS,
  enabledPairs,
  isStrategyEnabledForPair,
  jsonParamOverrides,
  liquidityForPair,
  parseBinanceConfig,
} from "./pair-config";
import { evaluateLiquidity } from "./liquidity";

describe("configuration JSON Binance", () => {
  it("charge le JSON en source prioritaire et valide", () => {
    expect(CONFIG_DIAGNOSTICS.source).toBe("json");
    expect(CONFIG_DIAGNOSTICS.valid).toBe(true);
    expect(CANONICAL_QUOTE).toBe("USDC");
  });

  it("expose les 5 paires USDC actives attendues", () => {
    const pairs = enabledPairs();
    expect(pairs).toHaveLength(5);
    for (const symbol of ["BTC", "ETH", "SOL", "BNB", "LTC"]) {
      expect(pairs).toContain(`${symbol}-USDC`);
    }
  });

  it("pilote l'activation des stratégies par paire", () => {
    const [pair] = enabledPairs();
    const strategies = BINANCE_CONFIG.pairConfigs[pair!]!.strategies;
    expect(isStrategyEnabledForPair(pair!, strategies[0]!)).toBe(true);
    expect(isStrategyEnabledForPair(pair!, "stratégie-inconnue")).toBe(false);
    expect(isStrategyEnabledForPair("FOO-USDC", "swift")).toBe(false);
  });

  it("traduit les filtres JSON en overrides moteur", () => {
    const overrides = jsonParamOverrides("BTC-USDC");
    expect(overrides["pullbackDepthMax"]).toBeGreaterThan(0);
    expect(overrides["minExpectedNetProfitUsd"]).toBeGreaterThan(0);
  });

  it("retombe proprement sur un fallback si le JSON est invalide", () => {
    const parsed = parseBinanceConfig({ pairConfigs: { "BTC-USDC": { strategies: [] } } });
    expect(parsed.ok).toBe(false);
  });
});

describe("filtres de liquidité", () => {
  const config = liquidityForPair("BTC-USDC");
  const healthy = {
    spreadPercent: 0.01,
    quoteVolume1mUsd: 5_000_000,
    quoteVolume5mUsd: 20_000_000,
    bidDepthUsd: 1_000_000,
    askDepthUsd: 1_000_000,
  };

  it("accepte un marché liquide", () => {
    expect(evaluateLiquidity({ config, snapshot: healthy, orderNotionalUsd: 50 }).ok).toBe(true);
  });

  it("rejette un spread trop large", () => {
    const verdict = evaluateLiquidity({ config, snapshot: { ...healthy, spreadPercent: 5 }, orderNotionalUsd: 50 });
    expect(verdict.code).toBe("binance_spread_above_max");
  });

  it("rejette un volume 1m insuffisant", () => {
    const verdict = evaluateLiquidity({ config, snapshot: { ...healthy, quoteVolume1mUsd: 1 }, orderNotionalUsd: 50 });
    expect(verdict.ok).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import {
  DEFAULT_OFFER_MIN_CONFIDENCE,
  UCB_MAX_THRESHOLD,
  UCB_MIN_THRESHOLD,
  calculateUCBThreshold,
  resolveConfidenceThreshold,
  type ConfidencePerformanceStats,
} from "./confidence-threshold";

const stats = (over: Partial<ConfidencePerformanceStats> = {}): ConfidencePerformanceStats => ({
  pair: "ETH-USDC",
  strategy: "pullback",
  tradesCount: 40,
  winsCount: 26,
  winRate: 0.65,
  avgPnlUsd: 0.2,
  currentThreshold: 72,
  ...over,
});

describe("resolveConfidenceThreshold", () => {
  it("applique le seuil configuré pour ETH + pullback", () => {
    const result = resolveConfidenceThreshold("ETH-USDC", "pullback");
    expect(result.value).toBe(60);
    expect(result.source).toBe("pair_strategy");
  });

  it("retombe sur 72 quand aucune configuration n'existe", () => {
    const result = resolveConfidenceThreshold("XYZ-USDC", "inconnue");
    expect(result.value).toBe(DEFAULT_OFFER_MIN_CONFIDENCE);
    expect(result.source).toBe("default");
  });

  it("utilise le profil Swift avant le tier", () => {
    const result = resolveConfidenceThreshold("XYZ-USDC", "inconnue", {
      profileThreshold: 64,
      tierThreshold: 52,
    });
    expect(result.value).toBe(64);
    expect(result.source).toBe("profile");
  });

  it("utilise le tier quand aucun profil n'est fourni", () => {
    const result = resolveConfidenceThreshold("XYZ-USDC", "inconnue", { tierThreshold: 58 });
    expect(result.value).toBe(58);
    expect(result.source).toBe("tier");
  });

  it("n'applique jamais l'UCB tant que enableUcb n'est pas activé", () => {
    const result = resolveConfidenceThreshold("XYZ-USDC", "inconnue", { stats: stats() });
    expect(result.source).toBe("default");
    expect(result.value).toBe(DEFAULT_OFFER_MIN_CONFIDENCE);
  });

  it("applique l'UCB uniquement sur activation explicite", () => {
    const result = resolveConfidenceThreshold("XYZ-USDC", "inconnue", {
      stats: stats(),
      enableUcb: true,
    });
    expect(result.source).toBe("ucb");
  });
});

describe("calculateUCBThreshold", () => {
  it("conserve le seuil configuré si l'échantillon est insuffisant", () => {
    const result = calculateUCBThreshold(stats({ tradesCount: 5 }), { configuredThreshold: 72 });
    expect(result.applicable).toBe(false);
    expect(result.suggestedThreshold).toBe(72);
  });

  it("abaisse le seuil sur une combinaison performante et échantillonnée", () => {
    const result = calculateUCBThreshold(stats(), { configuredThreshold: 72 });
    expect(result.applicable).toBe(true);
    expect(result.suggestedThreshold).toBeLessThan(72);
  });

  it("borne le seuil entre 50 et 80", () => {
    const high = calculateUCBThreshold(stats({ winRate: 1, tradesCount: 200 }), { configuredThreshold: 72 });
    const low = calculateUCBThreshold(stats({ winRate: 0, tradesCount: 200 }), { configuredThreshold: 72 });
    expect(high.suggestedThreshold).toBeGreaterThanOrEqual(UCB_MIN_THRESHOLD);
    expect(low.suggestedThreshold).toBeLessThanOrEqual(UCB_MAX_THRESHOLD);
  });

  it("n'est jamais appliquée automatiquement", () => {
    expect(calculateUCBThreshold(stats()).applied).toBe(false);
  });
});
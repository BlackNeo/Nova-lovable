import { describe, expect, it } from "vitest";

import { aggregateCalibration, buildPnlComparison, deltaOf, telemetryRows, type TelemetryTrade } from "./pnl-telemetry";

function trade(over: Partial<TelemetryTrade> = {}): TelemetryTrade {
  return {
    positionId: over.positionId ?? "p1",
    pair: "BTC-USD",
    strategy: "pullback",
    regime: "NEUTRAL",
    expectedNetPnlUsd: 1,
    realizedPnlUsd: 0.5,
    notionalUsd: 100,
    estimatedFeesUsd: 0.2,
    estimatedSlippageUsd: 0.05,
    closeReason: "tp_hit",
    closedAt: "2026-08-01T10:00:00Z",
    simulated: true,
    ...over,
  };
}

describe("buildPnlComparison", () => {
  it("mesure le biais attendu vs réalisé", () => {
    const res = buildPnlComparison([trade(), trade({ positionId: "p2", realizedPnlUsd: 1.5 })]);
    expect(res.comparable).toBe(2);
    expect(res.totalExpectedUsd).toBe(2);
    expect(res.totalRealizedUsd).toBe(2);
    expect(res.biasUsd).toBe(0);
    expect(res.maeUsd).toBe(0.5);
    expect(res.overEstimateRate).toBe(0.5);
  });

  it("exclut les trades sans PnL attendu au lieu de les compter à zéro", () => {
    const res = buildPnlComparison([trade(), trade({ positionId: "p2", expectedNetPnlUsd: null, realizedPnlUsd: 9 })]);
    expect(res.comparable).toBe(1);
    expect(res.missingExpected).toBe(1);
    expect(res.coverageRatio).toBe(0.5);
    expect(res.totalRealizedUsd).toBe(0.5);
  });

  it("exclut aussi les positions encore ouvertes (réalisé inconnu)", () => {
    const res = buildPnlComparison([trade({ realizedPnlUsd: null })]);
    expect(res.comparable).toBe(0);
    expect(res.realizationRatio).toBeNull();
  });

  it("agrège par paire, stratégie et régime", () => {
    const res = buildPnlComparison([trade(), trade({ positionId: "p2", pair: "ETH-USD", realizedPnlUsd: -1 })]);
    expect(res.byPair).toHaveLength(2);
    expect(res.byPair[0]?.key).toBe("ETH-USD");
    expect(res.byStrategy[0]?.trades).toBe(2);
    expect(res.byRegime[0]?.key).toBe("NEUTRAL");
  });

  it("classe les pires écarts en premier", () => {
    const res = buildPnlComparison([trade({ positionId: "ok", realizedPnlUsd: 2 }), trade({ positionId: "bad", realizedPnlUsd: -3 })]);
    expect(res.worst[0]?.positionId).toBe("bad");
  });

  it("gère un jeu vide sans division par zéro", () => {
    const res = buildPnlComparison([]);
    expect(res.comparable).toBe(0);
    expect(res.coverageRatio).toBe(0);
    expect(res.maeUsd).toBe(0);
  });

  it("laisse le delta vide quand la comparaison est impossible", () => {
    const rows = telemetryRows([trade(), trade({ expectedNetPnlUsd: null })]);
    expect(rows[0]?.["deltaUsd"]).toBe(-0.5);
    expect(rows[1]?.["deltaUsd"]).toBe("");
  });
});

describe("deltaOf", () => {
  it("privilégie le delta persisté", () => {
    expect(deltaOf(trade({ deltaExpectedVsRealizedUsd: -0.42 }))).toBe(-0.42);
  });

  it("recalcule quand le delta n'est pas persisté", () => {
    expect(deltaOf(trade())).toBe(-0.5);
  });

  it("reste null si le réalisé manque", () => {
    expect(deltaOf(trade({ realizedPnlUsd: null }))).toBeNull();
  });
});

describe("aggregateCalibration", () => {
  const sol = (over: Partial<TelemetryTrade> = {}) =>
    trade({
      pair: "SOL-USD",
      strategy: "breakout",
      realizedFeesUsd: 0.3,
      realizedSlippageUsd: 0.1,
      ...over,
    });

  it("agrège par paire × stratégie avec coûts et delta moyens", () => {
    const rows = aggregateCalibration([
      sol({ positionId: "a", expectedNetPnlUsd: 1, realizedPnlUsd: 0.5 }),
      sol({ positionId: "b", expectedNetPnlUsd: 1, realizedPnlUsd: -0.1, realizedFeesUsd: 0.5 }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.orders).toBe(2);
    expect(rows[0]?.avgDeltaUsd).toBe(-0.8);
    expect(rows[0]?.avgFeesUsd).toBe(0.4);
    expect(rows[0]?.avgSlippageUsd).toBe(0.1);
    expect(rows[0]?.avgCostUsd).toBe(0.5);
    expect(rows[0]?.winRate).toBe(0.5);
  });

  it("dit si l'edge SOL breakout tient réellement après coûts", () => {
    const losing = aggregateCalibration([sol({ realizedPnlUsd: -0.2 })]);
    expect(losing[0]?.edgeHolds).toBe(false);
    const winning = aggregateCalibration([sol({ realizedPnlUsd: 0.9 })]);
    expect(winning[0]?.edgeHolds).toBe(true);
  });

  it("filtre par paire, stratégie et nombre minimal d'ordres", () => {
    const all = [sol(), trade({ positionId: "eth", pair: "ETH-USD" })];
    expect(aggregateCalibration(all, { pair: "SOL-USD" })).toHaveLength(1);
    expect(aggregateCalibration(all, { strategy: "breakout" })[0]?.pair).toBe("SOL-USD");
    expect(aggregateCalibration(all, { minOrders: 2 })).toHaveLength(0);
  });

  it("retombe sur les coûts estimés quand les coûts réalisés manquent", () => {
    const rows = aggregateCalibration([trade({ realizedFeesUsd: null, realizedSlippageUsd: null })]);
    expect(rows[0]?.avgFeesUsd).toBe(0.2);
    expect(rows[0]?.avgSlippageUsd).toBe(0.05);
  });

  it("exclut les trades non comparables des agrégats", () => {
    expect(aggregateCalibration([trade({ expectedNetPnlUsd: null })])).toHaveLength(0);
  });
});
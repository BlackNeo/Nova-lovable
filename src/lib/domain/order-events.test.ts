import { describe, expect, it } from "vitest";

import { computeCounters, orderEventsToCsv, type OrderEventDto } from "./order-events";

function event(partial: Partial<OrderEventDto>): OrderEventDto {
  return {
    id: Math.random().toString(36).slice(2),
    eventKey: "k",
    pair: "BTC-USDC",
    strategyId: "swift",
    side: "long",
    status: "filtered",
    stage: "detection",
    rejectionReason: null,
    reasonDetail: null,
    occurrenceCount: 1,
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-01-01T00:00:00.000Z",
    entryPrice: null,
    takeProfit: null,
    stopLoss: null,
    notionalUsd: null,
    confidence: null,
    expectedNetPnlUsd: null,
    regime: null,
    environmentCode: "test",
    simulated: true,
    positionId: null,
    cycleId: null,
    payload: {},
    ...partial,
  } as OrderEventDto;
}

describe("order events counters", () => {
  it("compte les occurrences agrégées et sépare exécutés / non exécutés", () => {
    const counters = computeCounters([
      event({ status: "filtered", rejectionReason: "rsi", occurrenceCount: 3 }),
      event({ status: "rejected", rejectionReason: "volume" }),
      event({ status: "filled", pair: "ETH-USDC" }),
    ]);
    expect(counters.total).toBe(5);
    expect(counters.nonExecuted).toBe(4);
    expect(counters.executed).toBe(1);
    expect(counters.byReason[0]).toMatchObject({ code: "rsi", count: 3 });
  });

  it("exporte un CSV avec une ligne par événement", () => {
    const csv = orderEventsToCsv([event({ rejectionReason: "cooldown" })]);
    const lines = csv.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("cooldown");
  });
});
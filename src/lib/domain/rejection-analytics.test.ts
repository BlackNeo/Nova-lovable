import { describe, expect, it } from "vitest";

import {
  DOMINANT_BLOCK_THRESHOLD,
  aggregateRejections,
  rejectionFacets,
  toRejectionEvent,
  type RejectionEvent,
} from "./rejection-analytics";
import type { OrderEventDto } from "./order-events";

function event(over: Partial<RejectionEvent> = {}): RejectionEvent {
  return {
    pair: "SOL-USD",
    strategy: "breakout",
    reason: "volume_block",
    status: "filtered",
    stage: "pretrade",
    environment: "simulation",
    provider: null,
    outcome: "hard_reject",
    occurrences: 1,
    lastSeenAt: "2026-08-01T10:00:00.000Z",
    ...over,
  };
}

describe("toRejectionEvent", () => {
  const dto = (payload: Record<string, unknown>): OrderEventDto =>
    ({
      pair: "ETH-USD",
      strategyId: "pullback",
      rejectionReason: "rsi_block",
      status: "filtered",
      stage: "pretrade",
      environmentCode: "simulation",
      occurrenceCount: 4,
      lastSeenAt: "2026-08-01T10:00:00.000Z",
      payload,
    }) as unknown as OrderEventDto;

  it("lit la décision Copilot et le provider quand ils sont journalisés", () => {
    const row = toRejectionEvent(dto({ copilotAction: "soft_pass_reject", ds_dataProviderUsed: "binance" }));
    expect(row.outcome).toBe("soft_pass_reject");
    expect(row.provider).toBe("binance");
    expect(row.occurrences).toBe(4);
  });

  it("marque unclassified plutôt que hard_reject quand la décision manque", () => {
    const row = toRejectionEvent(dto({}));
    expect(row.outcome).toBe("unclassified");
    expect(row.provider).toBeNull();
  });

  it("classe les actions inconnues en other", () => {
    expect(toRejectionEvent(dto({ copilotAction: "reject" })).outcome).toBe("other");
  });
});

describe("aggregateRejections", () => {
  it("calcule count et pctOfSignals sur le total des signaux", () => {
    const result = aggregateRejections([
      event({ occurrences: 6 }),
      event({ reason: "rsi_block", occurrences: 2 }),
      event({ reason: null, status: "detected", outcome: "offer", occurrences: 2 }),
    ]);
    expect(result.totalSignals).toBe(10);
    expect(result.rejectedSignals).toBe(8);
    expect(result.rows[0]?.count).toBe(6);
    expect(result.rows[0]?.pctOfSignals).toBe(0.6);
    expect(result.topReason?.reason).toBe("volume_block");
  });

  it("signale un bloc dominant au-delà du seuil", () => {
    const dominant = aggregateRejections([event({ occurrences: 4 }), event({ reason: null, occurrences: 6 })]);
    expect(DOMINANT_BLOCK_THRESHOLD).toBe(0.35);
    expect(dominant.dominantReasons.map((r) => r.reason)).toEqual(["volume_block"]);
    const calm = aggregateRejections([event({ occurrences: 1 }), event({ reason: null, occurrences: 9 })]);
    expect(calm.dominantReasons).toEqual([]);
  });

  it("agrège les occurrences d'un même triplet paire/stratégie/raison", () => {
    const result = aggregateRejections([event({ occurrences: 3 }), event({ occurrences: 5 })]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.count).toBe(8);
    expect(result.rows[0]?.events).toBe(2);
  });

  it("construit le tableau croisé paire × stratégie avec la raison dominante", () => {
    const result = aggregateRejections([
      event({ occurrences: 3 }),
      event({ reason: null, occurrences: 1 }),
      event({ pair: "BTC-USD", reason: "rsi_block", occurrences: 2 }),
    ]);
    const sol = result.matrix.find((cell) => cell.pair === "SOL-USD");
    expect(sol?.signals).toBe(4);
    expect(sol?.rejectionRate).toBe(0.75);
    expect(sol?.topReason).toBe("volume_block");
    expect(result.matrix.find((cell) => cell.pair === "BTC-USD")?.rejectionRate).toBe(1);
  });

  it("mesure la couverture des décisions Copilot sans gonfler hard_reject", () => {
    const result = aggregateRejections([event(), event({ outcome: "unclassified" })]);
    expect(result.outcomeShares.hard_reject).toBe(0.5);
    expect(result.outcomeCounts.unclassified).toBe(1);
    expect(result.outcomeCoverage).toBe(0.5);
  });

  it("applique les filtres paire, stratégie, environnement et provider", () => {
    const rows = [event(), event({ pair: "BTC-USD" }), event({ environment: "production_enabled" })];
    expect(aggregateRejections(rows, { pair: "BTC-USD" }).totalSignals).toBe(1);
    expect(aggregateRejections(rows, { environment: "simulation" }).totalSignals).toBe(2);
    expect(aggregateRejections(rows, { strategy: "pullback" }).totalSignals).toBe(0);
    expect(aggregateRejections(rows, { provider: "binance" }).totalSignals).toBe(0);
  });

  it("reste sain sur une sélection vide", () => {
    const result = aggregateRejections([]);
    expect(result.totalSignals).toBe(0);
    expect(result.rejectionRate).toBe(0);
    expect(result.topReason).toBeNull();
    expect(result.lastSeenAt).toBeNull();
  });
});

describe("rejectionFacets", () => {
  it("n'expose que les providers réellement journalisés", () => {
    const facets = rejectionFacets([event(), event({ provider: "binance", pair: "BTC-USD" })]);
    expect(facets.providers).toEqual(["binance"]);
    expect(facets.pairs).toEqual(["BTC-USD", "SOL-USD"]);
    expect(facets.reasons).toEqual(["volume_block"]);
  });
});

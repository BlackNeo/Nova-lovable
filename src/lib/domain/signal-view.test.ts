import { describe, expect, it } from "vitest";

import { PLACEHOLDER_PRICE } from "./price-guard";
import { buildSignalView, freshnessLabel, signalBadges } from "./signal-view";
import type { Signal } from "./types";

function makeSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: "SIG-1",
    createdAt: "2026-08-01T21:00:00.000Z",
    internalSymbol: "BTC-USDC",
    providerSymbol: "BTC-USDC",
    strategyId: "swift",
    strategyName: "Swift",
    direction: "long",
    entryPrice: 60000,
    takeProfit: 60480,
    stopLoss: 59700,
    currentPrice: 60100,
    targetPrice: 60350,
    confidence: 72,
    expectedDurationMin: 9,
    maxDurationMin: 15,
    simulated: true,
    simulatedOrderId: null,
    notionalUsd: 120,
    status: "confirmed",
    rejectionType: null,
    rejectionReason: null,
    environment: "simulation",
    capitalSnapshotUsd: 1000,
    simulatedPnlUsd: 1.2,
    signalStatus: "approved_for_simulation",
    regime: "NEUTRAL",
    score: 72,
    grossPnlUsd: 1.8,
    tpExtended: false,
    ...overrides,
  } as unknown as Signal;
}

describe("buildSignalView — source canonique uniquement", () => {
  it("préfère le prix du snapshot moteur au prix figé du signal", () => {
    const view = buildSignalView(makeSignal(), { price: 60500, updatedAt: "2026-08-01T21:00:05.000Z" });
    expect(view.currentPrice).toBe(60500);
    expect(view.entryPrice).toBe(60000);
    expect(view.targetPrice).toBe(60350);
  });

  it("retombe sur le prix du signal si le snapshot est absent", () => {
    const view = buildSignalView(makeSignal(), null);
    expect(view.currentPrice).toBe(60100);
  });
});

describe("garde-fou placeholder", () => {
  it("rejette 0.000001 comme prix actuel", () => {
    const view = buildSignalView(makeSignal({ currentPrice: PLACEHOLDER_PRICE }), { price: PLACEHOLDER_PRICE });
    expect(view.currentPrice).toBeNull();
    expect(view.validityIssues).toContain("Prix actuel indisponible car tick moteur manquant");
  });

  it.each([0, PLACEHOLDER_PRICE, Number.NaN, -3])("rejette le prix invalide %p sur TP/SL", (bad) => {
    const view = buildSignalView(makeSignal({ takeProfit: bad as number, stopLoss: bad as number }));
    expect(view.takeProfit).toBeNull();
    expect(view.stopLoss).toBeNull();
    expect(view.validityIssues).toContain("TP/SL indisponible car donnée manquante");
  });

  it("bloque le plan quand l'entrée ou l'objectif est invalide", () => {
    expect(buildSignalView(makeSignal({ entryPrice: PLACEHOLDER_PRICE })).planUsable).toBe(false);
    expect(buildSignalView(makeSignal({ targetPrice: 0 })).planUsable).toBe(false);
    expect(buildSignalView(makeSignal()).planUsable).toBe(true);
  });
});

describe("horodatage moteur", () => {
  it("calcule l'ancienneté depuis le snapshot moteur", () => {
    const now = Date.parse("2026-08-01T21:00:12.000Z");
    const view = buildSignalView(makeSignal(), { price: 60500, updatedAt: "2026-08-01T21:00:04.000Z" }, now);
    expect(view.ageSeconds).toBe(8);
    expect(freshnessLabel(view.ageSeconds)).toBe("rafraîchi à 8s");
  });

  it("gère un horodatage inexploitable", () => {
    const view = buildSignalView(makeSignal({ createdAt: "pas-une-date" }), { price: 1, updatedAt: "nope" });
    expect(view.ageSeconds).toBeNull();
    expect(freshnessLabel(null)).toBe("rafraîchissement indisponible");
  });
});

describe("badges", () => {
  it("affiche « Ordre simulé créé » dès que la référence existe", () => {
    const badges = signalBadges(makeSignal({ simulatedOrderId: "SIM-1" }));
    expect(badges[0]).toEqual({ label: "Ordre simulé créé", tone: "primary" });
  });

  it("affiche « Rejeté » pour un signal refusé", () => {
    const badges = signalBadges(makeSignal({ status: "rejected", rejectionType: "profitability" }));
    expect(badges[0]?.label).toBe("Rejeté");
  });

  it("ne présume jamais « Approuvé » quand les champs arrivent en retard", () => {
    const partial = { ...makeSignal(), status: undefined, simulated: undefined } as unknown as Signal;
    const badges = signalBadges(partial);
    expect(badges[0]?.label).toBe("En cours d'évaluation");
    expect(badges[1]?.label).toBe("Mode indisponible");
  });
});
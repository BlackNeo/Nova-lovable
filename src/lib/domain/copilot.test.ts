import { describe, expect, it } from "vitest";

import { classifyEngineState, copilotReview, type SetupSnapshot } from "./copilot";

const base = (patch: Partial<SetupSnapshot> = {}): SetupSnapshot => ({
  pair: "SOLUSDC",
  strategy: "pullback",
  rsi: 55,
  quoteVolume1mUsd: 90_000,
  quoteVolume5mUsd: 400_000,
  minQuoteVolume1mUsd: 100_000,
  minQuoteVolume5mUsd: 400_000,
  expectedNetUsd: 0.3,
  minNetUsd: 0.3,
  spreadPercent: 0.02,
  maxSpreadPercent: 0.06,
  entryMode: "pullback",
  checksPassed: 7,
  checksTotal: 8,
  ...patch,
});

describe("copilotReview", () => {
  it("laisse passer un setup solide bloqué uniquement par le RSI", () => {
    const v = copilotReview({ setup: base({ rsi: 49 }), blockCode: "rsi_block" });
    expect(v.allow).toBe(true);
    expect(v.corrections).toContain("rsi_soft_pass");
  });

  it("rejette un RSI en surachat", () => {
    expect(copilotReview({ setup: base({ rsi: 85 }), blockCode: "rsi_block" }).allow).toBe(false);
  });

  it("assouplit le volume en marché calme sur paire privilégiée", () => {
    expect(copilotReview({ setup: base(), blockCode: "volume_block" }).allow).toBe(true);
  });

  it("reste strict sur BTC quand le signal est faible", () => {
    const v = copilotReview({ setup: base({ pair: "BTCUSDC", rsi: 46, checksPassed: 5 }), blockCode: "volume_block" });
    expect(v.allow).toBe(false);
  });

  it("ignore un écart de rentabilité non significatif", () => {
    expect(copilotReview({ setup: base({ expectedNetUsd: 0.27 }), blockCode: "profitability_block" }).allow).toBe(true);
    expect(copilotReview({ setup: base({ expectedNetUsd: 0.1 }), blockCode: "profitability_block" }).allow).toBe(false);
  });

  it("ne corrige jamais un risque d'exécution", () => {
    expect(copilotReview({ setup: base(), blockCode: "binance_spread_above_max" }).allow).toBe(false);
  });
});

describe("classifyEngineState", () => {
  const on = { emergencyStopped: false, detectionEnabled: true, ordersEnabled: true };

  it("traite un petit écart de solde comme un refresh, pas un arrêt", () => {
    const v = classifyEngineState({ ...on, tradingBlocked: true, driftPct: 1.4 });
    expect(v.state).toBe("balance_refresh");
    expect(v.autoResync).toBe(true);
  });

  it("déclare un arrêt réel sur incohérence de portefeuille majeure", () => {
    expect(classifyEngineState({ ...on, tradingBlocked: true, driftPct: 12 }).state).toBe("stopped");
  });

  it("marque la correction du Co-pilot après resynchronisation", () => {
    const v = classifyEngineState({ ...on, tradingBlocked: true, driftPct: 0.9, resyncApplied: true });
    expect(v.state).toBe("copilot_corrected");
    expect(v.canTrade).toBe(true);
  });

  it("respecte un arrêt manuel", () => {
    expect(classifyEngineState({ ...on, detectionEnabled: false, tradingBlocked: false, driftPct: 0 }).state).toBe("stopped");
  });
});

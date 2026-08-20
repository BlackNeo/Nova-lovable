import { describe, expect, it } from "vitest";

import { buildDecisionDatasetRow, flattenDatasetRow, parseDatasetRow } from "./decision-dataset";
import { decisionPayload, type TradeDecision } from "./trade-decision";

function decisionOf(status: TradeDecision["decisionStatus"], overrides: Partial<TradeDecision> = {}): TradeDecision {
  return {
    pair: "ETH-USDC",
    strategy: "pullback",
    regime: "NEUTRAL",
    stage: "pretrade",
    expectedGrossPnlUsd: 1.2,
    expectedFeesUsd: 0.3,
    expectedSlippageUsd: 0.05,
    expectedSpreadUsd: 0.02,
    expectedNetPnlUsd: 0.83,
    minExpectedNetUsd: 0.15,
    volumeContext: null,
    depthContext: null,
    rsiState: {
      value: 54.2,
      zone: "neutral",
      status: "allow",
      threshold: 50,
      effectiveThreshold: 46,
      tolerancePoints: 4,
      gapPoints: 8.2,
    },
    decisionStatus: status,
    decisionReasons: [
      { code: "rsi_ok", kind: "context", source: "rsi", label: "RSI", detail: "RSI 54.2 au-dessus du seuil" },
    ],
    blockingCode: status === "allow" ? null : "volume_block",
    confidence: 74,
    confidenceThreshold: 60,
    spreadPercent: 0.031,
    notionalUsd: 42,
    quoteVolume1mUsd: 120_000,
    quoteVolume5mUsd: 480_000,
    relativeVolume: 1.1,
    bidDepthUsd: 9_000,
    askDepthUsd: 8_400,
    ...overrides,
  };
}

const REQUIRED_KEYS = [
  "pair",
  "strategy",
  "regime",
  "expectedNetPnlUsd",
  "expectedFeesUsd",
  "confidence",
  "rsiValue",
  "volumeOk",
  "depthOk",
  "spreadPercent",
  "decisionStatus",
  "decisionReasons",
] as const;

describe("decision dataset", () => {
  it.each(["hard_reject", "soft_pass_reject", "offer"])("expose tous les champs pour %s", (statusLabel) => {
    const row = buildDecisionDatasetRow(decisionOf("soft_block"), { decisionStatusOverride: statusLabel });
    for (const key of REQUIRED_KEYS) expect(row).toHaveProperty(key);
    expect(row.decisionStatus).toBe(statusLabel);
    expect(row.should_execute).toBeNull();
  });

  it("garde should_execute vide dans le payload aplati", () => {
    const flat = flattenDatasetRow(buildDecisionDatasetRow(decisionOf("hard_block")));
    expect(flat["should_execute"]).toBeNull();
    expect(flat["ds_confidence"]).toBe(74);
    expect(flat["ds_spreadPercent"]).toBe(0.031);
  });

  it("n'altère aucune clé historique de decisionPayload", () => {
    const payload = decisionPayload(decisionOf("hard_block"));
    expect(payload["decisionPair"]).toBe("ETH-USDC");
    expect(payload["decisionStatus"]).toBe("hard_block");
    expect(payload["blockingCode"]).toBe("volume_block");
    expect(payload["expectedNetPnlUsd"]).toBe(0.83);
    expect(payload["should_execute"]).toBeNull();
  });

  it("relit une ligne exportable depuis le payload journalisé", () => {
    const payload = decisionPayload(decisionOf("soft_block"));
    const parsed = parseDatasetRow(payload as Record<string, unknown>);
    expect(parsed?.pair).toBe("ETH-USDC");
    expect(parsed?.confidence).toBe(74);
    expect(parsed?.decisionReasonCodes).toContain("rsi:rsi_ok");
    expect(parsed?.should_execute).toBeNull();
  });
});
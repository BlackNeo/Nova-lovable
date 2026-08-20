import { describe, expect, it } from "vitest";

import type { LiquidityVerdict } from "./liquidity";
import type { Readiness } from "./readiness";
import type { RsiDecision } from "./rsi-decision";
import {
  applyLiquidity,
  buildTradeDecision,
  decisionPayload,
  decisionReasonCodes,
  formatTradeDecision,
  mergeDecision,
} from "./trade-decision";

const rsiDecision = (over: Partial<RsiDecision> = {}): RsiDecision => ({
  status: "allow",
  zone: "aligned",
  threshold: 50,
  effectiveThreshold: 48,
  tolerancePoints: 2,
  gapPoints: 4,
  blocking: false,
  reasons: [{ code: "rsi_aligned", kind: "context", label: "RSI conforme", detail: "RSI 54 ≥ 50." }],
  ...over,
});

const readiness = (over: Partial<Readiness> = {}): Readiness =>
  ({
    pair: "SOL-USDC",
    strategy: "pullback",
    regime: "BULL_RUN",
    rsiValue: 54,
    trendReady: true,
    momentumReady: true,
    volumeReady: true,
    spreadReady: true,
    profitabilityReady: true,
    structureReady: true,
    orderbookReady: true,
    entryReady: true,
    finalReady: true,
    checks: [
      { key: "trendReady", label: "Tendance", ok: true, detail: "biais 15m bullish" },
      { key: "momentumReady", label: "Momentum", ok: true, detail: "RSI 54" },
      { key: "volumeReady", label: "Volume", ok: true, detail: "facteur 1.4" },
    ],
    blockingReason: null,
    blockingCode: null,
    entryMode: "pullback",
    expectedNetProfitUsd: 0.42,
    rsiDecision: rsiDecision(),
    decisionStatus: "allow",
    decisionReasons: [],
    expectedGrossPnlUsd: 0.8,
    expectedFeesUsd: 0.2,
    expectedSlippageUsd: 0.1,
    expectedSpreadUsd: 0.08,
    expectedNetPnlUsd: 0.42,
    ...over,
  }) as Readiness;

const verdict = (ok: boolean): LiquidityVerdict => ({
  ok,
  code: ok ? null : "binance_depth_below_min",
  detail: ok ? "liquidité conforme" : "profondeur insuffisante",
  metrics: {
    spreadPercent: 0.02,
    quoteVolume1mUsd: 100000,
    quoteVolume5mUsd: 400000,
    bidDepthUsd: 20000,
    askDepthUsd: 21000,
    relativeVolume: 0.25,
    orderVs1mPct: 0.1,
    orderVsDepthPct: 0.3,
  },
  volumeContext: {
    pair: "SOL-USDC",
    mode: "calm",
    ok: true,
    quoteVolume1mUsd: 100000,
    quoteVolume5mUsd: 400000,
    relativeVolume: 0.25,
    baseMinQuoteVolume1mUsd: 50000,
    effectiveMinQuoteVolume1mUsd: 20000,
    baseMinQuoteVolume5mUsd: 200000,
    effectiveMinQuoteVolume5mUsd: 80000,
    baseMinRelativeVolume: 0.15,
    effectiveMinRelativeVolume: 0.1,
    appliedFactor: 0.4,
    volatilityFactor: 0.9,
    percentileFactor: 1,
    orderVs1mPct: 0.1,
    reason: "volume conforme",
  },
  depthContext: {
    pair: "SOL-USDC",
    mode: "calm",
    ok,
    bidDepthUsd: 20000,
    askDepthUsd: 21000,
    usedDepthUsd: 20000,
    baseMinDepthUsd: 30000,
    effectiveMinDepthUsd: 25000,
    appliedFactor: 0.8,
    volatilityFactor: 0.9,
    percentileFactor: 1,
    orderVsDepthPct: 0.3,
    reason: ok ? "profondeur conforme" : "profondeur insuffisante — 20000 < 25000",
  },
});

describe("buildTradeDecision", () => {
  it("expose tous les champs requis par le contrat de sortie", () => {
    const d = buildTradeDecision({ readiness: readiness(), regime: "BULL_RUN", minExpectedNetUsd: 0.1, rsiValue: 54 });
    for (const key of [
      "pair",
      "strategy",
      "regime",
      "expectedGrossPnlUsd",
      "expectedFeesUsd",
      "expectedSlippageUsd",
      "expectedNetPnlUsd",
      "volumeContext",
      "depthContext",
      "rsiState",
      "decisionStatus",
      "decisionReasons",
    ]) {
      expect(d).toHaveProperty(key);
    }
    expect(d.decisionStatus).toBe("allow");
    expect(d.blockingCode).toBeNull();
    expect(d.rsiState.value).toBe(54);
    expect(d.regime).toBe("BULL_RUN");
  });

  it("reporte un soft_block et ses raisons RSI", () => {
    const d = buildTradeDecision({
      readiness: readiness({
        decisionStatus: "soft_block",
        rsiDecision: rsiDecision({
          status: "soft_block",
          zone: "weak_oversold",
          reasons: [
            { code: "rsi_below_threshold", kind: "block", label: "RSI sous le seuil", detail: "RSI 45 < 50." },
            { code: "rsi_profit_override", kind: "relax", label: "Rentable", detail: "net 0.42 ≥ 0.10." },
          ],
        }),
      }),
    });
    expect(d.decisionStatus).toBe("soft_block");
    expect(decisionReasonCodes(d)).toContain("rsi:rsi_profit_override");
  });

  it("reporte un hard_block avec son code de blocage", () => {
    const d = buildTradeDecision({
      readiness: readiness({
        finalReady: false,
        decisionStatus: "hard_block",
        blockingCode: "no_pullback",
        checks: [{ key: "entryReady", label: "Timing d'entrée", ok: false, detail: "aucun repli" }],
      }),
    });
    expect(d.decisionStatus).toBe("hard_block");
    expect(d.blockingCode).toBe("no_pullback");
    expect(decisionReasonCodes(d)).toContain("entry_timing:no_pullback");
  });
});

describe("applyLiquidity / mergeDecision", () => {
  it("rattache volumeContext et depthContext sans bloquer quand la liquidité est conforme", () => {
    const d = applyLiquidity(buildTradeDecision({ readiness: readiness() }), verdict(true));
    expect(d.volumeContext?.ok).toBe(true);
    expect(d.depthContext?.ok).toBe(true);
    expect(d.decisionStatus).toBe("allow");
    expect(d.stage).toBe("pretrade");
  });

  it("passe en hard_block quand la profondeur bloque", () => {
    const d = applyLiquidity(buildTradeDecision({ readiness: readiness() }), verdict(false));
    expect(d.decisionStatus).toBe("hard_block");
    expect(d.blockingCode).toBe("binance_depth_below_min");
    expect(decisionReasonCodes(d)).toContain("depth:binance_depth_below_min");
  });

  it("conserve la sévérité la plus forte sans relaxation explicite", () => {
    const base = applyLiquidity(buildTradeDecision({ readiness: readiness() }), verdict(false));
    const merged = mergeDecision(base, { decisionStatus: "allow" });
    expect(merged.decisionStatus).toBe("hard_block");
  });

  it("autorise une relaxation Co-pilot explicite", () => {
    const base = applyLiquidity(buildTradeDecision({ readiness: readiness() }), verdict(false));
    const merged = mergeDecision(base, {
      relax: true,
      decisionStatus: "soft_block",
      decisionReasons: [
        { code: "copilot_offer", kind: "relax", source: "copilot", label: "Co-pilot", detail: "confiance 78" },
      ],
    });
    expect(merged.decisionStatus).toBe("soft_block");
    expect(decisionReasonCodes(merged)).toContain("copilot:copilot_offer");
    // Aucune raison perdue lors de la fusion.
    expect(merged.decisionReasons.length).toBeGreaterThan(base.decisionReasons.length);
  });

  it("produit un payload plat sérialisable et un résumé lisible", () => {
    const d = applyLiquidity(buildTradeDecision({ readiness: readiness(), regime: "BULL_RUN" }), verdict(false));
    const payload = decisionPayload(d);
    for (const value of Object.values(payload)) {
      expect(["string", "number", "boolean", "object"]).toContain(typeof value);
      if (typeof value === "object") expect(value).toBeNull();
    }
    expect(payload["decisionStatus"]).toBe("hard_block");
    expect(formatTradeDecision(d)).toContain("regime=BULL_RUN");
  });
});
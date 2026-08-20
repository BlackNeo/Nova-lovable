import { describe, expect, it } from "vitest";
import { evaluateRsi, rsiDecisionReasonCodes } from "./rsi-decision";

const base = {
  pair: "SOL-USDC",
  direction: "long" as const,
  longMinRsi: 50,
  expectedNetPnlUsd: 0.05,
  minExpectedNetUsd: 0.2,
};

describe("evaluateRsi", () => {
  it("autorise un RSI conforme", () => {
    const d = evaluateRsi({ ...base, strategy: "swift", rsi: 55, regime: "NEUTRAL" });
    expect(d.status).toBe("allow");
    expect(d.zone).toBe("aligned");
  });

  it("accepte un RSI weak en breakout ATR sur régime bullish", () => {
    const d = evaluateRsi({ ...base, strategy: "breakout-atr", rsi: 42, regime: "BULL_RUN" });
    expect(d.status).toBe("allow");
    expect(rsiDecisionReasonCodes(d)).toContain("rsi_regime_relaxed");
    expect(d.tolerancePoints).toBe(12);
  });

  it("reste strict en régime neutre pour le même RSI", () => {
    const d = evaluateRsi({ ...base, strategy: "breakout-atr", rsi: 42, regime: "NEUTRAL" });
    expect(d.status).toBe("hard_block");
    expect(rsiDecisionReasonCodes(d)).toContain("rsi_strict_regime");
    expect(d.blocking).toBe(true);
  });

  it("dégrade en soft_block quand le net attendu dépasse le seuil pair/strategy", () => {
    const d = evaluateRsi({
      ...base,
      strategy: "pullback",
      rsi: 42,
      regime: "NEUTRAL",
      expectedNetPnlUsd: 0.31,
      minExpectedNetUsd: 0.2,
    });
    expect(d.status).toBe("soft_block");
    expect(d.blocking).toBe(false);
    expect(rsiDecisionReasonCodes(d)).toContain("rsi_profit_override");
  });

  it("garde un hard block sur surachat extrême même très rentable", () => {
    const d = evaluateRsi({
      ...base,
      strategy: "breakout-atr",
      rsi: 84,
      regime: "BULL_RUN",
      expectedNetPnlUsd: 5,
      minExpectedNetUsd: 0.2,
    });
    expect(d.status).toBe("hard_block");
    expect(rsiDecisionReasonCodes(d)).toContain("rsi_extreme_overbought");
  });

  it("bloque durement un écart RSI trop important", () => {
    const d = evaluateRsi({
      ...base,
      strategy: "swift",
      rsi: 20,
      regime: "BULL_RUN",
      expectedNetPnlUsd: 5,
      minExpectedNetUsd: 0.2,
    });
    expect(d.status).toBe("hard_block");
    expect(rsiDecisionReasonCodes(d)).toContain("rsi_gap_too_large");
  });

  it("neutralise le filtre quand le RSI est indisponible", () => {
    const d = evaluateRsi({ ...base, strategy: "swift", rsi: Number.NaN });
    expect(d.status).toBe("allow");
    expect(rsiDecisionReasonCodes(d)).toEqual(["rsi_unavailable"]);
  });

  it("applique un régime bearish comme contexte défavorable au long", () => {
    const d = evaluateRsi({ ...base, strategy: "swift", rsi: 48, regime: "BEAR_MARKET" });
    expect(d.tolerancePoints).toBe(0);
    expect(d.status).not.toBe("allow");
  });
});

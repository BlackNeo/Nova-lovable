import { describe, expect, it } from "vitest";

import {
  constraintsFor,
  describeConstraints,
  normalizeBinanceOrder,
  tradablePairs,
  validateOrderIntent,
} from "./binance-rules";
import type { ExchangeRule } from "../providers/types";

const rule: ExchangeRule = {
  pair: "BTC-USDC",
  base: "BTC",
  quote: "USDC",
  active: true,
  tickSize: 0.01,
  lotSize: 0.00001,
  minQty: 0.00001,
  maxQty: 900,
  minNotional: 10,
  pricePrecision: 2,
  quantityPrecision: 5,
};

function run(patch: Partial<Parameters<typeof normalizeBinanceOrder>[0]> = {}) {
  return normalizeBinanceOrder({
    pair: "BTC-USDC",
    side: "buy",
    type: "limit",
    rule,
    price: 60000.007,
    quoteAmount: 50,
    freeQuote: 200,
    settlementQuote: "USDC",
    ...patch,
  });
}

describe("conformité des ordres Binance Spot", () => {
  it("aligne prix et quantité sur tickSize / stepSize", () => {
    const result = run();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.price).toBe(60000.01);
    expect(Number.isInteger(Math.round((result.quantity ?? 0) / rule.lotSize))).toBe(true);
    expect(result.notional).toBeLessThanOrEqual(50);
  });

  it("adapte automatiquement un notionnel sous le minimum", () => {
    const result = run({ quoteAmount: 4 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.notional).toBeGreaterThanOrEqual(rule.minNotional);
    expect(result.adjustments.join(" ")).toContain("min_notional");
  });

  it("rejette min_notional quand le solde ne permet pas l'adaptation", () => {
    const result = run({ quoteAmount: 4, freeQuote: 5 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("min_notional");
  });

  it("rejette insufficient_balance", () => {
    const result = run({ quoteAmount: 150, freeQuote: 100 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("insufficient_balance");
  });

  it("rejette quote_mismatch et unsupported_pair", () => {
    const mismatch = run({ settlementQuote: "USDT" });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.code).toBe("quote_mismatch");
    const unsupported = run({ rule: { ...rule, active: false } });
    if (!unsupported.ok) expect(unsupported.code).toBe("unsupported_pair");
  });

  it("rejette lot_size quand la quantité tombe sous minQty", () => {
    const result = run({
      rule: { ...rule, minQty: 1, lotSize: 1, quantityPrecision: 0, minNotional: 1 },
      quoteAmount: 50,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("lot_size");
  });

  it("utilise quoteOrderQty pour un achat au marché", () => {
    const result = run({ type: "market", allowQuoteOrderQty: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quoteOrderQty).toBeGreaterThanOrEqual(rule.minNotional);
    expect(result.quantity).toBeNull();
  });

  it("ne retient que les paires finançables avec le capital Spot", () => {
    const pairs = tradablePairs({
      rules: [rule, { ...rule, pair: "ETH-USDC", minNotional: 500 }, { ...rule, pair: "SOL-USDC", active: false }],
      settlementQuote: "USDC",
      freeQuote: 100,
    });
    expect(pairs.map((p) => p.pair)).toEqual(["BTC-USDC"]);
  });
});

describe("contraintes de symbole exposées", () => {
  it("décrit les contraintes et les retrouve par paire", () => {
    expect(constraintsFor([rule], "btc-usdc")?.pair).toBe("BTC-USDC");
    expect(constraintsFor([rule], "ETH-USDC")).toBeNull();
    const view = describeConstraints(rule);
    expect(view.stepSize).toBe(rule.lotSize);
    expect(view.minNotional).toBe(rule.minNotional);
  });

  it("trace un ordre conforme sans ajustement bloquant", () => {
    const { order, trace } = validateOrderIntent({
      pair: "BTC-USDC",
      side: "buy",
      type: "limit",
      rule,
      price: 60000,
      quoteAmount: 50,
      freeQuote: 200,
      settlementQuote: "USDC",
    });
    expect(order.ok).toBe(true);
    expect(trace.constraintStatus).not.toBe("rejected");
    expect(trace.constraintCode).toBeNull();
    expect(trace.normalizedQuantity).toBeGreaterThan(0);
    expect(trace.tickSize).toBe(rule.tickSize);
    expect(trace.stepSize).toBe(rule.lotSize);
  });

  it("expose la raison d'échec dans la trace", () => {
    const { trace } = validateOrderIntent({
      pair: "BTC-USDC",
      side: "buy",
      type: "limit",
      rule,
      price: 60000,
      quoteAmount: 150,
      freeQuote: 100,
      settlementQuote: "USDC",
    });
    expect(trace.constraintStatus).toBe("rejected");
    expect(trace.constraintCode).toBe("insufficient_balance");
    expect(trace.normalizedNotionalUsd).toBeNull();
    expect(trace.constraintMessage).toBeTruthy();
  });

  it("marque comme ajusté un ordre remonté au minimum notionnel", () => {
    const { trace } = validateOrderIntent({
      pair: "BTC-USDC",
      side: "buy",
      type: "limit",
      rule,
      price: 60000,
      quoteAmount: 4,
      freeQuote: 200,
      settlementQuote: "USDC",
    });
    expect(trace.constraintStatus).toBe("adjusted");
    expect(trace.constraintAdjustments.join(" ")).toContain("min_notional");
  });
});

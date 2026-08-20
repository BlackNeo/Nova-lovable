import { describe, expect, it, vi } from "vitest";

import { createRoutedExchangeProvider } from "./exchange-router.server";
import type { ExchangeProvider } from "./exchange";

function stub(code: "binance" | "bitpanda_fusion", overrides: Partial<ExchangeProvider> = {}): ExchangeProvider {
  return {
    code,
    label: code,
    quoteCurrency: code === "binance" ? "USDC" : "USD",
    capabilities: { trade: false, candles: true },
    executionMode: "simulation",
    liveTradingEnabled: false,
    normalizeSymbol: (pair) => pair,
    toCanonicalPair: (symbol) => symbol,
    getTicker: async () => ({ tickers: [], error: null }),
    getDepth: async () => ({ orderbook: null, error: null }),
    getCandles: async () => ({ candles: [], error: null }),
    getSymbolConstraints: async () => ({ constraints: [], error: null }),
    getFees: async () => ({ makerRate: null, takerRate: null, accountFeeRate: null, tier: null, source: "default", error: null }),
    getBalance: async () => ({ balances: [], error: null }),
    placeOrder: async () => ({ ok: false, orderId: null, status: "rejected", error: null, rejectionCode: null, adjustments: [], normalized: null }),
    cancelOrder: async () => ({ ok: false, error: null }),
    ...overrides,
  };
}

const rule = {
  pair: "BTC-USDC",
  base: "BTC",
  quote: "USDC",
  active: true,
  tickSize: 0.01,
  lotSize: 0.0001,
  minQty: 0.0001,
  maxQty: 100,
  minNotional: 10,
  pricePrecision: 2,
  quantityPrecision: 4,
};

describe("createRoutedExchangeProvider", () => {
  it("sert la donnée du primaire quand elle est exploitable", async () => {
    const primary = stub("binance", { getSymbolConstraints: async () => ({ constraints: [rule], error: null }) });
    const routed = createRoutedExchangeProvider(primary, stub("bitpanda_fusion"));
    const res = await routed.getSymbolConstraints();
    expect(res.constraints).toHaveLength(1);
    expect(routed.dataSourceTrace().constraintsSource).toBe("binance");
    expect(routed.dataSourceTrace().dataFallbackReason).toBeNull();
  });

  it("bascule sur le repli quand le primaire échoue", async () => {
    const primary = stub("binance", {
      getSymbolConstraints: async () => {
        throw new Error("binance_down");
      },
    });
    const fallback = stub("bitpanda_fusion", { getSymbolConstraints: async () => ({ constraints: [rule], error: null }) });
    const routed = createRoutedExchangeProvider(primary, fallback);
    const res = await routed.getSymbolConstraints();
    expect(res.constraints).toHaveLength(1);
    expect(routed.dataSourceTrace().constraintsSource).toBe("bitpanda_fusion");
    expect(routed.dataSourceTrace().dataFallbackReason).toContain("primary_unavailable");
  });

  it("bascule aussi sur une réponse vide du primaire", async () => {
    const fallback = stub("bitpanda_fusion", { getTicker: async () => ({ tickers: [{ pair: "BTC-USD" } as never], error: null }) });
    const routed = createRoutedExchangeProvider(stub("binance"), fallback);
    const res = await routed.getTicker();
    expect(res.tickers).toHaveLength(1);
    expect(routed.dataSourceTrace().tickerSource).toBe("bitpanda_fusion");
  });

  it("retourne une réponse vide quand les deux providers échouent", async () => {
    const routed = createRoutedExchangeProvider(stub("binance"), stub("bitpanda_fusion"));
    const res = await routed.getDepth("BTC-USDC");
    expect(res.orderbook).toBeNull();
    expect(routed.dataSourceTrace().depthSource).toBeNull();
  });

  it("ne route jamais placeOrder vers le repli", async () => {
    const placeOrder = vi.fn(async () => ({
      ok: false,
      orderId: null,
      status: "rejected" as const,
      error: null,
      rejectionCode: null,
      adjustments: [],
      normalized: null,
    }));
    const fallbackPlace = vi.fn();
    const routed = createRoutedExchangeProvider(
      stub("binance", { placeOrder }),
      stub("bitpanda_fusion", { placeOrder: fallbackPlace as never }),
    );
    await routed.placeOrder({ pair: "BTC-USDC" } as never);
    expect(placeOrder).toHaveBeenCalledTimes(1);
    expect(fallbackPlace).not.toHaveBeenCalled();
  });
});
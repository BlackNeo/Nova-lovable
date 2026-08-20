import { describe, expect, it } from "vitest";

import { capabilitiesOf, defaultFees, rejectedOrder, type ExchangeProvider } from "./exchange";
import { READ_ONLY_CAPABILITIES } from "./types";

function fakeExchange(): ExchangeProvider {
  return {
    code: "bitpanda_fusion",
    label: "Bitpanda Fusion",
    quoteCurrency: "USD",
    capabilities: READ_ONLY_CAPABILITIES,
    executionMode: "simulation",
    liveTradingEnabled: false,
    normalizeSymbol: (pair) => pair.toUpperCase(),
    toCanonicalPair: (symbol) => (symbol.includes("-") ? symbol.toUpperCase() : null),
    getTicker: async () => ({ tickers: [], error: null }),
    getDepth: async () => ({ orderbook: null, error: null }),
    getCandles: async () => ({ candles: [], error: null }),
    getSymbolConstraints: async () => ({ constraints: [], error: null }),
    getFees: async () => defaultFees(),
    getBalance: async () => ({ balances: [], error: null }),
    placeOrder: async () => rejectedOrder("Envoi d'ordre non activé.", "provider_read_only"),
    cancelOrder: async () => ({ ok: false, error: "Annulation non activée." }),
  };
}

describe("ExchangeProvider", () => {
  it("expose la surface complète attendue par la pipeline", () => {
    const exchange = fakeExchange();
    for (const method of [
      "normalizeSymbol",
      "toCanonicalPair",
      "getTicker",
      "getDepth",
      "getCandles",
      "getSymbolConstraints",
      "getFees",
      "getBalance",
      "placeOrder",
      "cancelOrder",
    ] as const) {
      expect(typeof exchange[method]).toBe("function");
    }
  });

  it("refuse l'envoi d'ordre sur un provider lecture seule", async () => {
    const result = await fakeExchange().placeOrder({ pair: "BTC-USD", side: "buy", type: "market", quantity: 1 });
    expect(result.ok).toBe(false);
    expect(result.rejectionCode).toBe("provider_read_only");
  });

  it("retombe sur le barème par défaut sans taux de compte", async () => {
    const fees = await fakeExchange().getFees();
    expect(fees.source).toBe("default");
    expect(fees.accountFeeRate).toBeNull();
  });

  it("suppose la lecture seule quand aucune capacité n'est déclarée", () => {
    expect(capabilitiesOf(undefined)).toEqual(READ_ONLY_CAPABILITIES);
    expect(capabilitiesOf({ trade: true, candles: true }).trade).toBe(true);
  });
});

import { describe, expect, it } from "vitest";

import { fromBinanceSymbol, precisionOf, resolveSettlementQuote, toBinanceSymbol } from "./types";

describe("mapping des symboles Binance", () => {
  it("convertit une paire canonique en symbole Binance USDC par défaut", () => {
    expect(toBinanceSymbol("BTC-USDC")).toBe("BTCUSDC");
    expect(toBinanceSymbol("sol/usd")).toBe("SOLUSDC");
    expect(toBinanceSymbol("BTC-USDC", "USDT")).toBe("BTCUSDT");
  });

  it("revient au format canonique BASE-USDC", () => {
    expect(fromBinanceSymbol("ETHUSDC")).toBe("ETH-USDC");
    expect(fromBinanceSymbol("ETHBTC")).toBeNull();
    expect(fromBinanceSymbol("ETHUSDT", "USDC")).toBeNull();
  });

  it("choisit USDC quand le wallet est en EUR ou USDC", () => {
    expect(resolveSettlementQuote([{ asset: "EUR", total: 120 }])).toBe("USDC");
    expect(resolveSettlementQuote([{ asset: "USDC", total: 50 }, { asset: "USDT", total: 900 }])).toBe("USDC");
    expect(resolveSettlementQuote([{ asset: "USDT", total: 900 }])).toBe("USDT");
  });

  it("déduit la précision depuis un incrément", () => {
    expect(precisionOf(0.001)).toBe(3);
    expect(precisionOf(1)).toBe(0);
  });
});

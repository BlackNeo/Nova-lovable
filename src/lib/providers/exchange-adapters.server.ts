/**
 * Adaptateurs `ExchangeProvider` — enveloppent les implémentations existantes
 * sans modifier leur comportement.
 *
 * - Bitpanda Fusion : lecture seule (`capabilities.trade = false`), le
 *   `placeOrder` du `TradingProvider` historique refuse déjà l'envoi.
 * - Binance : délégué à `BinanceExchangeProvider` (live désactivé).
 */

import type { Candle, OrderbookSnapshot, TickerSnapshot, Timeframe } from "../domain/indicators";
import type { MarketDataSource } from "./registry.server";
import { BinanceProvider } from "./binance.server";
import { BinanceExchangeProvider } from "./binance-exchange.server";
import { quoteForProvider } from "./quote";
import {
  capabilitiesOf,
  defaultFees,
  simulationGuard,
  type ExchangeFees,
  type ExchangeProvider,
  type SymbolConstraints,
} from "./exchange";
import type { PlaceOrderInput, PlaceOrderResult, ProviderBalance, TradingProvider } from "./types";
import { resolveExecutionMode, type ExecutionMode } from "../domain/execution-mode";

export interface ExchangeAdapterOptions {
  /** Mode d'exécution courant ; `simulation` par défaut. */
  executionMode?: ExecutionMode;
  environmentCode?: string | null | undefined;
  /** Activation live explicite (Binance uniquement). */
  liveTradingEnabled?: boolean;
}

/** Adaptateur générique : compose un TradingProvider et sa MarketDataSource. */
export function createExchangeProvider(
  provider: TradingProvider,
  source: MarketDataSource,
  options: ExchangeAdapterOptions = {},
): ExchangeProvider {
  const executionMode = options.executionMode ?? resolveExecutionMode(options.environmentCode);
  if (provider.code === "binance" && provider instanceof BinanceProvider) {
    return BinanceExchangeProvider.wrap(provider, {
      executionMode,
      liveTradingEnabled: options.liveTradingEnabled === true,
    });
  }
  const capabilities = capabilitiesOf(provider.capabilities);

  return {
    code: provider.code,
    label: provider.label,
    quoteCurrency: quoteForProvider(provider.code),
    capabilities,
    executionMode,
    /** Bitpanda reste en lecture seule : jamais de live. */
    liveTradingEnabled: false,

    /** Bitpanda travaille déjà en `BASE-QUOTE` : la normalisation est neutre. */
    normalizeSymbol(pair: string): string {
      return pair.toUpperCase();
    },
    toCanonicalPair(symbol: string): string | null {
      const raw = symbol.toUpperCase();
      return raw.includes("-") ? raw : null;
    },

    getTicker(pairs?: readonly string[]): Promise<{ tickers: TickerSnapshot[]; error: string | null }> {
      return source.fetchTickers(pairs);
    },
    getDepth(pair: string, topN?: number): Promise<{ orderbook: OrderbookSnapshot | null; error: string | null }> {
      return source.fetchOrderbook(pair, topN);
    },
    getCandles(pair: string, timeframe: Timeframe, limit: number): Promise<{ candles: Candle[]; error: string | null }> {
      return source.fetchCandles(pair, timeframe, limit);
    },

    async getSymbolConstraints(pair?: string): Promise<{ constraints: SymbolConstraints[]; error: string | null }> {
      try {
        const rules = await provider.getExchangeRules();
        if (!pair) return { constraints: rules, error: null };
        const target = pair.trim().toUpperCase();
        return { constraints: rules.filter((rule) => rule.pair.toUpperCase() === target), error: null };
      } catch (error) {
        return { constraints: [], error: error instanceof Error ? error.message : "Contraintes provider indisponibles." };
      }
    },

    async getFees(): Promise<ExchangeFees> {
      const { feeRate, tier, error } = await source.fetchAccountFeeModel();
      if (feeRate === null || !(feeRate > 0)) return defaultFees(error);
      return { makerRate: feeRate, takerRate: feeRate, accountFeeRate: feeRate, tier, source: "account", error };
    },

    async getBalance(): Promise<{ balances: ProviderBalance[]; error: string | null }> {
      try {
        return { balances: await provider.syncBalances(), error: null };
      } catch (error) {
        return { balances: [], error: error instanceof Error ? error.message : "Soldes provider indisponibles." };
      }
    },

    /**
     * Garde-fou explicite : en simulation aucun ordre ne part, même si le
     * provider concret l'accepterait. Sinon comportement inchangé.
     */
    placeOrder(input: PlaceOrderInput): Promise<PlaceOrderResult> {
      const guarded = simulationGuard(executionMode, input.pair);
      if (guarded) return Promise.resolve(guarded);
      return provider.placeOrder(input);
    },
    cancelOrder(pair: string, orderId: string): Promise<{ ok: boolean; error: string | null }> {
      if (executionMode !== "live") {
        return Promise.resolve({ ok: false, error: "Mode simulation : annulation d'ordre réel désactivée." });
      }
      return provider.cancelOrder(pair, orderId);
    },
  };
}

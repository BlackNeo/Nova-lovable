/**
 * Routeur `ExchangeProvider` primary → fallback.
 *
 * Objectif : permettre au prétrade de consommer les données d'un exchange
 * (Binance) tout en gardant un repli propre sur le provider historique
 * (Bitpanda Fusion) quand la donnée manque ou que l'appel échoue.
 *
 * Règles de préservation :
 * - `placeOrder` / `cancelOrder` ne sont JAMAIS routés : ils restent délégués
 *   au provider primaire, avec ses verrous existants (simulationGuard +
 *   liveTradingEnabled). Aucun ordre supplémentaire ne peut partir.
 * - Trace strictement additive via `dataSourceTrace()`.
 */

import type { Candle, OrderbookSnapshot, TickerSnapshot, Timeframe } from "../domain/indicators";
import type { ExchangeFees, ExchangeProvider, SymbolConstraints } from "./exchange";
import type { PlaceOrderInput, PlaceOrderResult, ProviderBalance } from "./types";

/** Capacités de lecture routables. */
export type RoutedCapability = "ticker" | "depth" | "candles" | "fees" | "constraints" | "balance";

export interface DataSourceTrace {
  primaryCode: string;
  fallbackCode: string;
  /** Provider ayant réellement servi la dernière donnée exploitable. */
  dataProviderUsed: string | null;
  tickerSource: string | null;
  depthSource: string | null;
  candlesSource: string | null;
  feesSource: string | null;
  constraintsSource: string | null;
  /** Motif du dernier repli observé (null si aucun). */
  dataFallbackReason: string | null;
}

export interface RoutedExchangeProvider extends ExchangeProvider {
  /** Trace additive : quel exchange a servi quelle donnée. */
  dataSourceTrace(): DataSourceTrace;
}

/** Un provider de repli est-il exploitable ? (codes distincts uniquement) */
function shouldRoute(primary: ExchangeProvider, fallback: ExchangeProvider | null): fallback is ExchangeProvider {
  return fallback !== null && fallback.code !== primary.code;
}

/**
 * Enveloppe `primary` et bascule sur `fallback` quand la lecture échoue ou
 * revient vide. Si les deux providers sont identiques (ou fallback absent),
 * le primaire est renvoyé tel quel : zéro changement de comportement.
 */
export function createRoutedExchangeProvider(
  primary: ExchangeProvider,
  fallback: ExchangeProvider | null,
): RoutedExchangeProvider {
  const state: DataSourceTrace = {
    primaryCode: primary.code,
    fallbackCode: shouldRoute(primary, fallback) ? fallback.code : primary.code,
    dataProviderUsed: null,
    tickerSource: null,
    depthSource: null,
    candlesSource: null,
    feesSource: null,
    constraintsSource: null,
    dataFallbackReason: null,
  };

  const routing = shouldRoute(primary, fallback);

  function mark(capability: RoutedCapability, code: string | null, reason: string | null): void {
    state.dataProviderUsed = code;
    if (reason) state.dataFallbackReason = reason;
    if (capability === "ticker") state.tickerSource = code;
    if (capability === "depth") state.depthSource = code;
    if (capability === "candles") state.candlesSource = code;
    if (capability === "fees") state.feesSource = code;
    if (capability === "constraints") state.constraintsSource = code;
  }

  /**
   * Exécute la lecture sur le primaire puis, si le résultat n'est pas
   * exploitable, sur le repli. Aucune exception ne remonte au moteur.
   */
  async function route<T>(
    capability: RoutedCapability,
    call: (provider: ExchangeProvider) => Promise<T>,
    usable: (value: T) => boolean,
    empty: (error: string | null) => T,
  ): Promise<T> {
    let firstError: string | null = null;
    try {
      const value = await call(primary);
      if (usable(value)) {
        mark(capability, primary.code, null);
        return value;
      }
      firstError = `${primary.code}_empty_response`;
    } catch (error) {
      firstError = error instanceof Error ? error.message : `${primary.code}_unavailable`;
    }

    if (!routing || !fallback) {
      mark(capability, null, firstError);
      return empty(firstError);
    }

    try {
      const value = await call(fallback);
      if (usable(value)) {
        mark(capability, fallback.code, `primary_unavailable:${firstError ?? "unknown"}`);
        return value;
      }
      mark(capability, null, `fallback_empty:${firstError ?? "unknown"}`);
      return empty(firstError);
    } catch (error) {
      const second = error instanceof Error ? error.message : `${fallback.code}_unavailable`;
      mark(capability, null, `${firstError ?? "unknown"} | ${second}`);
      return empty(`${firstError ?? "unknown"} | ${second}`);
    }
  }

  const routed: RoutedExchangeProvider = {
    code: primary.code,
    label: primary.label,
    quoteCurrency: primary.quoteCurrency,
    capabilities: primary.capabilities,
    executionMode: primary.executionMode,
    liveTradingEnabled: primary.liveTradingEnabled,

    normalizeSymbol: (pair) => primary.normalizeSymbol(pair),
    toCanonicalPair: (symbol) => primary.toCanonicalPair(symbol),

    getTicker: (pairs) =>
      route<{ tickers: TickerSnapshot[]; error: string | null }>(
        "ticker",
        (p) => p.getTicker(pairs),
        (v) => v.tickers.length > 0,
        (error) => ({ tickers: [], error }),
      ),

    getDepth: (pair, topN) =>
      route<{ orderbook: OrderbookSnapshot | null; error: string | null }>(
        "depth",
        (p) => p.getDepth(pair, topN),
        (v) => v.orderbook !== null,
        (error) => ({ orderbook: null, error }),
      ),

    getCandles: (pair, timeframe, limit) =>
      route<{ candles: Candle[]; error: string | null }>(
        "candles",
        (p) => p.getCandles(pair, timeframe, limit),
        (v) => v.candles.length > 0,
        (error) => ({ candles: [], error }),
      ),

    getSymbolConstraints: (pair) =>
      route<{ constraints: SymbolConstraints[]; error: string | null }>(
        "constraints",
        (p) => p.getSymbolConstraints(pair),
        (v) => v.constraints.length > 0,
        (error) => ({ constraints: [], error }),
      ),

    getFees: () =>
      route<ExchangeFees>(
        "fees",
        (p) => p.getFees(),
        (v) => v.source === "account" && (v.takerRate ?? 0) > 0,
        (error) => ({
          makerRate: null,
          takerRate: null,
          accountFeeRate: null,
          tier: null,
          source: "default",
          error,
        }),
      ),

    getBalance: (): Promise<{ balances: ProviderBalance[]; error: string | null }> =>
      // Les soldes restent la responsabilité du provider primaire (réconciliation).
      primary.getBalance(),

    // Ordres : jamais routés, verrous du provider primaire conservés.
    placeOrder: (input: PlaceOrderInput): Promise<PlaceOrderResult> => primary.placeOrder(input),
    cancelOrder: (pair: string, orderId: string) => primary.cancelOrder(pair, orderId),

    dataSourceTrace: () => ({ ...state }),
  };

  return routed;
}

/** Lecture défensive de la trace d'un exchange éventuellement non routé. */
export function dataSourceTraceOf(exchange: ExchangeProvider): DataSourceTrace {
  const candidate = exchange as Partial<RoutedExchangeProvider>;
  if (typeof candidate.dataSourceTrace === "function") return candidate.dataSourceTrace();
  return {
    primaryCode: exchange.code,
    fallbackCode: exchange.code,
    dataProviderUsed: exchange.code,
    tickerSource: exchange.code,
    depthSource: exchange.code,
    candlesSource: exchange.code,
    feesSource: exchange.code,
    constraintsSource: exchange.code,
    dataFallbackReason: null,
  };
}
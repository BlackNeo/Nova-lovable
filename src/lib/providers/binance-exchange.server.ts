/**
 * Squelette `BinanceExchangeProvider` — NON branché en live.
 *
 * Il enveloppe le `BinanceProvider` existant pour la partie lecture
 * (ticker, profondeur, bougies, contraintes, frais, soldes) et laisse
 * `placeOrder` / `cancelOrder` fermés derrière un flag explicite
 * `liveTradingEnabled` (false par défaut). Aucune activation live ici.
 */

import type { Candle, OrderbookSnapshot, TickerSnapshot, Timeframe } from "../domain/indicators";
import { BinanceProvider, BINANCE_DEFAULT_BASE_URL } from "./binance.server";
import { fromBinanceSymbol, toBinanceSymbol, type PlaceOrderInput, type PlaceOrderResult, type ProviderBalance } from "./types";
import { PROVIDER_LABELS } from "./types";
import { quoteForProvider } from "./quote";
import { defaultFees, rejectedOrder, type ExchangeFees, type ExchangeProvider, type SymbolConstraints } from "./exchange";
import { simulationGuard } from "./exchange";
import { resolveExecutionMode, type ExecutionMode } from "../domain/execution-mode";
import { constraintsFor } from "../domain/binance-rules";

export const BINANCE_LIVE_DISABLED_CODE = "binance_live_disabled";

export interface BinanceExchangeOptions {
  /** Tant que ce flag est false, aucun ordre n'est transmis à Binance. */
  liveTradingEnabled?: boolean;
  /**
   * Mode d'exécution courant. `simulation` par défaut : le live exige les
   * DEUX conditions (`executionMode === "live"` ET `liveTradingEnabled`).
   */
  executionMode?: ExecutionMode;
  /** Code d'environnement, utilisé si `executionMode` n'est pas fourni. */
  environmentCode?: string | null | undefined;
}

export class BinanceExchangeProvider implements ExchangeProvider {
  readonly code = "binance" as const;
  readonly label = PROVIDER_LABELS.binance;
  readonly quoteCurrency = quoteForProvider("binance");
  /** `trade: false` tant que le live n'est pas explicitement activé. */
  readonly capabilities: { trade: boolean; candles: boolean };
  readonly executionMode: ExecutionMode;
  readonly liveTradingEnabled: boolean;

  private constructor(
    private readonly inner: BinanceProvider,
    liveTradingEnabled: boolean,
    executionMode: ExecutionMode,
  ) {
    this.liveTradingEnabled = liveTradingEnabled;
    this.executionMode = executionMode;
    // La capacité de trade exige les deux verrous ouverts.
    this.capabilities = { trade: liveTradingEnabled && executionMode === "live", candles: true };
  }

  static async create(baseUrl?: string, options: BinanceExchangeOptions = {}): Promise<BinanceExchangeProvider> {
    const inner = await BinanceProvider.create(baseUrl || BINANCE_DEFAULT_BASE_URL);
    return new BinanceExchangeProvider(inner, options.liveTradingEnabled === true, modeOf(options));
  }

  /** Réutilise un `BinanceProvider` déjà résolu (registre). */
  static wrap(inner: BinanceProvider, options: BinanceExchangeOptions = {}): BinanceExchangeProvider {
    return new BinanceExchangeProvider(inner, options.liveTradingEnabled === true, modeOf(options));
  }

  normalizeSymbol(pair: string): string {
    return toBinanceSymbol(pair);
  }

  toCanonicalPair(symbol: string): string | null {
    return fromBinanceSymbol(symbol);
  }

  getTicker(pairs?: readonly string[]): Promise<{ tickers: TickerSnapshot[]; error: string | null }> {
    return this.inner.fetchTickers(pairs);
  }

  getDepth(pair: string, topN?: number): Promise<{ orderbook: OrderbookSnapshot | null; error: string | null }> {
    return this.inner.fetchOrderbook(pair, topN);
  }

  getCandles(pair: string, timeframe: Timeframe, limit: number): Promise<{ candles: Candle[]; error: string | null }> {
    return this.inner.fetchCandles(pair, timeframe, limit);
  }

  async getSymbolConstraints(pair?: string): Promise<{ constraints: SymbolConstraints[]; error: string | null }> {
    try {
      const rules = await this.inner.getExchangeRules();
      if (!pair) return { constraints: rules, error: null };
      const one = constraintsFor(rules, pair);
      return { constraints: one ? [one] : [], error: null };
    } catch (error) {
      return { constraints: [], error: error instanceof Error ? error.message : "Contraintes Binance indisponibles." };
    }
  }

  async getFees(): Promise<ExchangeFees> {
    const { feeRate, tier, error } = await this.inner.fetchAccountFeeModel();
    // Slippage estimé Binance Spot : carnet profond, impact plus faible.
    const slippage = { basePct: 0.012, depthImpactFactor: 0.3, minPct: 0.005, maxPct: 0.25 };
    if (feeRate === null || !(feeRate > 0)) return { ...defaultFees(error), slippage };
    return { makerRate: feeRate, takerRate: feeRate, accountFeeRate: feeRate, tier, source: "account", error, slippage };
  }

  async getBalance(): Promise<{ balances: ProviderBalance[]; error: string | null }> {
    try {
      return { balances: await this.inner.syncBalances(), error: null };
    } catch (error) {
      return { balances: [], error: error instanceof Error ? error.message : "Soldes Binance indisponibles." };
    }
  }

  async placeOrder(input: PlaceOrderInput): Promise<PlaceOrderResult> {
    // Verrou 1 : mode d'exécution courant (environnement).
    const guarded = simulationGuard(this.executionMode, input.pair);
    if (guarded) return guarded;
    // Verrou 2 : activation live explicite du provider Binance.
    if (!this.liveTradingEnabled) {
      return rejectedOrder(
        `Envoi d'ordre Binance désactivé (mode simulation) pour ${input.pair}.`,
        BINANCE_LIVE_DISABLED_CODE,
      );
    }
    return this.inner.placeOrder(input);
  }

  async cancelOrder(pair: string, orderId: string): Promise<{ ok: boolean; error: string | null }> {
    if (this.executionMode !== "live" || !this.liveTradingEnabled) {
      return { ok: false, error: "Annulation Binance désactivée tant que le live n'est pas activé." };
    }
    return this.inner.cancelOrder(pair, orderId);
  }
}

function modeOf(options: BinanceExchangeOptions): ExecutionMode {
  return options.executionMode ?? resolveExecutionMode(options.environmentCode);
}

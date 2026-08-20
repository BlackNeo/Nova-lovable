/**
 * Contrat unique `ExchangeProvider` — abstraction de l'exchange pour la
 * pipeline métier (detection -> pretrade -> Copilot blocks -> simulation).
 *
 * Module PUR : aucun accès réseau, aucun secret, aucune dépendance serveur.
 * Les implémentations concrètes vivent dans `exchange-adapters.server.ts`
 * (Bitpanda Fusion, lecture seule) et `binance-exchange.server.ts` (squelette
 * Binance, envoi d'ordre désactivé tant que le live n'est pas explicitement
 * autorisé).
 *
 * Règle de préservation : ce contrat est ADDITIF. `MarketDataSource` et
 * `TradingProvider` restent en place et continuent de fonctionner.
 */

import type { Candle, OrderbookSnapshot, TickerSnapshot, Timeframe } from "../domain/indicators";
import type {
  ExchangeRule,
  PlaceOrderInput,
  PlaceOrderResult,
  ProviderBalance,
  ProviderCapabilities,
  ProviderCode,
} from "./types";
import { READ_ONLY_CAPABILITIES } from "./types";
import type { ExecutionMode } from "../domain/execution-mode";
import { SIMULATION_GUARD_CODE, isSimulated } from "../domain/execution-mode";

/**
 * Contraintes de symbole exposées au sizing et au pretrade.
 * Forme strictement identique à `ExchangeRule` (aucun champ renommé).
 */
export type SymbolConstraints = ExchangeRule;

/** Barème de frais normalisé, indépendant du provider. */
export interface ExchangeFees {
  makerRate: number | null;
  takerRate: number | null;
  /** Taux réellement rattaché au compte (null si indisponible). */
  accountFeeRate: number | null;
  tier: string | null;
  source: "account" | "default";
  error: string | null;
  /**
   * Métadonnées de slippage estimé publiées par l'exchange (additif, optionnel).
   * Absentes → les défauts de `domain/exchange-costs` s'appliquent.
   */
  slippage?: { basePct?: number; depthImpactFactor?: number; minPct?: number; maxPct?: number } | null;
}

export interface ExchangeProvider {
  readonly code: ProviderCode;
  readonly label: string;
  /** Devise de règlement canonique du provider (voir `quote.ts`). */
  readonly quoteCurrency: string;
  readonly capabilities: ProviderCapabilities;
  /**
   * Mode d'exécution du provider (additif). `simulation` par défaut :
   * aucun ordre ne peut être transmis à l'exchange.
   */
  readonly executionMode: ExecutionMode;
  /** Reflet du verrou live du provider concret (Binance). */
  readonly liveTradingEnabled: boolean;

  /** `BTC-USD` -> format natif du provider (`BTCUSDC` chez Binance). */
  normalizeSymbol(pair: string): string;
  /** Format natif -> paire canonique interne (`BTC-USDC`), null si hors univers. */
  toCanonicalPair(symbol: string): string | null;

  getTicker(pairs?: readonly string[]): Promise<{ tickers: TickerSnapshot[]; error: string | null }>;
  getDepth(pair: string, topN?: number): Promise<{ orderbook: OrderbookSnapshot | null; error: string | null }>;
  getCandles(pair: string, timeframe: Timeframe, limit: number): Promise<{ candles: Candle[]; error: string | null }>;
  /** Contraintes de symboles ; `pair` filtre sur une seule paire canonique. */
  getSymbolConstraints(pair?: string): Promise<{ constraints: SymbolConstraints[]; error: string | null }>;
  getFees(): Promise<ExchangeFees>;
  /** Contrôles de risque : soldes normalisés en devise de règlement. */
  getBalance(): Promise<{ balances: ProviderBalance[]; error: string | null }>;
  placeOrder(input: PlaceOrderInput): Promise<PlaceOrderResult>;
  cancelOrder(pair: string, orderId: string): Promise<{ ok: boolean; error: string | null }>;
}

/** Capacités effectives : absence de déclaration = lecture seule. */
export function capabilitiesOf(capabilities?: ProviderCapabilities): ProviderCapabilities {
  return capabilities ?? READ_ONLY_CAPABILITIES;
}

/** Rejet normalisé quand l'envoi d'ordre n'est pas autorisé sur ce provider. */
export function rejectedOrder(reason: string, rejectionCode: string): PlaceOrderResult {
  return { ok: false, orderId: null, status: "rejected", error: reason, rejectionCode, adjustments: [], normalized: null };
}

/** Barème par défaut quand le compte n'expose aucun taux exploitable. */
export function defaultFees(error: string | null = null): ExchangeFees {
  return { makerRate: null, takerRate: null, accountFeeRate: null, tier: null, source: "default", error };
}

/**
 * Garde-fou universel : en mode simulation, AUCUN ordre ne part, quel que
 * soit le provider. Retourne `null` quand l'envoi est autorisé.
 */
export function simulationGuard(mode: ExecutionMode, pair: string): PlaceOrderResult | null {
  if (!isSimulated(mode)) return null;
  return rejectedOrder(
    `Mode simulation : aucun ordre réel envoyé pour ${pair}.`,
    SIMULATION_GUARD_CODE,
  );
}

/**
 * Abstraction provider de trading.
 * Aucun module métier ne parle directement à une API d'échange :
 * tout passe par cette interface puis par le store canonique unique.
 */

export type ProviderCode = "bitpanda_fusion" | "binance";

export const PROVIDER_LABELS: Record<ProviderCode, string> = {
  bitpanda_fusion: "Bitpanda Fusion",
  binance: "Binance",
};

export const QUOTE_CURRENCY = "USDC";

/**
 * Devise de règlement réellement utilisée chez le provider.
 * Le solde disponible dicte le choix : si le wallet est en EUR/USDC,
 * la devise canonique de trading devient USDC (aucune dépendance USDT).
 */
export type SettlementQuote = "USDC" | "USDT";
export const DEFAULT_SETTLEMENT_QUOTE: SettlementQuote = "USDC";

/** Actifs considérés comme du cash convertible 1:1 vers la devise de règlement. */
export const CASH_ASSETS = ["USDC", "USDT", "BUSD", "USD", "EUR"];

export interface ProviderBalance {
  asset: string;
  free: number;
  locked: number;
  total: number;
  valuationUsd: number;
}

export type OrderSide = "buy" | "sell";
export type OrderType = "market" | "limit";

export interface ProviderOrder {
  id: string;
  clientOrderId: string | null;
  pair: string;
  side: OrderSide;
  type: OrderType;
  status: string;
  price: number;
  quantity: number;
  filledQuantity: number;
  notionalUsd: number;
  createdAt: string;
}

export interface ProviderPosition {
  pair: string;
  direction: "long" | "short";
  quantity: number;
  entryPrice: number;
  markPrice: number;
  notionalUsd: number;
  unrealizedPnlUsd: number;
}

/** Contraintes de marché exposées à l'UI et au sizing. */
export interface ExchangeRule {
  pair: string;
  base: string;
  quote: string;
  active: boolean;
  tickSize: number;
  lotSize: number;
  minQty: number;
  maxQty: number;
  minNotional: number;
  pricePrecision: number;
  quantityPrecision: number;
}

export interface PlaceOrderInput {
  pair: string;
  side: OrderSide;
  type: OrderType;
  /** Quantité en actif de base (ignorée si quoteAmount est fourni). */
  quantity: number;
  /** Notionnel cible exprimé dans la devise de règlement (USDC). */
  quoteAmount?: number;
  /** Autorise quoteOrderQty pour un achat au marché. */
  allowQuoteOrderQty?: boolean;
  price?: number;
  clientOrderId?: string;
}

export interface PlaceOrderResult {
  ok: boolean;
  orderId: string | null;
  status: string;
  error: string | null;
  /** Code machine du rejet : min_notional, lot_size, tick_size, … */
  rejectionCode?: string | null;
  /** Adaptations automatiques appliquées avant envoi. */
  adjustments?: string[];
  /** Ordre réellement transmis après normalisation. */
  normalized?: { price: number | null; quantity: number | null; quoteOrderQty: number | null; notional: number } | null;
}

export interface ProviderConnectionState {
  connected: boolean;
  mode: "read" | "read_trade";
  latencyMs: number;
  error: string | null;
}

/** Capacités déclarées par un provider (additif, repli lecture seule). */
export interface ProviderCapabilities {
  /** Le provider peut transmettre et annuler des ordres. */
  trade: boolean;
  /** Le provider expose des bougies exploitables par le moteur. */
  candles: boolean;
}

export const READ_ONLY_CAPABILITIES: ProviderCapabilities = { trade: false, candles: true };

/** Contrat minimal commun à tous les providers de trading. */
export interface TradingProvider {
  readonly code: ProviderCode;
  readonly label: string;
  /** Optionnel : absent = lecture seule supposée. */
  readonly capabilities?: ProviderCapabilities;
  connect(): Promise<ProviderConnectionState>;
  disconnect(): Promise<void>;
  syncBalances(): Promise<ProviderBalance[]>;
  syncOrders(): Promise<ProviderOrder[]>;
  syncPositions(): Promise<ProviderPosition[]>;
  getExchangeRules(): Promise<ExchangeRule[]>;
  placeOrder(input: PlaceOrderInput): Promise<PlaceOrderResult>;
  cancelOrder(pair: string, orderId: string): Promise<{ ok: boolean; error: string | null }>;
  /** Devise de règlement effective (USDC par défaut côté Binance). */
  settlementQuote?(): Promise<string>;
}

/** Nombre de décimales déduit d'un incrément (0.001 -> 3). */
export function precisionOf(increment: number): number {
  if (!Number.isFinite(increment) || increment <= 0) return 8;
  const text = increment.toFixed(12).replace(/0+$/, "");
  const decimals = text.split(".")[1] ?? "";
  return decimals.length;
}

/** BTC-USDC -> BTCUSDC (la devise de règlement pilote le suffixe Binance). */
export function toBinanceSymbol(pair: string, quote: SettlementQuote = DEFAULT_SETTLEMENT_QUOTE): string {
  const base = pair.toUpperCase().split(/[-/_]/)[0] ?? pair.toUpperCase();
  return `${base}${quote}`;
}

/**
 * BTCUSDC -> BTC-USDC (label interne inchangé).
 * Quand une devise de règlement est fournie, seules ses paires sont acceptées.
 */
export function fromBinanceSymbol(symbol: string, quote?: SettlementQuote): string | null {
  const raw = symbol.toUpperCase();
  const quotes = quote ? [quote] : ["USDC", "USDT", "USD"];
  for (const q of quotes) {
    if (raw.endsWith(q) && raw.length > q.length) {
      return `${raw.slice(0, raw.length - q.length)}-${QUOTE_CURRENCY}`;
    }
  }
  return null;
}

/**
 * Choix de la devise de règlement à partir des soldes du wallet Spot.
 * EUR seul -> USDC (conversion la plus simple). USDT n'est retenu que
 * s'il est la seule liquidité disponible.
 */
export function resolveSettlementQuote(balances: { asset: string; total: number }[]): SettlementQuote {
  const amount = (asset: string) => balances.find((b) => b.asset.toUpperCase() === asset)?.total ?? 0;
  if (amount("USDC") > 0) return "USDC";
  if (amount("EUR") > 0) return "USDC";
  if (amount("USDT") > 0) return "USDT";
  return DEFAULT_SETTLEMENT_QUOTE;
}
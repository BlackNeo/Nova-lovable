/**
 * Moteur d'indicateurs — mathématiques pures, sans dépendance réseau.
 * Utilisé côté backend (cache d'indicateurs) ET côté page courbes :
 * une seule implémentation, donc une seule vérité.
 */

export type Timeframe = "1m" | "5m" | "15m" | "1h";

export const CHART_TIMEFRAMES: Timeframe[] = ["1m", "5m", "15m", "1h"];

export const STRATEGY_TIMEFRAMES = {
  execution: "5m" as Timeframe,
  trend: "15m" as Timeframe,
  higherTrend: "1h" as Timeframe,
};

export const DEFAULT_LOOKBACK: Record<Timeframe, number> = {
  "1m": 300,
  "5m": 300,
  "15m": 250,
  "1h": 200,
};

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
};

export const CANDLES_TTL_MS: Record<Timeframe, number> = {
  "1m": 20_000,
  "5m": 30_000,
  "15m": 60_000,
  "1h": 180_000,
};

export const PAIRS_TTL_MS = 600_000;
export const TICKERS_TTL_MS = 15_000;
export const ORDERBOOK_TTL_MS = 5_000;

export interface Candle {
  t: number; // timestamp ms (ouverture)
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface TickerSnapshot {
  pair: string;
  lastPrice: number;
  priceChange24h: number;
  volume24h: number;
  high24h: number;
  low24h: number;
  fetchedAt: string;
}

export interface OrderbookSnapshot {
  pair: string;
  bestBid: number;
  bestAsk: number;
  spreadAbsolute: number;
  spreadPercent: number;
  bidDepthTopN: number;
  askDepthTopN: number;
  imbalanceRatio: number;
  fetchedAt: string;
}

export interface PairConstraints {
  pair: string;
  baseAsset: string;
  quoteAsset: string;
  active: boolean;
  tickSize: number;
  sizeIncrement: number;
  amountIncrement: number;
  minOrderAmount: number;
  maxOrderAmount: number;
}

export interface IndicatorSet {
  ema9_5m: number;
  ema21_5m: number;
  ema9_15m: number;
  ema21_15m: number;
  ema50_1h: number;
  ema200_1h: number;
  rsi14_5m: number;
  rsi14_15m: number;
  atr14_5m: number;
  atr14_15m: number;
  vwap_session: number;
  volumeSma20_5m: number;
  currentVolumeFactor: number;
  recentRangePercent: number;
  structureScore: number;
  trendSlope5m: number;
  trendSlope15m: number;
  trendSlope1h: number;
  lastPrice: number;
  bestBid: number;
  bestAsk: number;
  spreadPercent: number;
  orderbookImbalance: number;
  lastCandleAt: string | null;
}

export type TrendBias = "bullish" | "bearish" | "neutral";

export interface MarketConstants {
  tickSize: number;
  sizeIncrement: number;
  amountIncrement: number;
  minOrderAmount: number;
  maxOrderAmount: number;
  currentSpreadPercent: number;
  estimatedSlippageRate: number;
  currentAtr5mPercent: number;
  currentAtr15mPercent: number;
  volumeFactor5m: number;
  marketStructureScore: number;
  trendBias5m: TrendBias;
  trendBias15m: TrendBias;
  trendBias1h: TrendBias;
}

/* ------------------------------------------------------------ primitives */

export function ema(values: number[], length: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (length + 1);
  let acc = values[0]!;
  for (let i = 1; i < values.length; i += 1) acc = values[i]! * k + acc * (1 - k);
  return acc;
}

export function sma(values: number[], length: number): number {
  if (values.length === 0) return 0;
  const slice = values.slice(-length);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

export function rsi(values: number[], length = 14): number {
  if (values.length <= length) return 50;
  let gain = 0;
  let loss = 0;
  for (let i = values.length - length; i < values.length; i += 1) {
    const delta = values[i]! - values[i - 1]!;
    if (delta >= 0) gain += delta;
    else loss -= delta;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  const rs = gain / loss;
  return 100 - 100 / (1 + rs);
}

export function atr(candles: Candle[], length = 14): number {
  if (candles.length < 2) return 0;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const prev = candles[i - 1]!;
    const cur = candles[i]!;
    trs.push(Math.max(cur.h - cur.l, Math.abs(cur.h - prev.c), Math.abs(cur.l - prev.c)));
  }
  return sma(trs, length);
}

/** Pente normalisée en % sur la fenêtre (régression simple début/fin lissée). */
export function slopePercent(candles: Candle[], window = 20): number {
  if (candles.length < 2) return 0;
  const slice = candles.slice(-window);
  const first = slice[0]!.c;
  const last = slice[slice.length - 1]!.c;
  if (first <= 0) return 0;
  return ((last - first) / first) * 100;
}

export function vwap(candles: Candle[], window = 96): number {
  const slice = candles.slice(-window);
  let pv = 0;
  let vol = 0;
  for (const c of slice) {
    const typical = (c.h + c.l + c.c) / 3;
    pv += typical * (c.v || 1);
    vol += c.v || 1;
  }
  return vol > 0 ? pv / vol : (slice[slice.length - 1]?.c ?? 0);
}

/** Score de structure 0..1 : régularité des plus hauts/bas + position dans le range. */
export function structureScore(candles: Candle[], window = 30): number {
  const slice = candles.slice(-window);
  if (slice.length < 5) return 0.5;
  let higherHighs = 0;
  let higherLows = 0;
  for (let i = 1; i < slice.length; i += 1) {
    if (slice[i]!.h >= slice[i - 1]!.h) higherHighs += 1;
    if (slice[i]!.l >= slice[i - 1]!.l) higherLows += 1;
  }
  const ratio = (higherHighs + higherLows) / (2 * (slice.length - 1));
  const high = Math.max(...slice.map((c) => c.h));
  const low = Math.min(...slice.map((c) => c.l));
  const last = slice[slice.length - 1]!.c;
  const position = high > low ? (last - low) / (high - low) : 0.5;
  return Number(Math.min(1, Math.max(0, ratio * 0.6 + position * 0.4)).toFixed(4));
}

export function rangePercent(candles: Candle[], window = 30): number {
  const slice = candles.slice(-window);
  if (slice.length === 0) return 0;
  const high = Math.max(...slice.map((c) => c.h));
  const low = Math.min(...slice.map((c) => c.l));
  return low > 0 ? ((high - low) / low) * 100 : 0;
}

/* ----------------------------------------------------------- aggregation */

export interface IndicatorInput {
  candles: Partial<Record<Timeframe, Candle[]>>;
  ticker: TickerSnapshot | null;
  orderbook: OrderbookSnapshot | null;
}

export function computeIndicators(input: IndicatorInput): IndicatorSet {
  const c1m = input.candles["1m"] ?? [];
  const c5m = input.candles["5m"] ?? [];
  const c15m = input.candles["15m"] ?? [];
  const c1h = input.candles["1h"] ?? [];

  const closes5 = c5m.map((c) => c.c);
  const closes15 = c15m.map((c) => c.c);
  const closes1h = c1h.map((c) => c.c);
  const volumes5 = c5m.map((c) => c.v);

  const lastCandle = c5m[c5m.length - 1] ?? c1m[c1m.length - 1] ?? null;
  const lastPrice = input.ticker?.lastPrice || lastCandle?.c || 0;
  const volumeSma20 = sma(volumes5, 20);
  const currentVolume = volumes5[volumes5.length - 1] ?? 0;

  return {
    ema9_5m: ema(closes5, 9),
    ema21_5m: ema(closes5, 21),
    ema9_15m: ema(closes15, 9),
    ema21_15m: ema(closes15, 21),
    ema50_1h: ema(closes1h, 50),
    ema200_1h: ema(closes1h, 200),
    rsi14_5m: rsi(closes5, 14),
    rsi14_15m: rsi(closes15, 14),
    atr14_5m: atr(c5m, 14),
    atr14_15m: atr(c15m, 14),
    vwap_session: vwap(c5m, 96),
    volumeSma20_5m: volumeSma20,
    currentVolumeFactor: volumeSma20 > 0 ? Number((currentVolume / volumeSma20).toFixed(4)) : 0,
    recentRangePercent: Number(rangePercent(c5m, 30).toFixed(4)),
    structureScore: structureScore(c5m, 30),
    trendSlope5m: Number(slopePercent(c5m, 20).toFixed(4)),
    trendSlope15m: Number(slopePercent(c15m, 20).toFixed(4)),
    trendSlope1h: Number(slopePercent(c1h, 20).toFixed(4)),
    lastPrice,
    bestBid: input.orderbook?.bestBid ?? 0,
    bestAsk: input.orderbook?.bestAsk ?? 0,
    spreadPercent: input.orderbook?.spreadPercent ?? 0,
    orderbookImbalance: input.orderbook?.imbalanceRatio ?? 0,
    lastCandleAt: lastCandle ? new Date(lastCandle.t).toISOString() : null,
  };
}

export function atrPercent(atrValue: number, price: number): number {
  return price > 0 ? Number(((atrValue / price) * 100).toFixed(4)) : 0;
}

export function deriveTrendBias(indicators: IndicatorSet, timeframe: "5m" | "15m" | "1h"): TrendBias {
  if (timeframe === "5m") {
    if (indicators.ema9_5m > indicators.ema21_5m && indicators.trendSlope5m > 0) return "bullish";
    if (indicators.ema9_5m < indicators.ema21_5m && indicators.trendSlope5m < 0) return "bearish";
    return "neutral";
  }
  if (timeframe === "15m") {
    if (indicators.ema9_15m > indicators.ema21_15m && indicators.trendSlope15m > 0) return "bullish";
    if (indicators.ema9_15m < indicators.ema21_15m && indicators.trendSlope15m < 0) return "bearish";
    return "neutral";
  }
  if (indicators.ema50_1h > indicators.ema200_1h && indicators.trendSlope1h > 0) return "bullish";
  if (indicators.ema50_1h < indicators.ema200_1h && indicators.trendSlope1h < 0) return "bearish";
  return "neutral";
}

/** Slippage estimé depuis la profondeur réelle du carnet. */
export function estimateSlippageFromOrderbook(orderbook: OrderbookSnapshot | null, fallback: number): number {
  if (!orderbook || orderbook.bestAsk <= 0) return fallback;
  const depth = orderbook.bidDepthTopN + orderbook.askDepthTopN;
  const halfSpread = orderbook.spreadPercent / 200;
  const depthPenalty = depth > 0 ? Math.min(0.003, 500 / (depth * orderbook.bestAsk + 1)) : fallback;
  return Number(Math.max(halfSpread + depthPenalty, fallback / 2).toFixed(6));
}

export function deriveMarketConstants(params: {
  indicators: IndicatorSet;
  constraints: PairConstraints | null;
  orderbook: OrderbookSnapshot | null;
  fallbackSlippage: number;
}): MarketConstants {
  const { indicators, constraints, orderbook } = params;
  return {
    tickSize: constraints?.tickSize ?? 0.01,
    sizeIncrement: constraints?.sizeIncrement ?? 0.0001,
    amountIncrement: constraints?.amountIncrement ?? 0.0001,
    minOrderAmount: constraints?.minOrderAmount ?? 10,
    maxOrderAmount: constraints?.maxOrderAmount ?? 1_000_000,
    currentSpreadPercent: indicators.spreadPercent,
    estimatedSlippageRate: estimateSlippageFromOrderbook(orderbook, params.fallbackSlippage),
    currentAtr5mPercent: atrPercent(indicators.atr14_5m, indicators.lastPrice),
    currentAtr15mPercent: atrPercent(indicators.atr14_15m, indicators.lastPrice),
    volumeFactor5m: indicators.currentVolumeFactor,
    marketStructureScore: indicators.structureScore,
    trendBias5m: deriveTrendBias(indicators, "5m"),
    trendBias15m: deriveTrendBias(indicators, "15m"),
    trendBias1h: deriveTrendBias(indicators, "1h"),
  };
}

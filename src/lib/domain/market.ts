/**
 * Instantané de marché par paire.
 *
 * Bitpanda Fusion reste la source de vérité pour le prix et la balance ;
 * les indicateurs dérivés (EMA, RSI, volume, structure) sont recalculés
 * localement à partir de la série de prix synchronisée, jamais persistés.
 */

export type Trend = "UP" | "DOWN" | "FLAT";

export interface MarketSnapshot {
  pair: string;
  price: number;
  /** Séries courtes utilisées pour les EMA / RSI (les plus récentes en tête). */
  history: number[];
  trend15m: Trend;
  trend1h: Trend;
  rsi15m: number;
  emaGapPercent: number;
  volumeFactor: number;
  volumeExpansion: number;
  momentumScore: number;
  structureScore: number;
  updatedAt: string;
}

import { isValidPrice } from "./price-guard";

const VOL_BY_BUCKET: Record<string, number> = {
  major: 0.0022,
  mid_major: 0.0028,
  liquid_alt: 0.0034,
  trend_alt: 0.0038,
  slow_alt: 0.0018,
  high_beta: 0.0052,
  fast_alt: 0.0060,
};

export function baseVolatilityOf(bucket: string): number {
  return VOL_BY_BUCKET[bucket] ?? 0.003;
}

function ema(values: number[], length: number): number {
  if (!values.length) return 0;
  const series = [...values].reverse();
  const k = 2 / (length + 1);
  let acc = series[0]!;
  for (let i = 1; i < series.length; i += 1) acc = series[i]! * k + acc * (1 - k);
  return acc;
}

function rsi(values: number[], length = 14): number {
  const series = [...values].reverse();
  if (series.length < 3) return 50;
  let gain = 0;
  let loss = 0;
  const window = series.slice(-Math.min(series.length, length + 1));
  for (let i = 1; i < window.length; i += 1) {
    const delta = window[i]! - window[i - 1]!;
    if (delta >= 0) gain += delta;
    else loss -= delta;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  const rs = gain / loss;
  return Math.round((100 - 100 / (1 + rs)) * 10) / 10;
}

function trendOf(gapPercent: number, threshold = 0.08): Trend {
  if (gapPercent >= threshold) return "UP";
  if (gapPercent <= -threshold) return "DOWN";
  return "FLAT";
}

/**
 * Construit l'instantané d'une paire à partir du DERNIER PRIX RÉEL synchronisé.
 *
 * Aucun aléa, aucune valeur de repli : si le prix provider est absent ou
 * invalide, la fonction renvoie `null` et la paire est marquée indisponible.
 */
export function deriveMarket(
  pair: string,
  bucket: string,
  lastPrice: number,
  previous?: MarketSnapshot,
): MarketSnapshot | null {
  void bucket;
  if (!isValidPrice(lastPrice)) return null;
  const price = lastPrice;

  const previousHistory = (previous?.history ?? []).filter(isValidPrice);
  const unchanged = previousHistory[0] === price;
  const history = (unchanged ? previousHistory : [price, ...previousHistory]).slice(0, 120);
  const emaFast = ema(history.slice(0, 40), 9);
  const emaSlow = ema(history, 21);
  const emaGapPercent = emaSlow > 0 ? Number((((emaFast - emaSlow) / emaSlow) * 100).toFixed(3)) : 0;

  const long = history.slice(0, 90);
  const emaSlowLong = ema(long, 55);
  const gap1h = emaSlowLong > 0 ? ((emaFast - emaSlowLong) / emaSlowLong) * 100 : 0;

  const rsi15m = rsi(history.slice(0, 30));
  // Proxy de volume dérivé de l'amplitude observée sur la série réelle.
  const recent = history.slice(0, 12);
  const amplitude =
    recent.length > 1 ? (Math.max(...recent) - Math.min(...recent)) / (price || 1) : 0;
  const volumeFactor = Number((1 + amplitude * 40 + Math.abs(emaGapPercent) * 0.35).toFixed(3));
  const previousVolume = previous?.volumeFactor ?? volumeFactor;
  const volumeExpansion = Number((volumeFactor / (previousVolume || 1)).toFixed(3));

  const momentumScore = Number(
    Math.max(-1, Math.min(1, emaGapPercent / 0.6 + (rsi15m - 50) / 60)).toFixed(3),
  );
  const highs = history.slice(0, 24);
  const structureScore = Number(
    Math.max(
      -1,
      Math.min(
        1,
        (price - Math.min(...highs)) / (Math.max(...highs) - Math.min(...highs) || 1) * 2 - 1,
      ),
    ).toFixed(3),
  );

  return {
    pair,
    price: Number(price.toFixed(8)),
    history,
    trend15m: trendOf(emaGapPercent),
    trend1h: trendOf(gap1h, 0.12),
    rsi15m,
    emaGapPercent,
    volumeFactor,
    volumeExpansion,
    momentumScore,
    structureScore,
    updatedAt: new Date().toISOString(),
  };
}

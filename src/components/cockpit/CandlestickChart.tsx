import { useMemo } from "react";

import type { Candle } from "@/lib/domain/indicators";
import { ema, rsi as rsiOf, atr as atrOf, vwap as vwapOf } from "@/lib/domain/indicators";

/** Rendu SVG léger : bougies + volume + overlays. Affichage uniquement. */
export function CandlestickChart({ candles, height = 320 }: { candles: Candle[]; height?: number }) {
  const view = useMemo(() => candles.slice(-120), [candles]);

  if (view.length < 2) {
    return <p className="py-16 text-center text-sm text-muted-foreground">Aucune bougie disponible pour cette paire.</p>;
  }

  const width = 1000;
  const priceHeight = height - 70;
  const high = Math.max(...view.map((c) => c.h));
  const low = Math.min(...view.map((c) => c.l));
  const span = high - low || 1;
  const maxVolume = Math.max(...view.map((c) => c.v), 1);
  const step = width / view.length;
  const bodyWidth = Math.max(step * 0.6, 1.5);

  const y = (price: number) => priceHeight - ((price - low) / span) * (priceHeight - 10) - 5;

  const line = (values: number[]) =>
    values
      .map((value, index) => `${index === 0 ? "M" : "L"} ${(index + 0.5) * step} ${y(value)}`)
      .join(" ");

  const emaSeries = (length: number) =>
    view.map((_, index) => ema(view.slice(0, index + 1).map((c) => c.c), length));
  const vwapSeries = view.map((_, index) => vwapOf(view.slice(0, index + 1), 96));

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="Graphique en bougies">
      {view.map((candle, index) => {
        const x = (index + 0.5) * step;
        const bullish = candle.c >= candle.o;
        const color = bullish ? "var(--color-success)" : "var(--color-destructive)";
        const top = y(Math.max(candle.o, candle.c));
        const bottom = y(Math.min(candle.o, candle.c));
        const volumeHeight = (candle.v / maxVolume) * 50;
        return (
          <g key={candle.t}>
            <line x1={x} x2={x} y1={y(candle.h)} y2={y(candle.l)} stroke={color} strokeWidth={1} />
            <rect x={x - bodyWidth / 2} y={top} width={bodyWidth} height={Math.max(bottom - top, 1)} fill={color} />
            <rect x={x - bodyWidth / 2} y={height - volumeHeight} width={bodyWidth} height={volumeHeight} fill={color} opacity={0.35} />
          </g>
        );
      })}
      <path d={line(emaSeries(9))} fill="none" stroke="var(--color-primary)" strokeWidth={1.5} />
      <path d={line(emaSeries(21))} fill="none" stroke="var(--color-warning)" strokeWidth={1.5} />
      <path d={line(vwapSeries)} fill="none" stroke="var(--color-info)" strokeWidth={1.2} strokeDasharray="4 3" />
    </svg>
  );
}

/** Panneau d'oscillateur (RSI ou ATR%) calculé en glissant sur les bougies affichées. */
export function OscillatorPanel({
  candles,
  kind,
  height = 110,
}: {
  candles: Candle[];
  kind: "rsi" | "atr";
  height?: number;
}) {
  const view = useMemo(() => candles.slice(-120), [candles]);
  const series = useMemo(() => {
    if (view.length < 20) return [];
    return view.map((_, index) => {
      const slice = view.slice(0, index + 1);
      if (kind === "rsi") return rsiOf(slice.map((c) => c.c), 14);
      const price = slice[slice.length - 1]!.c;
      return price > 0 ? (atrOf(slice, 14) / price) * 100 : 0;
    });
  }, [view, kind]);

  if (series.length < 2) return <p className="py-6 text-center text-xs text-muted-foreground">Données insuffisantes.</p>;

  const width = 1000;
  const max = kind === "rsi" ? 100 : Math.max(...series) * 1.2 || 1;
  const min = kind === "rsi" ? 0 : 0;
  const step = width / series.length;
  const y = (value: number) => height - ((value - min) / (max - min)) * (height - 10) - 5;
  const path = series.map((value, index) => `${index === 0 ? "M" : "L"} ${(index + 0.5) * step} ${y(value)}`).join(" ");

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label={kind === "rsi" ? "Panneau RSI" : "Panneau ATR"}>
      {kind === "rsi" ? (
        <>
          <line x1={0} x2={width} y1={y(70)} y2={y(70)} stroke="var(--color-destructive)" strokeWidth={0.8} strokeDasharray="4 4" opacity={0.6} />
          <line x1={0} x2={width} y1={y(30)} y2={y(30)} stroke="var(--color-success)" strokeWidth={0.8} strokeDasharray="4 4" opacity={0.6} />
        </>
      ) : null}
      <path d={path} fill="none" stroke="var(--color-primary)" strokeWidth={1.6} />
    </svg>
  );
}

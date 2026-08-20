// Télémétrie PnL réalisé vs attendu — module pur, additif.
// Compare `expectedNetPnlUsd` (prédit au prétrade) au `realizedPnlUsd`
// constaté à la clôture. Aucune logique de décision n'est touchée ici :
// ce module est en lecture seule et n'influence jamais le pipeline.

export interface TelemetryTrade {
  positionId: string;
  pair: string;
  strategy: string;
  regime: string;
  /** Null pour les positions ouvertes avant l'ajout de la traçabilité. */
  expectedNetPnlUsd: number | null;
  realizedPnlUsd: number | null;
  notionalUsd: number;
  estimatedFeesUsd: number;
  estimatedSlippageUsd: number;
  /** Coûts réellement imputés à la clôture (null sur l'historique). */
  realizedFeesUsd?: number | null;
  realizedSlippageUsd?: number | null;
  realizedGrossPnlUsd?: number | null;
  /** realizedPnlUsd - expectedNetPnlUsd, persisté ; recalculé si absent. */
  deltaExpectedVsRealizedUsd?: number | null;
  costBasis?: string | null;
  providerCode?: string | null;
  closeReason: string | null;
  closedAt: string | null;
  simulated: boolean;
}

export interface TelemetryBucket {
  key: string;
  trades: number;
  expectedUsd: number;
  realizedUsd: number;
  /** réalisé - attendu. Négatif = le moteur sur-estime le gain. */
  biasUsd: number;
  /** Écart absolu moyen, en USD. */
  maeUsd: number;
  /** Part des trades où le réalisé est inférieur à l'attendu. */
  overEstimateRate: number;
  winRate: number;
}

export interface PnlComparison {
  /** Trades clôturés exploitables (attendu ET réalisé connus). */
  comparable: number;
  /** Trades clôturés sans PnL attendu journalisé (historique antérieur). */
  missingExpected: number;
  coverageRatio: number;
  totalExpectedUsd: number;
  totalRealizedUsd: number;
  biasUsd: number;
  /** Ratio réalisé / attendu (null si attendu nul). */
  realizationRatio: number | null;
  maeUsd: number;
  overEstimateRate: number;
  winRate: number;
  byPair: TelemetryBucket[];
  byStrategy: TelemetryBucket[];
  byRegime: TelemetryBucket[];
  worst: TelemetryTrade[];
}

const round = (value: number, digits = 4): number => Number(value.toFixed(digits));

/** Un trade est exploitable si l'attendu et le réalisé sont tous deux connus. */
export function isComparable(trade: TelemetryTrade): boolean {
  return (
    trade.expectedNetPnlUsd !== null &&
    Number.isFinite(trade.expectedNetPnlUsd) &&
    trade.realizedPnlUsd !== null &&
    Number.isFinite(trade.realizedPnlUsd)
  );
}

function bucketOf(key: string, trades: readonly TelemetryTrade[]): TelemetryBucket {
  let expected = 0;
  let realized = 0;
  let absError = 0;
  let over = 0;
  let wins = 0;

  for (const trade of trades) {
    const e = trade.expectedNetPnlUsd ?? 0;
    const r = trade.realizedPnlUsd ?? 0;
    expected += e;
    realized += r;
    absError += Math.abs(r - e);
    if (r < e) over += 1;
    if (r > 0) wins += 1;
  }

  const count = trades.length;
  return {
    key,
    trades: count,
    expectedUsd: round(expected, 2),
    realizedUsd: round(realized, 2),
    biasUsd: round(realized - expected, 2),
    maeUsd: count === 0 ? 0 : round(absError / count, 4),
    overEstimateRate: count === 0 ? 0 : round(over / count, 4),
    winRate: count === 0 ? 0 : round(wins / count, 4),
  };
}

function groupBy(trades: readonly TelemetryTrade[], key: (t: TelemetryTrade) => string): TelemetryBucket[] {
  const groups = new Map<string, TelemetryTrade[]>();
  for (const trade of trades) {
    const k = key(trade) || "—";
    groups.set(k, [...(groups.get(k) ?? []), trade]);
  }
  return [...groups.entries()]
    .map(([k, list]) => bucketOf(k, list))
    .sort((a, b) => Math.abs(b.biasUsd) - Math.abs(a.biasUsd));
}

/**
 * Agrège la comparaison attendu/réalisé. Les trades sans PnL attendu
 * journalisé sont comptés séparément (`missingExpected`) et n'entrent jamais
 * dans les moyennes, pour ne pas fausser les biais avec l'historique.
 */
export function buildPnlComparison(trades: readonly TelemetryTrade[], worstLimit = 10): PnlComparison {
  const comparable = trades.filter(isComparable);
  const missingExpected = trades.length - comparable.length;
  const global = bucketOf("global", comparable);

  const worst = [...comparable]
    .sort(
      (a, b) =>
        (a.realizedPnlUsd ?? 0) - (a.expectedNetPnlUsd ?? 0) - ((b.realizedPnlUsd ?? 0) - (b.expectedNetPnlUsd ?? 0)),
    )
    .slice(0, worstLimit);

  return {
    comparable: comparable.length,
    missingExpected,
    coverageRatio: trades.length === 0 ? 0 : round(comparable.length / trades.length, 4),
    totalExpectedUsd: global.expectedUsd,
    totalRealizedUsd: global.realizedUsd,
    biasUsd: global.biasUsd,
    realizationRatio: global.expectedUsd === 0 ? null : round(global.realizedUsd / global.expectedUsd, 4),
    maeUsd: global.maeUsd,
    overEstimateRate: global.overEstimateRate,
    winRate: global.winRate,
    byPair: groupBy(comparable, (t) => t.pair),
    byStrategy: groupBy(comparable, (t) => t.strategy),
    byRegime: groupBy(comparable, (t) => t.regime),
    worst,
  };
}

/** Lignes plates pour l'export CSV dédié (n'altère aucun export existant). */
export const PNL_TELEMETRY_CSV_COLUMNS = [
  "closedAt",
  "pair",
  "strategy",
  "regime",
  "notionalUsd",
  "expectedNetPnlUsd",
  "realizedPnlUsd",
  "deltaUsd",
  "estimatedFeesUsd",
  "estimatedSlippageUsd",
  "closeReason",
  "simulated",
] as const;

export function telemetryRows(trades: readonly TelemetryTrade[]): Record<string, unknown>[] {
  return trades.map((trade) => ({
    closedAt: trade.closedAt ?? "",
    pair: trade.pair,
    strategy: trade.strategy,
    regime: trade.regime,
    notionalUsd: trade.notionalUsd,
    expectedNetPnlUsd: trade.expectedNetPnlUsd ?? "",
    realizedPnlUsd: trade.realizedPnlUsd ?? "",
    deltaUsd: deltaOf(trade) ?? "",
    estimatedFeesUsd: trade.estimatedFeesUsd,
    estimatedSlippageUsd: trade.estimatedSlippageUsd,
    closeReason: trade.closeReason ?? "",
    simulated: trade.simulated,
  }));
}

/* ------------------------------------------------ calibration paire × stratégie */

/** Écart attendu/réalisé : valeur persistée si présente, sinon recalculée. */
export function deltaOf(trade: TelemetryTrade): number | null {
  const stored = trade.deltaExpectedVsRealizedUsd;
  if (stored !== null && stored !== undefined && Number.isFinite(stored)) return round(stored, 4);
  if (!isComparable(trade)) return null;
  return round((trade.realizedPnlUsd ?? 0) - (trade.expectedNetPnlUsd ?? 0), 4);
}

/** Frais réalisés si connus, sinon repli sur l'estimation prétrade. */
export function feesOf(trade: TelemetryTrade): number {
  const realized = trade.realizedFeesUsd;
  return realized === null || realized === undefined ? trade.estimatedFeesUsd : realized;
}

/** Slippage réalisé si connu, sinon repli sur l'estimation prétrade. */
export function slippageOf(trade: TelemetryTrade): number {
  const realized = trade.realizedSlippageUsd;
  return realized === null || realized === undefined ? trade.estimatedSlippageUsd : realized;
}

export interface CalibrationRow {
  pair: string;
  strategy: string;
  /** Nombre d'ordres exploitables (attendu + réalisé connus). */
  orders: number;
  avgExpectedUsd: number;
  avgRealizedUsd: number;
  /** Moyenne de (réalisé - attendu). Négatif = edge sur-estimé. */
  avgDeltaUsd: number;
  totalRealizedUsd: number;
  avgFeesUsd: number;
  avgSlippageUsd: number;
  avgCostUsd: number;
  winRate: number;
  /** L'edge tient réellement après frais et slippage. */
  edgeHolds: boolean;
  lastClosedAt: string | null;
}

export interface CalibrationFilter {
  pair?: string | undefined;
  strategy?: string | undefined;
  /** Nombre minimal d'ordres pour retenir une combinaison. */
  minOrders?: number | undefined;
}

/**
 * Agrège les trades clôturés par paire × stratégie, pour juger si l'edge
 * annoncé au prétrade tient une fois frais et slippage payés (ex. SOL × breakout).
 * Module pur : aucune écriture, aucun effet sur la décision.
 */
export function aggregateCalibration(
  trades: readonly TelemetryTrade[],
  filter: CalibrationFilter = {},
): CalibrationRow[] {
  const eligible = trades.filter(
    (t) =>
      isComparable(t) &&
      (filter.pair === undefined || t.pair === filter.pair) &&
      (filter.strategy === undefined || t.strategy === filter.strategy),
  );

  const groups = new Map<string, TelemetryTrade[]>();
  for (const trade of eligible) {
    const key = `${trade.pair}|${trade.strategy}`;
    groups.set(key, [...(groups.get(key) ?? []), trade]);
  }

  const minOrders = filter.minOrders ?? 1;
  const rows: CalibrationRow[] = [];

  for (const [, list] of groups) {
    if (list.length < minOrders) continue;
    const count = list.length;
    let expected = 0;
    let realized = 0;
    let delta = 0;
    let fees = 0;
    let slippage = 0;
    let wins = 0;
    let lastClosedAt: string | null = null;

    for (const trade of list) {
      expected += trade.expectedNetPnlUsd ?? 0;
      realized += trade.realizedPnlUsd ?? 0;
      delta += deltaOf(trade) ?? 0;
      fees += feesOf(trade);
      slippage += slippageOf(trade);
      if ((trade.realizedPnlUsd ?? 0) > 0) wins += 1;
      if (trade.closedAt && (lastClosedAt === null || trade.closedAt > lastClosedAt)) lastClosedAt = trade.closedAt;
    }

    const avgFees = fees / count;
    const avgSlippage = slippage / count;
    rows.push({
      pair: list[0]!.pair,
      strategy: list[0]!.strategy,
      orders: count,
      avgExpectedUsd: round(expected / count, 4),
      avgRealizedUsd: round(realized / count, 4),
      avgDeltaUsd: round(delta / count, 4),
      totalRealizedUsd: round(realized, 2),
      avgFeesUsd: round(avgFees, 4),
      avgSlippageUsd: round(avgSlippage, 4),
      avgCostUsd: round(avgFees + avgSlippage, 4),
      winRate: round(wins / count, 4),
      edgeHolds: realized > 0,
      lastClosedAt,
    });
  }

  return rows.sort((a, b) => a.avgDeltaUsd - b.avgDeltaUsd);
}
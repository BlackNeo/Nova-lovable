/** Construction des statistiques d'entonnoir par stratégie à partir du store de simulation. */

import { STRATEGY_KEYS, type FunnelStats, type StrategyKey } from "./strategy-tuning";

type BlockCode = FunnelStats["dominantBlocks"][number]["code"];

const KEYWORDS: { code: BlockCode; match: RegExp }[] = [
  { code: "volume", match: /volume/i },
  { code: "rsi", match: /rsi/i },
  { code: "profitability", match: /profit|net|pnl|rentab/i },
  { code: "depth", match: /depth|profondeur|carnet/i },
  { code: "spread", match: /spread/i },
  { code: "confidence", match: /confidence|confiance/i },
];

export function classifyRejection(reason: string): BlockCode | null {
  return KEYWORDS.find((entry) => entry.match.test(reason))?.code ?? null;
}

export interface FunnelSource {
  orders: { strategyId: string; status: "open" | "closed" }[];
  rejections: { reason: string; count: number }[];
}

/**
 * Répartit les rejets agrégés entre stratégies au prorata de leur activité,
 * faute de motif de rejet nominatif dans le store courant.
 */
export function buildFunnelStats(source: FunnelSource): Record<StrategyKey, FunnelStats> {
  const orderCount = new Map<string, number>();
  for (const order of source.orders) orderCount.set(order.strategyId, (orderCount.get(order.strategyId) ?? 0) + 1);
  const totalOrders = source.orders.length;

  const blocks = new Map<BlockCode, number>();
  for (const rejection of source.rejections) {
    const code = classifyRejection(rejection.reason);
    if (code) blocks.set(code, (blocks.get(code) ?? 0) + rejection.count);
  }
  const totalRejections = [...blocks.values()].reduce((acc, n) => acc + n, 0);

  const out = {} as Record<StrategyKey, FunnelStats>;
  for (const key of STRATEGY_KEYS) {
    const offered = orderCount.get(key) ?? 0;
    const share = totalOrders > 0 ? offered / totalOrders : 1 / STRATEGY_KEYS.length;
    const filtered = Math.round(totalRejections * share);
    const executed = source.orders.filter((o) => o.strategyId === key).length;
    out[key] = {
      detected: offered + filtered,
      filtered,
      offered,
      executed,
      dominantBlocks: [...blocks.entries()]
        .map(([code, count]) => ({ code, count: Math.round(count * share) }))
        .filter((entry) => entry.count > 0)
        .sort((a, b) => b.count - a.count),
    };
  }
  return out;
}

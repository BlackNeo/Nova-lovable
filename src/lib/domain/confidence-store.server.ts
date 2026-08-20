/**
 * Store de performance par combinaison **paire × stratégie**.
 *
 * Table `strategy_confidence_stats` : nombre de trades, trades gagnants,
 * taux de succès, PnL moyen et seuil de confiance courant. Alimenté à la
 * clôture de chaque position ; inspectable directement en base.
 *
 * Ce store n'influence AUCUNE décision aujourd'hui : il sert uniquement de
 * socle statistique à l'ajustement UCB (voir `confidence-threshold.ts`).
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { ExecutionMode } from "./execution-mode";

import { resolveConfidenceThreshold, type ConfidencePerformanceStats } from "./confidence-threshold";

function toStats(row: Record<string, unknown>): ConfidencePerformanceStats {
  const num = (k: string) => Number(row[k] ?? 0) || 0;
  return {
    pair: String(row["pair"] ?? ""),
    strategy: String(row["strategy"] ?? ""),
    tradesCount: Math.round(num("trades_count")),
    winsCount: Math.round(num("wins_count")),
    winRate: num("win_rate"),
    avgPnlUsd: num("avg_pnl_usd"),
    currentThreshold: num("current_threshold"),
  };
}

/** Lit les statistiques d'une combinaison (null si jamais observée). */
export async function loadConfidenceStats(
  pair: string,
  strategy: string,
): Promise<ConfidencePerformanceStats | null> {
  const { data } = await supabaseAdmin
    .from("strategy_confidence_stats")
    .select("*")
    .eq("pair", pair)
    .eq("strategy", strategy)
    .maybeSingle();
  return data ? toStats(data as Record<string, unknown>) : null;
}

/** Lit toutes les statistiques (inspection / analyse ex-post). */
export async function listConfidenceStats(): Promise<ConfidencePerformanceStats[]> {
  const { data } = await supabaseAdmin
    .from("strategy_confidence_stats")
    .select("*")
    .order("trades_count", { ascending: false });
  return ((data ?? []) as Record<string, unknown>[]).map(toStats);
}

/**
 * Enregistre le résultat d'un trade clôturé (upsert incrémental).
 * Ne jette jamais : une erreur de statistique ne doit pas casser une clôture.
 */
export async function recordTradeOutcome(input: {
  pair: string;
  strategy: string;
  realizedPnlUsd: number;
  /**
   * Mode d'exécution du trade clôturé (additif, `simulation` par défaut).
   * Prépare la calibration Co-pilot en séparant simulé et réel.
   */
  executionMode?: ExecutionMode;
}): Promise<void> {
  try {
    const previous = await loadConfidenceStats(input.pair, input.strategy);
    const trades = (previous?.tradesCount ?? 0) + 1;
    const wins = (previous?.winsCount ?? 0) + (input.realizedPnlUsd > 0 ? 1 : 0);
    const totalPnl = (previous ? previous.avgPnlUsd * previous.tradesCount : 0) + input.realizedPnlUsd;
    const threshold = resolveConfidenceThreshold(input.pair, input.strategy).value;

    await supabaseAdmin.from("strategy_confidence_stats").upsert(
      {
        pair: input.pair,
        strategy: input.strategy,
        trades_count: trades,
        wins_count: wins,
        win_rate: trades > 0 ? wins / trades : 0,
        avg_pnl_usd: trades > 0 ? totalPnl / trades : 0,
        total_pnl_usd: totalPnl,
        current_threshold: threshold,
        last_trade_at: new Date().toISOString(),
      },
      { onConflict: "pair,strategy" },
    );
  } catch (error) {
    console.error("[confidence-store] enregistrement du trade impossible", error);
  }
}
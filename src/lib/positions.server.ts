// Cycle de vie des positions (mode production simulation) : ouverture depuis un
// signal validé, suivi live, protection SL / adaptation TP, clôture TP/SL.
// Toutes les valeurs viennent des caches marché Bitpanda — aucune stack locale.

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import { computeProtectionState, latentGainPercent, type ProtectedPosition, type ProtectionPhase } from "./domain/protection";
import type { ParamMap } from "./domain/readiness";
import { validateTradePlan, PRICE_ISSUE_LABELS } from "./domain/price-guard";
import { executionModeTrace, isSimulated, resolveExecutionMode } from "./domain/execution-mode";
import { emitNotification } from "./notifications.server";
import { runtimeLog } from "./rbac.server";

export interface PositionDto {
  id: string;
  pair: string;
  strategyId: string;
  direction: "long" | "short";
  status: "open" | "closed";
  environmentCode: string;
  simulated: boolean;
  entryPrice: number;
  currentPrice: number;
  takeProfit: number;
  stopLoss: number;
  initialTakeProfit: number;
  initialStopLoss: number;
  notionalUsd: number;
  feeRate: number;
  estimatedFeesUsd: number;
  estimatedSlippageUsd: number;
  regimeAtEntry: string;
  confidence: number;
  entryReason: string;
  protectionPhase: ProtectionPhase;
  peakPrice: number;
  troughPrice: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number | null;
  closeReason: string | null;
  openedAt: string;
  closedAt: string | null;
  updatedAt: string;
  /** Cycle moteur ayant produit la décision (additif, null sur l'historique). */
  cycleId: string | null;
  /** PnL net attendu au moment du prétrade (additif, null sur l'historique). */
  expectedNetPnlUsd: number | null;
  /** Clé `paire|stratégie` de la décision (additif, null sur l'historique). */
  strategyDecisionKey: string | null;
  /** Provider utilisé (additif, null sur l'historique). */
  providerCode: string | null;
  /** Décomposition du PnL réalisé (additifs, null tant que non clôturé). */
  realizedGrossPnlUsd: number | null;
  realizedFeesUsd: number | null;
  realizedSlippageUsd: number | null;
  /** realizedPnlUsd - expectedNetPnlUsd ; null si l'une des deux manque. */
  deltaExpectedVsRealizedUsd: number | null;
  /** Origine des coûts réalisés : estimation prétrade ou fill exchange. */
  costBasis: CostBasis | null;
  exitPrice: number | null;
}

type Row = Record<string, unknown>;

/**
 * Origine des coûts réalisés. Tant qu'aucun ordre live n'est envoyé, les frais
 * et le slippage réalisés sont ceux estimés au prétrade (`estimated`).
 * `exchange_fill` est réservé au futur branchement live.
 */
export type CostBasis = "estimated" | "exchange_fill";

/** Décomposition d'une clôture, réutilisée par les deux chemins de sortie. */
export interface RealizedBreakdown {
  grossUsd: number;
  feesUsd: number;
  slippageUsd: number;
  netUsd: number;
  costBasis: CostBasis;
}

function toDto(row: Row): PositionDto {
  const n = (key: string) => Number(row[key] ?? 0);
  const nullable = (key: string): number | null =>
    row[key] === null || row[key] === undefined ? null : Number(row[key]);
  return {
    id: String(row["id"]),
    pair: String(row["pair"]),
    strategyId: String(row["strategy_id"]),
    direction: row["direction"] === "short" ? "short" : "long",
    status: row["status"] === "closed" ? "closed" : "open",
    environmentCode: String(row["environment_code"] ?? "simulation"),
    simulated: Boolean(row["simulated"]),
    entryPrice: n("entry_price"),
    currentPrice: n("current_price"),
    takeProfit: n("take_profit"),
    stopLoss: n("stop_loss"),
    initialTakeProfit: n("initial_take_profit"),
    initialStopLoss: n("initial_stop_loss"),
    notionalUsd: n("notional_usd"),
    feeRate: n("fee_rate"),
    estimatedFeesUsd: n("estimated_fees_usd"),
    estimatedSlippageUsd: n("estimated_slippage_usd"),
    regimeAtEntry: String(row["regime_at_entry"] ?? "NEUTRAL"),
    confidence: n("confidence"),
    entryReason: String(row["entry_reason"] ?? ""),
    protectionPhase: (row["protection_phase"] as ProtectionPhase) ?? "sl_initial",
    peakPrice: n("peak_price"),
    troughPrice: n("trough_price"),
    unrealizedPnlUsd: n("unrealized_pnl_usd"),
    realizedPnlUsd: row["realized_pnl_usd"] === null || row["realized_pnl_usd"] === undefined ? null : n("realized_pnl_usd"),
    closeReason: (row["close_reason"] as string | null) ?? null,
    openedAt: String(row["opened_at"]),
    closedAt: (row["closed_at"] as string | null) ?? null,
    updatedAt: String(row["updated_at"]),
    cycleId: (row["cycle_id"] as string | null) ?? null,
    expectedNetPnlUsd:
      row["expected_net_pnl_usd"] === null || row["expected_net_pnl_usd"] === undefined ? null : n("expected_net_pnl_usd"),
    strategyDecisionKey: (row["strategy_decision_key"] as string | null) ?? null,
    providerCode: (row["provider_code"] as string | null) ?? null,
    realizedGrossPnlUsd: nullable("realized_gross_pnl_usd"),
    realizedFeesUsd: nullable("realized_fees_usd"),
    realizedSlippageUsd: nullable("realized_slippage_usd"),
    deltaExpectedVsRealizedUsd: nullable("delta_expected_vs_realized_usd"),
    costBasis: (row["cost_basis"] as CostBasis | null) ?? null,
    exitPrice: nullable("exit_price"),
  };
}

function protectedShape(dto: PositionDto): ProtectedPosition {
  return {
    pair: dto.pair,
    strategyId: dto.strategyId,
    direction: dto.direction,
    entryPrice: dto.entryPrice,
    takeProfit: dto.takeProfit,
    stopLoss: dto.stopLoss,
    initialTakeProfit: dto.initialTakeProfit,
    initialStopLoss: dto.initialStopLoss,
    notionalUsd: dto.notionalUsd,
    feeRate: dto.feeRate,
    peakPrice: dto.peakPrice,
    troughPrice: dto.troughPrice,
    protectionPhase: dto.protectionPhase,
  };
}

export async function listPositions(status: "open" | "closed", limit = 100): Promise<PositionDto[]> {
  const { data } = await supabaseAdmin
    .from("positions")
    .select("*")
    .eq("status", status)
    .order(status === "open" ? "opened_at" : "closed_at", { ascending: false })
    .limit(limit);
  return (data ?? []).map((row) => toDto(row as Row));
}

export async function listPositionEvents(positionIds: string[]) {
  if (positionIds.length === 0) return [];
  const { data } = await supabaseAdmin
    .from("position_events")
    .select("*")
    .in("position_id", positionIds)
    .order("created_at", { ascending: false })
    .limit(200);
  return (data ?? []).map((row) => ({
    id: row.id,
    positionId: row.position_id,
    eventType: row.event_type,
    message: row.message,
    createdAt: row.created_at,
  }));
}

async function addEvent(positionId: string, eventType: string, message: string, payload: Record<string, unknown> = {}) {
  await supabaseAdmin.from("position_events").insert({
    position_id: positionId,
    event_type: eventType,
    message,
    payload_json: payload as never,
  });
}

export interface OpenPositionInput {
  pair: string;
  strategyId: string;
  direction: "long" | "short";
  entryPrice: number;
  takeProfit: number;
  stopLoss: number;
  notionalUsd: number;
  feeRate: number;
  estimatedFeesUsd: number;
  estimatedSlippageUsd: number;
  regimeAtEntry: string;
  confidence: number;
  entryReason: string;
  environmentCode: string;
  /** Traçabilité décision → résultat (tous optionnels, strictement additifs). */
  cycleId?: string | null;
  expectedNetPnlUsd?: number | null;
  strategyDecisionKey?: string | null;
  providerCode?: string | null;
}

/** Ouvre une position simulée conforme aux contraintes provider. */
export async function openPosition(input: OpenPositionInput): Promise<PositionDto | null> {
  // Garde-fou absolu : aucun ordre (simulé ou réel) avec des prix placeholder
  // ou un plan TP/SL incohérent ne peut être créé.
  const planIssue = validateTradePlan({
    direction: input.direction,
    entryPrice: input.entryPrice,
    takeProfit: input.takeProfit,
    stopLoss: input.stopLoss,
  });
  if (planIssue) {
    await runtimeLog({
      level: "error",
      category: "market",
      eventCode: `invalid_trade_plan_${planIssue}`,
      message: `${input.pair} / ${input.strategyId} : ouverture refusée — ${PRICE_ISSUE_LABELS[planIssue]}.`,
      payload: {
        pair: input.pair,
        entryPrice: input.entryPrice,
        takeProfit: input.takeProfit,
        stopLoss: input.stopLoss,
      },
    });
    return null;
  }

  const { data: already } = await supabaseAdmin
    .from("positions")
    .select("id")
    .eq("status", "open")
    .eq("pair", input.pair)
    .eq("strategy_id", input.strategyId)
    .maybeSingle();
  if (already) return null;

  const { data, error } = await supabaseAdmin
    .from("positions")
    .insert({
      pair: input.pair,
      strategy_id: input.strategyId,
      direction: input.direction,
      status: "open",
      environment_code: input.environmentCode,
      // Simulation et production suivent exactement le même cycle :
      // seul le caractère simulé de l'ordre change. Le mode est dérivé de la
      // politique d'environnement (`allowOrderSubmit`), source unique.
      simulated: isSimulated(resolveExecutionMode(input.environmentCode)),
      entry_price: input.entryPrice,
      current_price: input.entryPrice,
      initial_take_profit: input.takeProfit,
      initial_stop_loss: input.stopLoss,
      take_profit: input.takeProfit,
      stop_loss: input.stopLoss,
      notional_usd: input.notionalUsd,
      fee_rate: input.feeRate,
      estimated_fees_usd: input.estimatedFeesUsd,
      estimated_slippage_usd: input.estimatedSlippageUsd,
      regime_at_entry: input.regimeAtEntry,
      confidence: input.confidence,
      entry_reason: input.entryReason,
      protection_phase: "sl_initial",
      peak_price: input.entryPrice,
      trough_price: input.entryPrice,
      cycle_id: input.cycleId ?? null,
      expected_net_pnl_usd: input.expectedNetPnlUsd ?? null,
      strategy_decision_key: input.strategyDecisionKey ?? `${input.pair}|${input.strategyId}`,
      provider_code: input.providerCode ?? null,
    })
    .select("*")
    .maybeSingle();

  if (error || !data) return null;
  const dto = toDto(data as Row);

  await addEvent(dto.id, "opened", `Ordre ${dto.simulated ? "simulé" : "réel"} ouvert à ${dto.entryPrice}`, {
    entryReason: dto.entryReason,
  });
  await emitNotification({
    category: "position_opened",
    title: `${dto.pair} · trade ouvert`,
    message: `${dto.strategyId} ${dto.direction === "long" ? "LONG" : "SHORT"} à ${dto.entryPrice} · TP ${dto.takeProfit.toFixed(4)} · SL ${dto.stopLoss.toFixed(4)}`,
    pair: dto.pair,
    strategyId: dto.strategyId,
  });
  return dto;
}

/**
 * Décompose le PnL d'une sortie. Le net est strictement identique au calcul
 * historique (`brut - frais - slippage`) : seule la décomposition est nouvelle.
 * Faute de fill réel en simulation, les coûts réalisés sont les coûts estimés,
 * ce que `costBasis` trace explicitement.
 */
export function realizedBreakdown(dto: PositionDto, price: number): RealizedBreakdown {
  const gross = ((price - dto.entryPrice) / dto.entryPrice) * (dto.direction === "long" ? 1 : -1) * dto.notionalUsd;
  const fees = dto.estimatedFeesUsd;
  const slippage = dto.estimatedSlippageUsd;
  return {
    grossUsd: Number(gross.toFixed(4)),
    feesUsd: Number(fees.toFixed(4)),
    slippageUsd: Number(slippage.toFixed(4)),
    netUsd: Number((gross - fees - slippage).toFixed(4)),
    costBasis: "estimated",
  };
}

/** Écart attendu/réalisé ; null tant que l'une des deux valeurs manque. */
export function deltaExpectedVsRealized(expected: number | null, realized: number | null): number | null {
  if (expected === null || realized === null || !Number.isFinite(expected) || !Number.isFinite(realized)) return null;
  return Number((realized - expected).toFixed(4));
}

/** Colonnes de clôture partagées par les deux chemins de sortie. */
function closureColumns(dto: PositionDto, price: number, breakdown: RealizedBreakdown) {
  return {
    current_price: price,
    exit_price: price,
    unrealized_pnl_usd: breakdown.netUsd,
    realized_pnl_usd: breakdown.netUsd,
    realized_gross_pnl_usd: breakdown.grossUsd,
    realized_fees_usd: breakdown.feesUsd,
    realized_slippage_usd: breakdown.slippageUsd,
    delta_expected_vs_realized_usd: deltaExpectedVsRealized(dto.expectedNetPnlUsd, breakdown.netUsd),
    cost_basis: breakdown.costBasis,
  };
}

/** Bloc de télémétrie additif injecté dans les payloads `order_events`. */
export function realizedTelemetryTrace(dto: PositionDto, price: number, breakdown: RealizedBreakdown) {
  return {
    pair: dto.pair,
    strategy: dto.strategyId,
    regime: dto.regimeAtEntry,
    providerCode: dto.providerCode,
    expectedNetPnlUsd: dto.expectedNetPnlUsd,
    realizedPnlUsd: breakdown.netUsd,
    realizedGrossPnlUsd: breakdown.grossUsd,
    realizedFeesUsd: breakdown.feesUsd,
    realizedSlippageUsd: breakdown.slippageUsd,
    deltaExpectedVsRealizedUsd: deltaExpectedVsRealized(dto.expectedNetPnlUsd, breakdown.netUsd),
    costBasis: breakdown.costBasis,
    exitPrice: price,
    cycleId: dto.cycleId,
    strategyDecisionKey: dto.strategyDecisionKey,
    closedAt: new Date().toISOString(),
  };
}

export interface SyncPositionsResult {
  updated: number;
  closed: number;
  protectionMoves: number;
}

/**
 * Passe de supervision : prix courant, protection du SL, adaptation du TP,
 * clôture lorsque le TP ou le SL courant est atteint.
 */
export async function syncOpenPositions(params: {
  marketByPair: Map<
    string,
    { price: number; indicators: import("./domain/indicators").IndicatorSet; constants: import("./domain/indicators").MarketConstants; candles5m: import("./domain/indicators").Candle[]; regime: string }
  >;
  paramsByKey: Map<string, ParamMap>;
}): Promise<SyncPositionsResult> {
  const open = await listPositions("open", 200);
  const result: SyncPositionsResult = { updated: 0, closed: 0, protectionMoves: 0 };

  for (const dto of open) {
    const market = params.marketByPair.get(dto.pair);
    if (!market || market.price <= 0) continue;

    const price = market.price;
    const peak = Math.max(dto.peakPrice || dto.entryPrice, price);
    const trough = Math.min(dto.troughPrice || dto.entryPrice, price);
    const strategyParams = params.paramsByKey.get(`${dto.pair}::${dto.strategyId}`) ?? {};

    const decision = computeProtectionState(
      { ...protectedShape(dto), peakPrice: peak, troughPrice: trough },
      { price, indicators: market.indicators, constants: market.constants, candles5m: market.candles5m },
      market.regime,
      strategyParams,
    );

    const hitTp = dto.direction === "long" ? price >= decision.takeProfit : price <= decision.takeProfit;
    const hitSl = dto.direction === "long" ? price <= decision.stopLoss : price >= decision.stopLoss;

    if (hitTp || hitSl) {
      const breakdown = realizedBreakdown(dto, price);
      const realized = breakdown.netUsd;
      const reason = hitTp ? "take profit atteint" : "stop loss atteint";
      await supabaseAdmin
        .from("positions")
        .update({
          status: "closed",
          take_profit: decision.takeProfit,
          stop_loss: decision.stopLoss,
          protection_phase: decision.phase,
          peak_price: peak,
          trough_price: trough,
          ...closureColumns(dto, price, breakdown),
          close_reason: reason,
          closed_at: new Date().toISOString(),
        })
        .eq("id", dto.id);

      await addEvent(dto.id, hitTp ? "tp_hit" : "sl_hit", `${reason} à ${price}`, { realizedPnlUsd: realized });
      const { recordTradeOutcome } = await import("./domain/confidence-store.server");
      const closeMode = resolveExecutionMode(dto.environmentCode);
      await recordTradeOutcome({
        pair: dto.pair,
        strategy: dto.strategyId,
        realizedPnlUsd: realized,
        executionMode: closeMode,
      });
      const { recordOrderEvent } = await import("./order-events.server");
      await recordOrderEvent({
        pair: dto.pair,
        strategyId: dto.strategyId,
        side: dto.direction,
        status: "closed",
        stage: "lifecycle",
        positionId: dto.id,
        environmentCode: dto.environmentCode,
        simulated: dto.simulated,
        entryPrice: dto.entryPrice,
        takeProfit: decision.takeProfit,
        stopLoss: decision.stopLoss,
        notionalUsd: dto.notionalUsd,
        confidence: dto.confidence,
        regime: dto.regimeAtEntry,
        reasonDetail: reason,
        payload: {
          outcome: hitTp ? "take_profit" : "stop_loss",
          ...realizedTelemetryTrace(dto, price, breakdown),
          ...executionModeTrace({ environmentCode: dto.environmentCode, mode: closeMode, executed: true }),
        },
      });
      await emitNotification({
        category: hitTp ? "tp_hit" : "sl_hit",
        title: `${dto.pair} · ${hitTp ? "TP touché" : "SL touché"}`,
        message: `${dto.strategyId} clôturé à ${price} · PnL net ${realized.toFixed(2)} USD`,
        pair: dto.pair,
        strategyId: dto.strategyId,
      });
      await emitNotification({
        category: "position_closed",
        title: `${dto.pair} · trade fermé`,
        message: `${dto.strategyId} · ${reason} · PnL net ${realized.toFixed(2)} USD`,
        pair: dto.pair,
        strategyId: dto.strategyId,
      });
      result.closed += 1;
      continue;
    }

    await supabaseAdmin
      .from("positions")
      .update({
        current_price: price,
        take_profit: decision.takeProfit,
        stop_loss: decision.stopLoss,
        protection_phase: decision.phase,
        peak_price: peak,
        trough_price: trough,
        unrealized_pnl_usd: realizedBreakdown(dto, price).netUsd,
      })
      .eq("id", dto.id);
    result.updated += 1;

    if (decision.changed) {
      result.protectionMoves += 1;
      for (const event of decision.events) {
        await addEvent(dto.id, event.type, event.message, { price, gainPercent: decision.gainPercent });
        const category =
          event.type === "break_even"
            ? "break_even"
            : event.type === "trailing"
              ? "trailing"
              : event.type === "tp_extended"
                ? "tp_extended"
                : event.type === "early_exit"
                  ? "early_exit"
                  : null;
        if (category) {
          await emitNotification({
            category,
            title: `${dto.pair} · ${category === "break_even" ? "break-even" : category === "trailing" ? "trailing" : category === "tp_extended" ? "TP étendu" : "sortie anticipée"}`,
            message: `${dto.strategyId} : ${event.message}`,
            pair: dto.pair,
            strategyId: dto.strategyId,
          });
        }
      }
      await runtimeLog({
        category: "signals",
        eventCode: "position_protection_updated",
        message: `${dto.pair} / ${dto.strategyId} : ${decision.reasons.join(" · ")}`,
        payload: { phase: decision.phase, stopLoss: decision.stopLoss, takeProfit: decision.takeProfit },
      });
    }
  }

  return result;
}

export interface PositionsSummary {
  openCount: number;
  closedCount: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  bestPair: string | null;
}

export async function positionsSummary(): Promise<PositionsSummary> {
  const [open, closed] = await Promise.all([listPositions("open", 200), listPositions("closed", 200)]);
  const unrealized = open.reduce((acc, p) => acc + p.unrealizedPnlUsd, 0);
  const realized = closed.reduce((acc, p) => acc + (p.realizedPnlUsd ?? 0), 0);
  const best = [...open].sort((a, b) => b.unrealizedPnlUsd - a.unrealizedPnlUsd)[0] ?? null;
  return {
    openCount: open.length,
    closedCount: closed.length,
    unrealizedPnlUsd: Number(unrealized.toFixed(2)),
    realizedPnlUsd: Number(realized.toFixed(2)),
    bestPair: best?.pair ?? null,
  };
}

export { latentGainPercent };

/* --------------------------------------------------- clôture forcée (urgence) */

/** Clôture immédiate au prix courant connu (arrêt d'urgence). */
export async function forceClosePosition(positionId: string, reason: string): Promise<{ realizedPnlUsd: number } | null> {
  const { data } = await supabaseAdmin.from("positions").select("*").eq("id", positionId).maybeSingle();
  if (!data) return null;
  const dto = toDto(data as Row);
  if (dto.status === "closed") return null;

  const price = dto.currentPrice > 0 ? dto.currentPrice : dto.entryPrice;
  const breakdown = realizedBreakdown(dto, price);
  const realized = breakdown.netUsd;
  await supabaseAdmin
    .from("positions")
    .update({
      status: "closed",
      ...closureColumns(dto, price, breakdown),
      close_reason: reason,
      closed_at: new Date().toISOString(),
    })
    .eq("id", dto.id);

  await addEvent(dto.id, "force_closed", `${reason} à ${price}`, {
    ...realizedTelemetryTrace(dto, price, breakdown),
  });
  const { recordTradeOutcome } = await import("./domain/confidence-store.server");
  await recordTradeOutcome({
    pair: dto.pair,
    strategy: dto.strategyId,
    realizedPnlUsd: realized,
    executionMode: resolveExecutionMode(dto.environmentCode),
  });
  await emitNotification({
    category: "position_closed",
    priority: "CRITICAL",
    title: `${dto.pair} · clôture forcée`,
    message: `${dto.strategyId} · ${reason} · PnL net ${realized.toFixed(2)} USD`,
    pair: dto.pair,
    strategyId: dto.strategyId,
  });
  return { realizedPnlUsd: realized };
}

/* ------------------------------------------------------------ freeze moteur */

export interface TradeCapacity {
  openCount: number;
  capacity: number;
  frozen: boolean;
  reason: string | null;
}

/**
 * Capacité maximale d'ordres simultanés : une position par paire suivie, et
 * jamais plus que ce que le capital activé permet de financer.
 * Quand la totalité des ordres possibles est en cours, le moteur est gelé.
 */
export async function evaluateTradeFreeze(input: {
  entryAmountUsd?: number;
  usableCapitalUsd?: number;
}): Promise<TradeCapacity> {
  const { TRACKED_PAIRS } = await import("./domain/strategies");
  const maxByPairs = TRACKED_PAIRS.length;
  const entry = input.entryAmountUsd ?? 0;
  const usable = input.usableCapitalUsd ?? 0;
  const maxByCapital = entry > 0 && usable > 0 ? Math.floor(usable / entry) : maxByPairs;
  const capacity = Math.max(0, Math.min(maxByPairs, maxByCapital));

  const { count } = await supabaseAdmin.from("positions").select("id", { count: "exact", head: true }).eq("status", "open");
  const openCount = count ?? 0;
  const frozen = openCount >= capacity;

  return {
    openCount,
    capacity,
    frozen,
    reason: frozen
      ? `Freeze actif : ${openCount}/${capacity} ordres simultanés déjà en cours, aucun nouveau trade n'est tenté.`
      : null,
  };
}
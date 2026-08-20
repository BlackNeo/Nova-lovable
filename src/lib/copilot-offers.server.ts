/**
 * Persistance des recommandations Co-pilot (mode "offer").
 * Une offre est un CONSEIL : elle n'ouvre rien tant qu'une décision
 * (utilisateur ou mode auto favored) n'a pas été prise.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import {
  DEFAULT_AUTO_FAVORED_PROFILE,
  OFFER_TTL_MINUTES,
  type AutoFavoredProfile,
  type CopilotOffer,
  type CopilotOfferStatus,
} from "./domain/copilot-offer";

type OfferRow = {
  id: string;
  pair: string;
  strategy_id: string;
  regime: string | null;
  status: string;
  expected_net_pnl_usd: number;
  confidence: number;
  required_confidence: number;
  soft_passed: string[];
  copilot_reason: string | null;
  entry_price: number;
  notional_usd: number;
  size_reduction_factor: number;
  decision_payload: unknown;
  environment_code: string;
  expires_at: string;
  created_at: string;
  decided_at: string | null;
  decision_note: string | null;
  position_id: string | null;
};

function numberOf(payload: Record<string, unknown> | null, key: string): number | null {
  const value = payload?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toOffer(row: OfferRow): CopilotOffer {
  const payload = (row.decision_payload ?? null) as Record<string, unknown> | null;
  return {
    id: row.id,
    pair: row.pair,
    strategy: row.strategy_id,
    regime: row.regime,
    status: row.status as CopilotOfferStatus,
    expectedNetPnlUsd: Number(row.expected_net_pnl_usd),
    confidence: Number(row.confidence),
    requiredConfidence: Number(row.required_confidence),
    softPassed: row.soft_passed ?? [],
    copilotReason: row.copilot_reason,
    entryPrice: Number(row.entry_price),
    notionalUsd: Number(row.notional_usd),
    sizeReductionFactor: Number(row.size_reduction_factor),
    takeProfit: numberOf(payload, "takeProfit"),
    stopLoss: numberOf(payload, "stopLoss"),
    environmentCode: row.environment_code,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note,
    positionId: row.position_id,
  };
}

export interface CreateOfferInput {
  pair: string;
  strategy: string;
  regime?: string | null;
  cycleId?: string | null;
  environmentCode: string;
  expectedNetPnlUsd: number;
  confidence: number;
  requiredConfidence: number;
  softPassed: string[];
  copilotReason?: string | null;
  entryPrice: number;
  notionalUsd: number;
  sizeReductionFactor?: number;
  decisionPayload?: Record<string, unknown>;
  autoModeEvaluation?: Record<string, unknown>;
}

/** Crée une recommandation en attente de décision. */
export async function createPendingOffer(input: CreateOfferInput): Promise<CopilotOffer | null> {
  const { data, error } = await supabaseAdmin
    .from("copilot_offers")
    .insert({
      pair: input.pair,
      strategy_id: input.strategy,
      regime: input.regime ?? null,
      cycle_id: input.cycleId ?? null,
      environment_code: input.environmentCode,
      status: "pending",
      expected_net_pnl_usd: Number(input.expectedNetPnlUsd.toFixed(4)),
      confidence: input.confidence,
      required_confidence: input.requiredConfidence,
      soft_passed: input.softPassed,
      copilot_reason: input.copilotReason ?? null,
      entry_price: input.entryPrice,
      notional_usd: Number(input.notionalUsd.toFixed(2)),
      size_reduction_factor: input.sizeReductionFactor ?? 1,
      decision_payload: (input.decisionPayload ?? {}) as never,
      auto_mode_evaluation: (input.autoModeEvaluation ?? {}) as never,
      expires_at: new Date(Date.now() + OFFER_TTL_MINUTES * 60_000).toISOString(),
    })
    .select("*")
    .maybeSingle();
  if (error || !data) return null;
  return toOffer(data as unknown as OfferRow);
}

/** Bascule en `expired` toutes les recommandations dont le prix est périmé. */
export async function expireStaleOffers(): Promise<void> {
  await supabaseAdmin
    .from("copilot_offers")
    .update({ status: "expired" })
    .eq("status", "pending")
    .lt("expires_at", new Date().toISOString());
}

export async function listOffers(params: { statuses?: CopilotOfferStatus[]; limit?: number } = {}): Promise<CopilotOffer[]> {
  await expireStaleOffers();
  const query = supabaseAdmin
    .from("copilot_offers")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(params.limit ?? 20);
  const { data } = params.statuses?.length ? await query.in("status", params.statuses) : await query;
  return ((data ?? []) as unknown as OfferRow[]).map(toOffer);
}

export async function getOffer(id: string): Promise<CopilotOffer | null> {
  const { data } = await supabaseAdmin.from("copilot_offers").select("*").eq("id", id).maybeSingle();
  return data ? toOffer(data as unknown as OfferRow) : null;
}

export async function markOfferDecided(params: {
  id: string;
  status: Exclude<CopilotOfferStatus, "pending">;
  userId?: string | null;
  note?: string | null;
  positionId?: string | null;
}): Promise<void> {
  await supabaseAdmin
    .from("copilot_offers")
    .update({
      status: params.status,
      decided_at: new Date().toISOString(),
      decided_by: params.userId ?? null,
      decision_note: params.note ?? null,
      position_id: params.positionId ?? null,
    })
    .eq("id", params.id);
}

/** Exécutions automatiques comptabilisées sur la dernière heure (quota du profil). */
export async function countAutoExecutionsLastHour(): Promise<number> {
  const since = new Date(Date.now() - 3_600_000).toISOString();
  const { count } = await supabaseAdmin
    .from("copilot_offers")
    .select("id", { count: "exact", head: true })
    .eq("status", "executed")
    .gte("decided_at", since);
  return count ?? 0;
}

/**
 * POINT D'EXTENSION : résolution serveur du profil "mode auto favored".
 * Aujourd'hui le moteur renvoie toujours le profil désactivé, donc aucune
 * exécution automatique n'a lieu. Pour brancher le mode auto plus tard,
 * il suffit de lire ici la configuration persistée (table de configuration
 * moteur) et de renvoyer le profil correspondant : `shouldAutoExecuteOffer`
 * fait déjà tout le contrôle de risque.
 */
export async function resolveAutoFavoredProfile(): Promise<AutoFavoredProfile> {
  return DEFAULT_AUTO_FAVORED_PROFILE;
}
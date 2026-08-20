import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { CopilotOffer } from "./domain/copilot-offer";

const READ_PERMISSIONS = ["production.read", "config.read", "strategies.read", "logs.read"];
const WRITE_PERMISSIONS = ["production.write", "config.write", "environment.write"];

export const listCopilotOffers = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ limit: z.number().min(1).max(50).optional() }).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<CopilotOffer[]> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { listOffers } = await import("./copilot-offers.server");
    return listOffers({ limit: data.limit ?? 12 });
  });

export const dismissCopilotOffer = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const { requireAnyPermission, audit } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { markOfferDecided, getOffer } = await import("./copilot-offers.server");
    const offer = await getOffer(data.id);
    if (!offer || offer.status !== "pending") return { ok: false };
    await markOfferDecided({
      id: data.id,
      status: "dismissed",
      userId: context.userId,
      note: "Recommandation ignorée manuellement.",
    });
    await audit({
      actor,
      action: "copilot_offer.dismissed",
      targetType: "copilot_offer",
      targetId: data.id,
      after: { pair: offer.pair, strategy: offer.strategy },
    });
    return { ok: true };
  });

export const executeCopilotOffer = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<{ ok: boolean; message: string }> => {
    const { requireAnyPermission, audit, runtimeLog } = await import("./rbac.server");
    const actor = await requireAnyPermission(context.userId, WRITE_PERMISSIONS);
    const { getOffer, markOfferDecided } = await import("./copilot-offers.server");
    const offer = await getOffer(data.id);
    if (!offer) return { ok: false, message: "Recommandation introuvable." };
    if (offer.status !== "pending") return { ok: false, message: "Recommandation déjà traitée." };
    const { isOfferExpired } = await import("./domain/copilot-offer");
    if (isOfferExpired(offer)) {
      await markOfferDecided({ id: offer.id, status: "expired", note: "Expirée avant exécution." });
      return { ok: false, message: "Recommandation expirée : prix trop ancien." };
    }

    // Prix rafraîchi au moment de la décision, TP/SL conservés en pourcentage.
    const { getCachedTicker } = await import("./market.server");
    const ticker = await getCachedTicker(offer.pair);
    const entryPrice = ticker?.lastPrice && ticker.lastPrice > 0 ? ticker.lastPrice : offer.entryPrice;
    const tpRatio = offer.takeProfit ? offer.takeProfit / offer.entryPrice : 1.008;
    const slRatio = offer.stopLoss ? offer.stopLoss / offer.entryPrice : 0.995;

    const { openPosition } = await import("./positions.server");
    const opened = await openPosition({
      pair: offer.pair,
      strategyId: offer.strategy,
      direction: "long",
      entryPrice,
      takeProfit: entryPrice * tpRatio,
      stopLoss: entryPrice * slRatio,
      notionalUsd: offer.notionalUsd,
      feeRate: 0.001,
      estimatedFeesUsd: Number((offer.notionalUsd * 0.001 * 2).toFixed(4)),
      estimatedSlippageUsd: 0,
      regimeAtEntry: offer.regime ?? "NEUTRAL",
      confidence: offer.confidence,
      entryReason: `Recommandation Co-pilot exécutée manuellement (${offer.strategy})`,
      environmentCode: offer.environmentCode,
      // Traçabilité additive décision → résultat réalisé.
      expectedNetPnlUsd: offer.expectedNetPnlUsd,
      strategyDecisionKey: `${offer.pair}|${offer.strategy}`,
    });
    if (!opened) {
      return { ok: false, message: "Ouverture refusée : position déjà ouverte ou plan invalide." };
    }

    await markOfferDecided({
      id: offer.id,
      status: "executed",
      userId: context.userId,
      note: "Exécution manuelle depuis la carte de recommandation.",
      positionId: opened.id,
    });
    await runtimeLog({
      level: "info",
      category: "signals",
      eventCode: "copilot_offer_executed",
      message: `${offer.pair} / ${offer.strategy} : recommandation Co-pilot exécutée manuellement.`,
      payload: { offerId: offer.id, notionalUsd: offer.notionalUsd, confidence: offer.confidence },
    });
    await audit({
      actor,
      action: "copilot_offer.executed",
      targetType: "copilot_offer",
      targetId: offer.id,
      after: { pair: offer.pair, strategy: offer.strategy, positionId: opened.id },
    });
    return { ok: true, message: `${offer.pair} : position simulée ouverte.` };
  });
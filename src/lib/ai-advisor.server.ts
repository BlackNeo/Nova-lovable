/**
 * Module AI : conseiller de risque temps réel.
 *
 * Lit l'état canonique (solde, positions, garde-fous) et le flux d'événements
 * d'ordres, puis demande à Lovable AI un recalcul argumenté des limites de
 * risque, de la sélection de stratégies et du niveau de risque global.
 * Le module est STRICTEMENT consultatif : il ne modifie jamais la config.
 */

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, NoObjectGeneratedError, Output } from "ai";
import { z } from "zod";

export interface AiAdvice {
  generatedAt: string;
  riskLevel: "faible" | "modéré" | "élevé" | "critique";
  headline: string;
  summary: string;
  limits: { label: string; current: string; suggested: string; rationale: string }[];
  strategies: { strategyId: string; action: string; rationale: string }[];
  actions: string[];
}

const schema = z.object({
  riskLevel: z.enum(["faible", "modéré", "élevé", "critique"]),
  headline: z.string(),
  summary: z.string(),
  limits: z.array(
    z.object({ label: z.string(), current: z.string(), suggested: z.string(), rationale: z.string() }),
  ),
  strategies: z.array(z.object({ strategyId: z.string(), action: z.string(), rationale: z.string() })),
  actions: z.array(z.string()),
});

function gateway(apiKey: string) {
  return createOpenAICompatible({
    name: "lovable",
    baseURL: "https://ai.gateway.lovable.dev/v1",
    headers: { "Lovable-API-Key": apiKey, "X-Lovable-AIG-SDK": "vercel-ai-sdk" },
  });
}

/** Construit le contexte machine envoyé au modèle (aucun secret provider). */
export async function buildAdvisorContext() {
  const { readCanonicalState } = await import("./providers/sync.server");
  const { getEngineStatus } = await import("./engine.server");
  const { readSupervision } = await import("./supervision.server");
  const { buildOrderEventFeed } = await import("./order-events.server");
  const { listPositions } = await import("./positions.server");

  const [canonical, engine, supervision, feed, open] = await Promise.all([
    readCanonicalState(),
    getEngineStatus(),
    readSupervision(),
    buildOrderEventFeed({ limit: 200, sinceHours: 24 }),
    listPositions("open", 50),
  ]);

  return {
    provider: {
      code: canonical.providerCode,
      quoteCurrency: canonical.quoteCurrency,
      connectionState: canonical.connectionState,
      driftPct: canonical.driftPct,
      tradingBlocked: canonical.tradingBlocked,
      lastSyncAt: canonical.lastSyncAt,
      balances: canonical.balances.slice(0, 10),
    },
    engine: {
      phase: engine.phase,
      openCount: engine.openCount,
      capacity: engine.capacity,
      stateReason: engine.stateReason,
    },
    supervision: {
      runState: supervision.runState,
      dailyRealizedPnlUsd: supervision.dailyRealizedPnlUsd,
      dailyLossLimitUsd: supervision.dailyLossLimitUsd,
      dailyLossBreached: supervision.dailyLossBreached,
      defaultCooldownMinutes: supervision.defaultCooldownMinutes,
      autoStopHours: supervision.autoStopHours,
      cooldowns: supervision.cooldowns.length,
    },
    funnel: feed.counters.byStatus,
    executed: feed.counters.executed,
    nonExecuted: feed.counters.nonExecuted,
    topReasons: feed.counters.byReason.slice(0, 8).map((r) => ({ label: r.label, count: r.count, pairs: r.pairs })),
    byStrategy: feed.counters.byStrategy.slice(0, 10),
    byPair: feed.counters.byPair.slice(0, 10),
    openPositions: open.map((p) => ({
      pair: p.pair,
      strategyId: p.strategyId,
      notionalUsd: p.notionalUsd,
      unrealizedPnlUsd: p.unrealizedPnlUsd,
    })),
  };
}

const SYSTEM = `Tu es l'analyste risque d'un cockpit de trading Binance Spot en USDC.
Tu reçois l'état temps réel du moteur (solde, entonnoir d'ordres, motifs de blocage, garde-fous, positions ouvertes).
Objectif : recalculer les LIMITES de risque, la sélection des STRATÉGIES et le NIVEAU DE RISQUE global.
Règles : réponds uniquement en français, sois concret et chiffré, jamais plus de 5 limites, 5 stratégies et 5 actions.
Chaque suggestion doit s'appuyer sur une donnée du contexte. N'invente aucune donnée absente.
Tu es consultatif : tu ne modifies rien, tu proposes.`;

export async function generateAiAdvice(): Promise<AiAdvice> {
  const apiKey = process.env["LOVABLE_API_KEY"];
  if (!apiKey) throw new Error("Module AI indisponible : clé Lovable AI absente.");

  const context = await buildAdvisorContext();
  const model = gateway(apiKey)("google/gemini-3.5-flash");

  const fallback = (text?: string): AiAdvice => {
    try {
      const parsed = schema.parse(JSON.parse(text ?? ""));
      return { generatedAt: new Date().toISOString(), ...parsed };
    } catch {
      throw new Error("Le module AI n'a pas renvoyé d'analyse exploitable.");
    }
  };

  try {
    const { output } = await generateText({
      model,
      system: SYSTEM,
      output: Output.object({ schema }),
      prompt: `Voici l'état temps réel du cockpit (JSON) :\n${JSON.stringify(context)}`,
    });
    return {
      generatedAt: new Date().toISOString(),
      ...output,
      limits: output.limits.slice(0, 5),
      strategies: output.strategies.slice(0, 5),
      actions: output.actions.slice(0, 5),
    };
  } catch (error) {
    if (NoObjectGeneratedError.isInstance(error)) return fallback(error.text);
    const message = error instanceof Error ? error.message : "erreur inconnue";
    if (message.includes("429")) throw new Error("Module AI saturé (limite de débit) : réessayez dans un instant.");
    if (message.includes("402")) throw new Error("Crédits AI épuisés : rechargez votre espace de travail.");
    throw new Error(`Module AI indisponible : ${message}`);
  }
}

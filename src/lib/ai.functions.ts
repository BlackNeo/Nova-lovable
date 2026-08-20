import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { AiAdvice } from "./ai-advisor.server";

const READ_PERMISSIONS = ["production.read", "config.read", "strategies.read"];

/** Analyse AI temps réel des limites, stratégies et du niveau de risque. */
export const getAiRiskAdvice = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({}).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AiAdvice> => {
    const { requireAnyPermission, runtimeLog } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { generateAiAdvice } = await import("./ai-advisor.server");
    const advice = await generateAiAdvice();
    await runtimeLog({
      level: "info",
      category: "production",
      eventCode: "ai_risk_advice",
      message: `Analyse AI générée · risque ${advice.riskLevel} — ${advice.headline}`,
    });
    return advice;
  });

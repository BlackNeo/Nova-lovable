import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import type { SimulationStoreDto } from "./simulation.server";

const READ_PERMISSIONS = ["simulation.read", "strategies.read", "config.read", "production.read"];

export const getSimulationStore = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ closedLimit: z.number().min(1).max(200).optional() }).parse(input ?? {}))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }): Promise<SimulationStoreDto> => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, READ_PERMISSIONS);
    const { buildSimulationStore } = await import("./simulation.server");
    return buildSimulationStore(data.closedLimit ?? 60);
  });
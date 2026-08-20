import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const providerCode = z.enum(["bitpanda_fusion", "binance"]);

/** Liste des providers disponibles + provider actif (aucun secret exposé). */
export const listTradingProviders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, ["provider.metadata.read", "provider.secret.write"]);
    const { listProviders } = await import("./providers/registry.server");
    return listProviders();
  });

/** Store canonique unique : soldes, ordres, positions, règles, blocage. */
export const getCanonicalProviderState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, ["provider.metadata.read", "provider.secret.write"]);
    const { readCanonicalState } = await import("./providers/sync.server");
    return readCanonicalState();
  });

/** Synchronisation temps réel du provider actif. */
export const syncActiveProviderState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, ["provider.sync.run", "provider.metadata.read"]);
    const { syncActiveProvider } = await import("./providers/sync.server");
    return syncActiveProvider();
  });

/** Sélection du provider actif : une seule source de vérité à la fois. */
export const selectActiveProvider = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ providerCode }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { requirePermission, audit, runtimeLog } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "provider.secret.write");
    const { setActiveProvider } = await import("./providers/registry.server");
    const { syncActiveProvider } = await import("./providers/sync.server");

    await setActiveProvider(data.providerCode);
    await audit({ actor, action: "provider.active.changed", targetType: "provider", targetId: data.providerCode });
    await runtimeLog({ category: "provider", eventCode: "provider.active.changed", message: `Provider actif : ${data.providerCode}.` });
    return syncActiveProvider();
  });

/** Enregistrement des credentials Binance (clé + secret) dans le coffre chiffré. */
export const saveBinanceCredentials = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        apiKey: z.string().trim().min(8).max(256),
        apiSecret: z.string().trim().min(8).max(256),
        apiBaseUrl: z.string().trim().url().max(300).optional(),
      })
      .parse(input),
  )
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { requirePermission, audit, runtimeLog } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "provider.secret.write");
    const { storeProviderSecret } = await import("./vault.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    await storeProviderSecret("binance", JSON.stringify({ apiKey: data.apiKey, apiSecret: data.apiSecret }), actor.userId);
    await supabaseAdmin
      .from("provider_registry")
      .update({
        api_base_url: data.apiBaseUrl ?? "https://api.binance.com",
        connection_status: "configured",
        last_error: null,
      })
      .eq("provider_code", "binance");

    await audit({ actor, action: "provider.secret.saved", targetType: "provider", targetId: "binance" });
    await runtimeLog({ category: "provider", eventCode: "provider.secret.saved", message: "Credentials Binance enregistrés." });
    return { ok: true } as const;
  });

export const deleteBinanceCredentials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requirePermission, audit } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "provider.secret.write");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("provider_secrets").delete().eq("provider_name", "binance");
    await supabaseAdmin
      .from("provider_registry")
      .update({ connection_status: "not_configured", last_error: null })
      .eq("provider_code", "binance");
    await audit({ actor, action: "provider.secret.deleted", targetType: "provider", targetId: "binance" });
    return { ok: true } as const;
  });

/** Test de connexion du provider demandé, sans exposer la moindre clé. */
export const testTradingProviderConnection = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ providerCode }).parse(input))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { requirePermission, runtimeLog } = await import("./rbac.server");
    await requirePermission(context.userId, "provider.connection.test");
    const { resolveProvider, updateProviderStatus } = await import("./providers/registry.server");
    const { provider } = await resolveProvider(data.providerCode);
    const state = await provider.connect();
    await updateProviderStatus(data.providerCode, {
      connectionStatus: state.connected ? "connected" : "error",
      connectionMode: state.mode === "read_trade" ? "read_trade" : "read_only",
      lastError: state.error,
      tested: true,
    });
    await runtimeLog({
      level: state.connected ? "info" : "error",
      category: "provider",
      eventCode: "provider.connection.test",
      message: state.connected ? `Connexion ${data.providerCode} établie en ${state.latencyMs} ms.` : `Échec ${data.providerCode} : ${state.error}`,
    });
    return state;
  });
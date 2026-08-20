import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const PROVIDER_NAME = "bitpanda_fusion";
/** Part du solde libre Spot réellement activée pour le trading (stack active). */
export const DEFAULT_CAPITAL_PERCENT = 85;
export const DEFAULT_MIN_CAPITAL_USD = 20;

/** Métadonnées non sensibles du provider (jamais la clé). */
export const getProviderStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAnyPermission } = await import("./rbac.server");
    await requireAnyPermission(context.userId, ["provider.metadata.read", "provider.secret.write"]);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { hasProviderSecret } = await import("./vault.server");

    const { data } = await supabaseAdmin
      .from("provider_config_metadata")
      .select("*")
      .eq("provider_name", PROVIDER_NAME)
      .maybeSingle();

    return {
      providerName: PROVIDER_NAME,
      apiBaseUrl: data?.api_base_url ?? "https://api.fusion.bitpanda.com",
      activeEnvironment: data?.active_environment ?? "simulation",
      quoteCurrency: data?.quote_currency ?? "USD",
      connectionMode: data?.connection_mode ?? "read_only",
      connectionStatus: data?.connection_status ?? "not_configured",
      secretConfigured: await hasProviderSecret(PROVIDER_NAME),
      secretLastUpdatedAt: data?.secret_last_updated_at ?? null,
      lastConnectionTestAt: data?.last_connection_test_at ?? null,
      lastConnectionErrorSummary: data?.last_connection_error_summary ?? null,
      keyLabel: data?.key_label ?? null,
      keyScopes: data?.key_scopes ?? "read",
      accountReference: data?.account_reference ?? null,
    };
  });

export const saveProviderKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        apiKey: z.string().trim().min(8).max(512),
        apiBaseUrl: z.string().trim().url().max(300).optional(),
        keyLabel: z.string().trim().max(120).optional(),
        keyScopes: z.enum(["read", "read_trade"]).optional(),
        accountReference: z.string().trim().max(120).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { requirePermission, audit, runtimeLog } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "provider.secret.write");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { storeProviderSecret } = await import("./vault.server");

    await storeProviderSecret(PROVIDER_NAME, data.apiKey, actor.userId);
    await supabaseAdmin
      .from("provider_config_metadata")
      .update({
        api_base_url: data.apiBaseUrl ?? "https://api.fusion.bitpanda.com",
        key_label: data.keyLabel ?? null,
        key_scopes: data.keyScopes ?? "read",
        account_reference: data.accountReference ?? null,
        connection_mode: data.keyScopes === "read_trade" ? "read_trade" : "read_only",
        secret_configured: true,
        secret_last_updated_at: new Date().toISOString(),
        secret_last_updated_by: actor.userId,
        connection_status: "configured",
        updated_at: new Date().toISOString(),
      })
      .eq("provider_name", PROVIDER_NAME);

    await audit({ actor, action: "provider.secret.saved", targetType: "provider", targetId: PROVIDER_NAME });
    await runtimeLog({ eventCode: "provider.secret.saved", message: "Clé API provider mise à jour.", category: "provider" });
    return { ok: true } as const;
  });

export const deleteProviderKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requirePermission, audit } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "provider.secret.write");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("provider_secrets").delete().eq("provider_name", PROVIDER_NAME);
    await supabaseAdmin
      .from("provider_config_metadata")
      .update({
        secret_configured: false,
        secret_last_updated_at: null,
        connection_status: "not_configured",
        last_connection_error_summary: null,
      })
      .eq("provider_name", PROVIDER_NAME);
    await audit({ actor, action: "provider.secret.deleted", targetType: "provider", targetId: PROVIDER_NAME });
    return { ok: true } as const;
  });

/** Test de connexion réel : exécuté côté backend, résultat sans secret. */
export const testProviderConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requirePermission, audit, runtimeLog, sanitizeError } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "provider.connection.test");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getApiKeyOrThrow, probeBitpanda } = await import("./bitpanda.server");

    const started = Date.now();
    try {
      const { data: meta } = await supabaseAdmin
        .from("provider_config_metadata")
        .select("api_base_url")
        .eq("provider_name", PROVIDER_NAME)
        .maybeSingle();
      const baseUrl = meta?.api_base_url ?? "https://api.fusion.bitpanda.com";
      const apiKey = await getApiKeyOrThrow();
      const probe = await probeBitpanda(baseUrl, apiKey);
      const latency = Date.now() - started;
      const ok = probe.accountReachable || probe.balancesReachable;
      const message = ok
        ? `Connexion établie en ${latency} ms.`
        : `Échec : ${probe.errors[0] ?? "provider injoignable"}.`;

      await supabaseAdmin
        .from("provider_config_metadata")
        .update({
          last_connection_test_at: new Date().toISOString(),
          last_connection_test_by: actor.userId,
          connection_status: ok ? "connected" : "error",
          last_connection_error_summary: ok ? null : message,
          updated_at: new Date().toISOString(),
        })
        .eq("provider_name", PROVIDER_NAME);

      await audit({
        actor,
        action: "provider.connection.tested",
        targetType: "provider",
        targetId: PROVIDER_NAME,
        after: { ok },
      });
      await runtimeLog({
        level: ok ? "info" : "error",
        category: "provider",
        eventCode: "provider.connection.test",
        message,
        payload: { latencyMs: latency, endpoints: { account: probe.accountReachable, balances: probe.balancesReachable, pairs: probe.pairsReachable } },
      });

      return { ok, message, latencyMs: latency, errors: probe.errors } as const;
    } catch (error) {
      const message = sanitizeError(error);
      await runtimeLog({ level: "error", category: "provider", eventCode: "provider.connection.test", message });
      return { ok: false, message, latencyMs: Date.now() - started, errors: [message] } as const;
    }
  });

export interface CanonicalPairDto {
  providerSymbol: string;
  base: string;
  quote: string;
  active: boolean;
  minNotionalUsd: number;
  tickSize: number;
  lastPrice: number;
}

export interface CanonicalStateDto {
  providerName: string;
  quoteCurrency: string;
  grossBalanceUsd: number;
  lockedBalanceUsd: number;
  freeTradableBalanceUsd: number;
  openExposureUsd: number;
  selectedCapitalUsd: number;
  usableCapitalUsd: number;
  pairs: CanonicalPairDto[];
  syncStatus: "synced" | "error";
  lastSyncAt: string;
  latencyMs: number;
  environmentCode: string;
  error: string | null;
}

/** Synchronisation canonique du PROVIDER ACTIF : aucune balance locale, aucune valeur héritée. */
export const syncCanonicalState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CanonicalStateDto> => {
    const { requireAnyPermission, runtimeLog, sanitizeError } = await import("./rbac.server");
    await requireAnyPermission(context.userId, ["provider.sync.run", "provider.metadata.read"]);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { syncActiveProvider } = await import("./providers/sync.server");
    const market = await import("./market.server");
    const { TRACKED_PAIRS } = await import("./domain/strategies");

    const started = Date.now();
    const environmentCode =
      (
        await supabaseAdmin
          .from("provider_config_metadata")
          .select("active_environment")
          .eq("provider_name", PROVIDER_NAME)
          .maybeSingle()
      ).data?.active_environment ?? "simulation";

    try {
      const state = await syncActiveProvider();
      if (state.connectionState !== "connected") throw new Error(state.lastError ?? "Provider actif non connecté.");
      if (state.tradingBlocked) throw new Error(state.blockReason ?? "Trading bloqué : écart de balance détecté.");

      const tickers = await Promise.all(TRACKED_PAIRS.map((pair) => market.getCachedTicker(pair)));
      const priceByPair = new Map(tickers.filter((t) => t !== null).map((t) => [t!.pair, t!.lastPrice]));
      const pairs: CanonicalPairDto[] = state.rules
        .filter((rule) => (TRACKED_PAIRS as readonly string[]).includes(rule.pair))
        .map((rule) => ({
          providerSymbol: rule.pair,
          base: rule.base,
          quote: state.quoteCurrency,
          active: rule.active,
          minNotionalUsd: rule.minNotional,
          tickSize: rule.tickSize,
          lastPrice: priceByPair.get(rule.pair) ?? 0,
        }));

      const selectedCapitalUsd = Number(((state.freeBalanceUsd * DEFAULT_CAPITAL_PERCENT) / 100).toFixed(2));
      const usableCapitalUsd = selectedCapitalUsd >= DEFAULT_MIN_CAPITAL_USD ? selectedCapitalUsd : 0;

      await runtimeLog({
        category: "sync",
        eventCode: "sync.completed",
        message: `Synchronisation ${state.providerLabel} confirmée.`,
        payload: { latencyMs: state.latencyMs, pairs: pairs.length, providerCode: state.providerCode },
      });

      return {
        providerName: state.providerCode,
        quoteCurrency: state.quoteCurrency,
        grossBalanceUsd: state.grossBalanceUsd,
        lockedBalanceUsd: state.lockedBalanceUsd,
        freeTradableBalanceUsd: state.freeBalanceUsd,
        openExposureUsd: state.openExposureUsd,
        selectedCapitalUsd,
        usableCapitalUsd,
        pairs,
        syncStatus: "synced",
        lastSyncAt: state.lastSyncAt ?? new Date().toISOString(),
        latencyMs: state.latencyMs || Date.now() - started,
        environmentCode,
        error: null,
      };
    } catch (error) {
      const message = sanitizeError(error);
      await runtimeLog({ level: "error", category: "sync", eventCode: "sync.failed", message });
      const { getActiveProviderCode } = await import("./providers/registry.server");
      const { quoteForProvider } = await import("./providers/quote");
      const activeCode = await getActiveProviderCode().catch(() => "bitpanda_fusion" as const);
      return {
        providerName: activeCode,
        quoteCurrency: quoteForProvider(activeCode),
        grossBalanceUsd: 0,
        lockedBalanceUsd: 0,
        freeTradableBalanceUsd: 0,
        openExposureUsd: 0,
        selectedCapitalUsd: 0,
        usableCapitalUsd: 0,
        pairs: [],
        syncStatus: "error",
        lastSyncAt: new Date().toISOString(),
        latencyMs: Date.now() - started,
        environmentCode,
        error: message,
      };
    }
  });
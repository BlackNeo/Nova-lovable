/**
 * ActiveProviderSyncService — synchronise le provider actif et alimente
 * l'unique store canonique (canonical_provider_state).
 * Aucun fallback legacy ni simulation quand un provider live est connecté.
 */

import { supabaseAdmin } from "@/integrations/supabase/client.server";

import { runtimeLog } from "../rbac.server";
import { resolveProvider, updateProviderStatus } from "./registry.server";
import { quoteForProvider } from "./quote";
import { CASH_ASSETS } from "./types";
import type { ExchangeRule, ProviderBalance, ProviderCode, ProviderOrder, ProviderPosition } from "./types";

export const DRIFT_TOLERANCE_PCT = 1;
/** Liste unique de cash convertible (source : providers/types.ts). */
const QUOTE_ASSETS: readonly string[] = CASH_ASSETS;

export interface CanonicalProviderStateDto {
  providerCode: ProviderCode;
  providerLabel: string;
  connectionState: "connected" | "disconnected" | "error";
  quoteCurrency: string;
  tradingBlocked: boolean;
  blockReason: string | null;
  balances: ProviderBalance[];
  orders: ProviderOrder[];
  positions: ProviderPosition[];
  rules: ExchangeRule[];
  grossBalanceUsd: number;
  lockedBalanceUsd: number;
  freeBalanceUsd: number;
  openExposureUsd: number;
  internalBalanceUsd: number;
  driftPct: number;
  latencyMs: number;
  resyncCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
}

function toArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** Lecture pure du store canonique (aucun appel réseau). */
export async function readCanonicalState(): Promise<CanonicalProviderStateDto> {
  const { data } = await supabaseAdmin.from("canonical_provider_state").select("*").eq("singleton", true).maybeSingle();
  const { PROVIDER_LABELS } = await import("./types");
  const code = (data?.provider_code ?? "bitpanda_fusion") as ProviderCode;
  return {
    providerCode: code,
    providerLabel: PROVIDER_LABELS[code] ?? code,
    connectionState: (data?.connection_state ?? "disconnected") as CanonicalProviderStateDto["connectionState"],
    quoteCurrency: data?.quote_currency ?? "USD",
    tradingBlocked: data?.trading_blocked ?? false,
    blockReason: data?.block_reason ?? null,
    balances: toArray<ProviderBalance>(data?.balances_json),
    orders: toArray<ProviderOrder>(data?.orders_json),
    positions: toArray<ProviderPosition>(data?.positions_json),
    rules: toArray<ExchangeRule>(data?.rules_json),
    grossBalanceUsd: Number(data?.gross_balance_usd ?? 0),
    lockedBalanceUsd: Number(data?.locked_balance_usd ?? 0),
    freeBalanceUsd: Number(data?.free_balance_usd ?? 0),
    openExposureUsd: Number(data?.open_exposure_usd ?? 0),
    internalBalanceUsd: Number(data?.internal_balance_usd ?? 0),
    driftPct: Number(data?.drift_pct ?? 0),
    latencyMs: Number(data?.latency_ms ?? 0),
    resyncCount: Number(data?.resync_count ?? 0),
    lastSyncAt: data?.last_sync_at ?? null,
    lastError: data?.last_error ?? null,
  };
}

interface Snapshot {
  balances: ProviderBalance[];
  orders: ProviderOrder[];
  positions: ProviderPosition[];
  rules: ExchangeRule[];
  grossBalanceUsd: number;
  lockedBalanceUsd: number;
  freeBalanceUsd: number;
  openExposureUsd: number;
  latencyMs: number;
}

async function captureSnapshot(): Promise<{ code: ProviderCode; label: string; quoteCurrency: string; snapshot: Snapshot }> {
  const { row, provider } = await resolveProvider();
  const started = Date.now();
  const connection = await provider.connect();
  if (!connection.connected) throw new Error(connection.error ?? "Provider non connecté.");

  const [balances, orders, positions, rules] = await Promise.all([
    provider.syncBalances(),
    provider.syncOrders().catch(() => [] as ProviderOrder[]),
    provider.syncPositions().catch(() => [] as ProviderPosition[]),
    provider.getExchangeRules().catch(() => [] as ExchangeRule[]),
  ]);

  /**
   * Devise canonique de trading : celle réellement disponible chez le provider.
   * Wallet EUR/USDC -> USDC. Aucune logique ne retombe sur USDT.
   */
  const fallbackQuote = quoteForProvider(row.providerCode);
  const quoteCurrency = provider.settlementQuote ? await provider.settlementQuote().catch(() => fallbackQuote) : fallbackQuote;

  const grossBalanceUsd = balances.reduce((acc, b) => acc + b.valuationUsd, 0);
  const settlement = balances.filter((b) => b.asset === quoteCurrency);
  const quote = settlement.length > 0 ? settlement : balances.filter((b) => QUOTE_ASSETS.includes(b.asset));
  const lockedBalanceUsd = balances.reduce((acc, b) => acc + (b.total > 0 ? (b.locked / b.total) * b.valuationUsd : 0), 0);
  const freeBalanceUsd = quote.reduce((acc, b) => acc + b.free, 0);
  const openExposureUsd = positions.reduce((acc, p) => acc + p.notionalUsd, 0);

  await updateProviderStatus(row.providerCode, {
    connectionStatus: "connected",
    connectionMode: connection.mode === "read_trade" ? "read_trade" : "read_only",
    lastError: null,
    tested: true,
  });

  return {
    code: row.providerCode,
    label: row.label,
    quoteCurrency,
    snapshot: {
      balances,
      orders,
      positions,
      rules,
      grossBalanceUsd: Number(grossBalanceUsd.toFixed(2)),
      lockedBalanceUsd: Number(lockedBalanceUsd.toFixed(2)),
      freeBalanceUsd: Number(freeBalanceUsd.toFixed(2)),
      openExposureUsd: Number(openExposureUsd.toFixed(2)),
      latencyMs: Date.now() - started,
    },
  };
}

/** Exposition interne suivie par l'application (positions ouvertes). */
async function internalExposureUsd(): Promise<number> {
  const { data } = await supabaseAdmin.from("positions").select("notional_usd").eq("status", "open");
  return Number((data ?? []).reduce((acc, row) => acc + Number(row.notional_usd ?? 0), 0).toFixed(2));
}

/**
 * Synchronisation complète du provider actif.
 * En cas d'écart entre balance interne et balance provider : resync forcée,
 * puis blocage du trading si l'écart persiste.
 */
export async function syncActiveProvider(): Promise<CanonicalProviderStateDto> {
  const previous = await readCanonicalState();
  try {
    let { code, snapshot, quoteCurrency } = await captureSnapshot();
    const internalExposure = await internalExposureUsd();
    const internalBase = Number((snapshot.freeBalanceUsd + internalExposure).toFixed(2));

    /**
     * Comparaison à périmètre identique : exposition suivie en interne vs
     * exposition rapportée par le provider. On n'évalue l'écart que si les
     * deux côtés ont réellement des positions, sinon aucun blocage.
     */
    const driftOf = (providerExposure: number) => {
      if (internalExposure <= 0 && providerExposure <= 0) return 0;
      if (internalExposure <= 0 || providerExposure <= 0) return 0;
      return (Math.abs(providerExposure - internalExposure) / internalExposure) * 100;
    };
    let drift = driftOf(snapshot.openExposureUsd);
    let resyncCount = previous.resyncCount;

    if (drift > DRIFT_TOLERANCE_PCT) {
      resyncCount += 1;
      await runtimeLog({
        level: "warn",
        category: "provider",
        eventCode: "provider.balance_drift",
        message: `Écart de balance détecté (${drift.toFixed(2)} %) — resynchronisation forcée.`,
        payload: { providerCode: code, internalExposure, providerExposure: snapshot.openExposureUsd },
      });
      const forced = await captureSnapshot();
      snapshot = forced.snapshot;
      code = forced.code;
      quoteCurrency = forced.quoteCurrency;
      drift = driftOf(snapshot.openExposureUsd);
    }

    const blocked = drift > DRIFT_TOLERANCE_PCT;
    const blockReason = blocked
      ? `Trading bloqué : écart de ${drift.toFixed(2)} % entre l'exposition interne et celle rapportée par ${code}.`
      : null;

    await supabaseAdmin
      .from("canonical_provider_state")
      .update({
        provider_code: code,
        quote_currency: quoteCurrency,
        connection_state: "connected",
        trading_blocked: blocked,
        block_reason: blockReason,
        balances_json: JSON.parse(JSON.stringify(snapshot.balances)),
        orders_json: JSON.parse(JSON.stringify(snapshot.orders)),
        positions_json: JSON.parse(JSON.stringify(snapshot.positions)),
        rules_json: JSON.parse(JSON.stringify(snapshot.rules)),
        gross_balance_usd: snapshot.grossBalanceUsd,
        locked_balance_usd: snapshot.lockedBalanceUsd,
        free_balance_usd: snapshot.freeBalanceUsd,
        open_exposure_usd: snapshot.openExposureUsd,
        internal_balance_usd: internalBase,
        drift_pct: Number(drift.toFixed(4)),
        latency_ms: snapshot.latencyMs,
        resync_count: resyncCount,
        last_sync_at: new Date().toISOString(),
        last_error: null,
      })
      .eq("singleton", true);

    if (blocked) {
      await runtimeLog({
        level: "error",
        category: "provider",
        eventCode: "provider.trading_blocked",
        message: blockReason ?? "Trading bloqué.",
      });
    }

    return await readCanonicalState();
  } catch (error) {
    const { sanitizeError } = await import("../rbac.server");
    const message = sanitizeError(error);
    const code = previous.providerCode;
    await updateProviderStatus(code, { connectionStatus: "error", lastError: message, tested: true });
    await supabaseAdmin
      .from("canonical_provider_state")
      .update({ connection_state: "error", last_error: message, trading_blocked: true, block_reason: message })
      .eq("singleton", true);
    await runtimeLog({ level: "error", category: "provider", eventCode: "provider.sync_failed", message });
    return await readCanonicalState();
  }
}
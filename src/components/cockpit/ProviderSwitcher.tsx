import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { KeyRound, PlugZap, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EmptyState, Panel, Pill, StatCard } from "./primitives";
import { useSession } from "@/hooks/use-session";
import { dateTime, usd } from "@/lib/format";
import {
  deleteBinanceCredentials,
  getCanonicalProviderState,
  listTradingProviders,
  saveBinanceCredentials,
  selectActiveProvider,
  syncActiveProviderState,
  testTradingProviderConnection,
} from "@/lib/providers.functions";

type ProviderCode = "bitpanda_fusion" | "binance";

/** Sélecteur de provider actif + état de connexion + store canonique. */
export function ProviderSwitcher() {
  const queryClient = useQueryClient();
  const { can } = useSession();
  const canManage = can("provider.secret.write");

  const fetchProviders = useServerFn(listTradingProviders);
  const fetchCanonical = useServerFn(getCanonicalProviderState);
  const runSync = useServerFn(syncActiveProviderState);
  const activate = useServerFn(selectActiveProvider);
  const testConnection = useServerFn(testTradingProviderConnection);
  const saveBinance = useServerFn(saveBinanceCredentials);
  const removeBinance = useServerFn(deleteBinanceCredentials);

  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");

  const providers = useQuery({ queryKey: ["trading-providers"], queryFn: () => fetchProviders() });
  const canonical = useQuery({
    queryKey: ["canonical-provider-state"],
    queryFn: () => fetchCanonical(),
    refetchInterval: 15_000,
    refetchIntervalInBackground: true,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["trading-providers"] });
    void queryClient.invalidateQueries({ queryKey: ["canonical-provider-state"] });
  };

  const sync = useMutation({
    mutationFn: () => runSync({}),
    onSuccess: (state) => {
      invalidate();
      if (state.tradingBlocked) toast.error(state.blockReason ?? "Trading bloqué.");
      else toast.success(`Synchronisation ${state.providerLabel} terminée (${state.latencyMs} ms).`);
    },
    onError: () => toast.error("Synchronisation impossible."),
  });

  const activateProvider = useMutation({
    mutationFn: (code: ProviderCode) => activate({ data: { providerCode: code } }),
    onSuccess: (state) => {
      invalidate();
      toast.success(`Provider actif : ${state.providerLabel}.`);
    },
    onError: () => toast.error("Changement de provider refusé."),
  });

  const test = useMutation({
    mutationFn: (code: ProviderCode) => testConnection({ data: { providerCode: code } }),
    onSuccess: (state) => {
      invalidate();
      if (state.connected) toast.success(`Connexion établie en ${state.latencyMs} ms (${state.mode}).`);
      else toast.error(state.error ?? "Connexion refusée.");
    },
    onError: () => toast.error("Test impossible."),
  });

  const saveKeys = useMutation({
    mutationFn: () => saveBinance({ data: { apiKey, apiSecret } }),
    onSuccess: () => {
      setApiKey("");
      setApiSecret("");
      invalidate();
      toast.success("Credentials Binance enregistrés côté backend.");
    },
    onError: () => toast.error("Enregistrement refusé."),
  });

  const removeKeys = useMutation({
    mutationFn: () => removeBinance({}),
    onSuccess: () => {
      invalidate();
      toast.success("Credentials Binance supprimés.");
    },
    onError: () => toast.error("Suppression refusée."),
  });

  const state = canonical.data;
  const binance = providers.data?.find((p) => p.providerCode === "binance");
  const rules = (state?.rules ?? []).filter((r) => r.active).slice(0, 12);
  const switching = activateProvider.isPending;

  return (
    <>
      <Panel
        title="Basculer de provider"
        subtitle="Un seul provider actif à la fois : balances, ordres, positions et règles proviennent de la source sélectionnée."
      >
        <div className="inline-flex rounded-full border border-border bg-surface-2 p-1">
          {(providers.data ?? []).map((p) => (
            <button
              key={p.providerCode}
              type="button"
              onClick={() => {
                if (!p.isActive && canManage) activateProvider.mutate(p.providerCode);
              }}
              disabled={switching || !canManage || p.isActive}
              className={
                p.isActive
                  ? "rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground"
                  : "rounded-full px-4 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
              }
            >
              {p.label}
            </button>
          ))}
        </div>
        {!canManage ? (
          <p className="mt-2 text-xs text-muted-foreground">Votre rôle ne permet pas de changer le provider actif.</p>
        ) : null}
      </Panel>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Provider actif"
          value={state?.providerLabel ?? "…"}
          tone={state?.connectionState === "connected" ? "success" : state?.connectionState === "error" ? "danger" : "info"}
          hint={state?.lastSyncAt ? `Synchro ${dateTime(state.lastSyncAt)}` : "Jamais synchronisé"}
          icon={<PlugZap className="size-4" />}
        />
        <StatCard label="Balance provider" value={usd(state?.grossBalanceUsd ?? 0)} hint={`Libre : ${usd(state?.freeBalanceUsd ?? 0)}`} />
        <StatCard label="Exposition provider" value={usd(state?.openExposureUsd ?? 0)} hint={`${state?.positions.length ?? 0} position(s)`} />
        <StatCard
          label="Écart de balance"
          value={`${(state?.driftPct ?? 0).toFixed(2)} %`}
          tone={state?.tradingBlocked ? "danger" : "success"}
          hint={state?.tradingBlocked ? "Trading bloqué" : "Conforme"}
          icon={<ShieldAlert className="size-4" />}
        />
      </div>

      {state?.tradingBlocked ? (
        <div className="rounded-xl border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {state.blockReason ?? "Trading bloqué : resynchronisation requise."}
        </div>
      ) : null}

      <Panel
        title="Provider actif"
        subtitle="Une seule source de vérité : balances, ordres, positions et règles proviennent du provider sélectionné."
        action={
          <button
            onClick={() => sync.mutate()}
            disabled={sync.isPending}
            className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-50"
          >
            <RefreshCw className={sync.isPending ? "size-3.5 animate-spin" : "size-3.5"} /> Resynchroniser
          </button>
        }
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {(providers.data ?? []).map((p) => (
            <div key={p.providerCode} className="rounded-lg border border-border bg-surface-2/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{p.label}</span>
                <Pill tone={p.isActive ? "success" : "neutral"}>{p.isActive ? "Actif" : "Inactif"}</Pill>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {p.connectionStatus} · {p.connectionMode} · clés {p.secretConfigured ? "configurées" : "absentes"}
              </p>
              {p.lastError ? <p className="mt-1 text-xs text-destructive">{p.lastError}</p> : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  onClick={() => test.mutate(p.providerCode)}
                  disabled={test.isPending}
                  className="rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-secondary disabled:opacity-50"
                >
                  Tester
                </button>
                {canManage && !p.isActive ? (
                  <button
                    onClick={() => activateProvider.mutate(p.providerCode)}
                    disabled={activateProvider.isPending}
                    className="rounded-lg bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
                  >
                    Activer
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Credentials Binance" subtitle="Clé API + secret chiffrés côté serveur. Jamais renvoyés à l'interface.">
        {canManage ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveKeys.mutate();
            }}
            className="grid gap-2 sm:grid-cols-2"
          >
            <label className="block text-sm">
              <span className="text-muted-foreground">Clé API Binance</span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                minLength={8}
                required
                placeholder="••••••••••••"
                className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <label className="block text-sm">
              <span className="text-muted-foreground">Secret API Binance</span>
              <input
                type="password"
                value={apiSecret}
                onChange={(e) => setApiSecret(e.target.value)}
                minLength={8}
                required
                placeholder="••••••••••••"
                className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <div className="flex gap-2 sm:col-span-2">
              <button
                type="submit"
                disabled={saveKeys.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
              >
                <KeyRound className="size-4" /> Enregistrer
              </button>
              {binance?.secretConfigured ? (
                <button
                  type="button"
                  onClick={() => removeKeys.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary"
                >
                  <Trash2 className="size-4" /> Supprimer
                </button>
              ) : null}
            </div>
          </form>
        ) : (
          <EmptyState title="Lecture seule" description="Votre rôle ne permet pas de gérer les credentials provider." />
        )}
      </Panel>

      <Panel title="Contraintes de marché du provider actif" subtitle="minNotional, lot size, tick size et précisions appliqués au sizing.">
        {rules.length === 0 ? (
          <EmptyState title="Aucune règle chargée" description="Les contraintes apparaissent après une synchronisation réussie." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-150 text-left text-sm">
              <thead className="text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="pb-2">Paire</th>
                  <th className="pb-2">minNotional</th>
                  <th className="pb-2">Lot size</th>
                  <th className="pb-2">Tick size</th>
                  <th className="pb-2">Précision prix/qté</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r) => (
                  <tr key={r.pair} className="border-t border-border/60">
                    <td className="py-2 font-medium">{r.pair}</td>
                    <td className="py-2 tabular-nums">{usd(r.minNotional)}</td>
                    <td className="py-2 tabular-nums text-xs">{r.lotSize}</td>
                    <td className="py-2 tabular-nums text-xs">{r.tickSize}</td>
                    <td className="py-2 text-xs">
                      {r.pricePrecision} / {r.quantityPrecision}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { KeyRound, PlugZap, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/cockpit/AppShell";
import { EmptyState, Panel, Pill, StatCard, TechnicalDetails } from "@/components/cockpit/primitives";
import { ProviderSwitcher } from "@/components/cockpit/ProviderSwitcher";
import { useSession } from "@/hooks/use-session";
import { useAppState } from "@/lib/domain/store";
import { dateTime, price, usd } from "@/lib/format";
import {
  deleteProviderKey,
  getProviderStatus,
  saveProviderKey,
  testProviderConnection,
} from "@/lib/provider.functions";

export const Route = createFileRoute("/_authenticated/provider")({
  head: () => ({
    meta: [
      { title: "Connexion providers — Nova Cockpit" },
      {
        name: "description",
        content: "Statut des providers Bitpanda Fusion et Binance : clés sécurisées, test de connexion, contraintes de marché.",
      },
      { property: "og:title", content: "Connexion providers — Nova Cockpit" },
      { property: "og:description", content: "Statut provider, test de connexion backend et paires actives." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ProviderPage,
});

function ProviderPage() {
  const queryClient = useQueryClient();
  const { can } = useSession();
  const fetchStatus = useServerFn(getProviderStatus);
  const saveKey = useServerFn(saveProviderKey);
  const removeKey = useServerFn(deleteProviderKey);
  const testConnection = useServerFn(testProviderConnection);

  const pairs = useAppState((s) => s.pairs);
  const canonical = useAppState((s) => s.canonical);

  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [keyLabel, setKeyLabel] = useState("");
  const [keyScopes, setKeyScopes] = useState<"read" | "read_trade">("read");
  const [accountRef, setAccountRef] = useState("");

  const status = useQuery({ queryKey: ["provider-status"], queryFn: () => fetchStatus() });

  const save = useMutation({
    mutationFn: () =>
      saveKey({
        data: {
          apiKey,
          keyScopes,
          ...(baseUrl ? { apiBaseUrl: baseUrl } : {}),
          ...(keyLabel ? { keyLabel } : {}),
          ...(accountRef ? { accountReference: accountRef } : {}),
        },
      }),
    onSuccess: () => {
      setApiKey("");
      toast.success("Clé enregistrée côté backend.");
      void queryClient.invalidateQueries({ queryKey: ["provider-status"] });
    },
    onError: () => toast.error("Enregistrement refusé."),
  });

  const remove = useMutation({
    mutationFn: () => removeKey({}),
    onSuccess: () => {
      toast.success("Clé supprimée.");
      void queryClient.invalidateQueries({ queryKey: ["provider-status"] });
    },
    onError: () => toast.error("Suppression refusée."),
  });

  const test = useMutation({
    mutationFn: () => testConnection({}),
    onSuccess: (result) => {
      if (result.ok) toast.success(result.message);
      else toast.error(result.message);
      void queryClient.invalidateQueries({ queryKey: ["provider-status"] });
    },
    onError: () => toast.error("Test impossible."),
  });

  const data = status.data;
  const canManage = can("provider.secret.write");
  const canTest = can("provider.connection.test");

  return (
    <AppShell
      title="Connexion providers de trading"
      description="Bitpanda Fusion ou Binance : un seul provider actif alimente balances, ordres, positions et règles. Les clés vivent uniquement côté backend."
    >
      <ProviderSwitcher />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Statut connexion"
          value={data?.connectionStatus ?? "…"}
          tone={data?.connectionStatus === "connected" ? "success" : data?.connectionStatus === "error" ? "danger" : "info"}
          hint={data?.lastConnectionErrorSummary ?? "Architecture read-first"}
          icon={<PlugZap className="size-4" />}
        />
        <StatCard
          label="Clé API"
          value={data?.secretConfigured ? "Configurée" : "Absente"}
          tone={data?.secretConfigured ? "success" : "danger"}
          hint={data?.secretLastUpdatedAt ? `Maj ${dateTime(data.secretLastUpdatedAt)}` : "Jamais renseignée"}
        />
        <StatCard label="Balance brute" value={usd(canonical.grossBalanceUsd)} hint={`Bloqué : ${usd(canonical.lockedBalanceUsd)}`} />
        <StatCard label="Dernier test" value={data?.lastConnectionTestAt ? dateTime(data.lastConnectionTestAt) : "—"} tone="info" />
      </div>

      <Panel
        title="Clé API sécurisée"
        subtitle="Stockage chiffré côté serveur. Aucune valeur n'est relue par le navigateur."
        action={
          canTest ? (
            <button
              onClick={() => test.mutate()}
              disabled={test.isPending}
              className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:bg-secondary disabled:opacity-50"
            >
              <RefreshCw className={test.isPending ? "size-3.5 animate-spin" : "size-3.5"} /> Tester la connexion
            </button>
          ) : null
        }
      >
        {canManage ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
            className="grid gap-2 sm:grid-cols-2"
          >
            <label className="block text-sm">
              <span className="text-muted-foreground">Clé API Bitpanda Fusion</span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="••••••••••••"
                minLength={8}
                maxLength={512}
                required
                className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <label className="block text-sm">
              <span className="text-muted-foreground">Libellé de la clé</span>
              <input
                value={keyLabel}
                onChange={(e) => setKeyLabel(e.target.value)}
                placeholder={data?.keyLabel ?? "Ex. cockpit-production"}
                maxLength={120}
                className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <label className="block text-sm">
              <span className="text-muted-foreground">Portée de la clé (scopes Fusion)</span>
              <select
                value={keyScopes}
                onChange={(e) => setKeyScopes(e.target.value as "read" | "read_trade")}
                className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="read">Read — marché, balances, historique</option>
                <option value="read_trade">Read + Trade — envoi et annulation d'ordres</option>
              </select>
            </label>
            <label className="block text-sm">
              <span className="text-muted-foreground">Référence de compte (optionnel)</span>
              <input
                value={accountRef}
                onChange={(e) => setAccountRef(e.target.value)}
                placeholder={data?.accountReference ?? "Identifiant de compte Fusion"}
                maxLength={120}
                className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <label className="block text-sm">
              <span className="text-muted-foreground">URL de base (optionnel)</span>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={data?.apiBaseUrl ?? "https://api.fusion.bitpanda.com"}
                maxLength={300}
                className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
            <div className="flex gap-2 sm:col-span-2">
              <button
                type="submit"
                disabled={save.isPending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
              >
                <KeyRound className="size-4" /> Enregistrer la clé
              </button>
              {data?.secretConfigured ? (
                <button
                  type="button"
                  onClick={() => remove.mutate()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary"
                >
                  <Trash2 className="size-4" /> Supprimer
                </button>
              ) : null}
            </div>
          </form>
        ) : (
          <EmptyState title="Lecture seule" description="Votre rôle ne permet pas de gérer la clé API du provider." />
        )}

        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <Line label="Provider" value={data?.providerName ?? "bitpanda_fusion"} />
          <Line label="Devise" value={data?.quoteCurrency ?? "USD"} />
          <Line label="Environnement actif" value={data?.activeEnvironment ?? "—"} />
          <Line label="Mode de connexion" value={data?.connectionMode ?? "—"} />
          <Line label="Libellé de la clé" value={data?.keyLabel ?? "—"} />
          <Line label="Portée" value={data?.keyScopes === "read_trade" ? "Read + Trade" : "Read"} />
          <Line label="Compte" value={data?.accountReference ?? "—"} />
          <Line label="URL de base" value={data?.apiBaseUrl ?? "—"} />
          <Line label="Dernière synchro" value={dateTime(canonical.lastSyncAt)} />
        </div>

        <TechnicalDetails>
          <div>Authentification par en-tête x-api-key (doc Fusion).</div>
          <div>GET /v1/account · /v1/account/balances · /v1/pairs</div>
          <div>Appels exécutés côté serveur uniquement, clé jamais exposée.</div>
          <div>Statut : {data?.connectionStatus ?? "inconnu"}</div>
        </TechnicalDetails>
      </Panel>

      <Panel title="Paires actives et contraintes" subtitle="Normalisation forcée au format BASE-USDC avant tout appel.">
        {pairs.length === 0 ? (
          <EmptyState
            title="Aucune paire chargée"
            description="Les paires apparaissent une fois la synchronisation Bitpanda confirmée."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-150 text-left text-sm">
              <thead className="text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="pb-2">Paire provider</th>
                  <th className="pb-2">Dernier prix</th>
                  <th className="pb-2">Notionnel min.</th>
                  <th className="pb-2">Pas de prix</th>
                  <th className="pb-2">État</th>
                </tr>
              </thead>
              <tbody>
                {pairs.map((p) => (
                  <tr key={p.providerSymbol} className="border-t border-border/60">
                    <td className="py-2 font-medium">{p.providerSymbol}</td>
                    <td className="py-2 tabular-nums">{price(p.lastPrice)}</td>
                    <td className="py-2 tabular-nums">{usd(p.minNotionalUsd)}</td>
                    <td className="py-2 text-xs">{p.tickSize}</td>
                    <td className="py-2">
                      <Pill tone={p.active ? "success" : "neutral"}>{p.active ? "Active" : "Inactive"}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </AppShell>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-2/60 px-3 py-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="truncate font-medium">{value}</span>
    </div>
  );
}
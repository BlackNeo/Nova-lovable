import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AppShell } from "@/components/cockpit/AppShell";
import { EmptyState, Panel, Pill } from "@/components/cockpit/primitives";
import { useSession } from "@/hooks/use-session";
import {
  createUser,
  listUsers,
  resetUserPassword,
  setUserRole,
  setUserStatus,
} from "@/lib/admin.functions";
import { dateTime } from "@/lib/format";

const ROLES = ["super-admin", "admin", "modo", "viewer"] as const;

export const Route = createFileRoute("/_authenticated/utilisateurs")({
  head: () => ({
    meta: [
      { title: "Utilisateurs & rôles — Nova Cockpit" },
      { name: "description", content: "Gestion des comptes, rôles et réinitialisation des mots de passe du cockpit." },
      { property: "og:title", content: "Utilisateurs & rôles — Nova Cockpit" },
      { property: "og:description", content: "Comptes, rôles RBAC et sécurité des accès." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: UsersPage,
});

function UsersPage() {
  const qc = useQueryClient();
  const { can } = useSession();
  const fetchUsers = useServerFn(listUsers);
  const addUser = useServerFn(createUser);
  const changeStatus = useServerFn(setUserStatus);
  const changeRole = useServerFn(setUserRole);
  const resetPassword = useServerFn(resetUserPassword);

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [pin, setPin] = useState("");
  const [role, setRole] = useState<(typeof ROLES)[number]>("viewer");

  const users = useQuery({ queryKey: ["users"], queryFn: () => fetchUsers() });
  const invalidate = () => void qc.invalidateQueries({ queryKey: ["users"] });
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : "Action refusée.");

  const create = useMutation({
    mutationFn: () => addUser({ data: { username, displayName: displayName || undefined, password: pin, role } }),
    onSuccess: () => {
      setUsername("");
      setDisplayName("");
      setPin("");
      toast.success("Compte créé.");
      invalidate();
    },
    onError: fail,
  });
  const status = useMutation({
    mutationFn: (v: { userId: string; status: "active" | "disabled" | "locked" }) => changeStatus({ data: v }),
    onSuccess: () => { toast.success("Statut mis à jour."); invalidate(); },
    onError: fail,
  });
  const roleM = useMutation({
    mutationFn: (v: { userId: string; role: (typeof ROLES)[number] }) => changeRole({ data: v }),
    onSuccess: () => { toast.success("Rôle mis à jour."); invalidate(); },
    onError: fail,
  });
  const pwd = useMutation({
    mutationFn: (v: { userId: string; password: string }) => resetPassword({ data: v }),
    onSuccess: () => toast.success("Mot de passe réinitialisé."),
    onError: fail,
  });

  const canWrite = can("users.write");
  const canCreate = can("users.create");

  return (
    <AppShell title="Utilisateurs & rôles" description="Contrôle d'accès RBAC appliqué côté serveur : chaque action est journalisée.">
      {canCreate ? (
        <Panel title="Créer un compte" subtitle="Réservé aux super-administrateurs et administrateurs. Le code PIN initial devra être changé à la première connexion.">
          <form
            onSubmit={(e) => { e.preventDefault(); create.mutate(); }}
            className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5"
          >
            <input required minLength={3} maxLength={32} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="identifiant" className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm" />
            <input maxLength={80} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="nom affiché" className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm" />
            <input
              required
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={64}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              placeholder="code PIN"
              className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm"
            />
            <select value={role} onChange={(e) => setRole(e.target.value as (typeof ROLES)[number])} className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm">
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <button disabled={create.isPending} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
              <UserPlus className="size-4" /> Créer
            </button>
          </form>
        </Panel>
      ) : null}

      <Panel title="Comptes" subtitle="Statuts, rôles et réinitialisation du code PIN.">
        {(users.data?.length ?? 0) === 0 ? (
          <EmptyState title="Aucun compte" description="Les comptes créés apparaîtront ici." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-175 text-left text-sm">
              <thead className="text-xs uppercase text-muted-foreground">
                <tr><th className="pb-2">Identifiant</th><th className="pb-2">Rôle</th><th className="pb-2">Statut</th><th className="pb-2">Créé le</th><th className="pb-2">Actions</th></tr>
              </thead>
              <tbody>
                {users.data?.map((u) => (
                  <tr key={u.id} className="border-t border-border/60">
                    <td className="py-2">
                      <div className="font-medium">{u.username}</div>
                      <div className="text-xs text-muted-foreground">{u.displayName ?? "—"}</div>
                    </td>
                    <td className="py-2">
                      {can("users.roles.assign") ? (
                        <select
                          value={u.roles[0] ?? "viewer"}
                          onChange={(e) => roleM.mutate({ userId: u.id, role: e.target.value as (typeof ROLES)[number] })}
                          className="rounded-lg border border-border bg-surface-2 px-2 py-1 text-xs"
                        >
                          {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                        </select>
                      ) : (
                        <Pill>{u.roles.join(", ") || "—"}</Pill>
                      )}
                    </td>
                    <td className="py-2">
                      <Pill tone={u.status === "active" ? "success" : u.status === "locked" ? "danger" : "warning"}>{u.status}</Pill>
                    </td>
                    <td className="py-2 text-xs text-muted-foreground">{dateTime(u.createdAt)}</td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1.5">
                        {canWrite ? (
                          <button
                            onClick={() => status.mutate({ userId: u.id, status: u.status === "active" ? "disabled" : "active" })}
                            className="rounded-lg border border-border px-2 py-1 text-xs hover:bg-secondary"
                          >
                            {u.status === "active" ? "Désactiver" : "Activer"}
                          </button>
                        ) : null}
                        {can("users.password.reset") ? (
                          <button
                            onClick={() => {
                              const next = window.prompt(`Nouveau code PIN pour ${u.username}`)?.replace(/\D/g, "");
                              if (!next) return;
                              pwd.mutate({ userId: u.id, password: next });
                            }}
                            className="rounded-lg border border-border px-2 py-1 text-xs hover:bg-secondary"
                          >
                            Réinitialiser
                          </button>
                        ) : null}
                      </div>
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
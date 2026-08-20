import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Lock, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { bootstrapSystem, logAuthEvent, usernameToEmail } from "@/lib/auth.functions";

export const Route = createFileRoute("/auth")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Connexion — Nova Cockpit" },
      { name: "description", content: "Accès sécurisé au cockpit de signaux crypto et de supervision de production." },
      { property: "og:title", content: "Connexion — Nova Cockpit" },
      { property: "og:description", content: "Authentification requise pour accéder au cockpit." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const bootstrap = useServerFn(bootstrapSystem);
  const logEvent = useServerFn(logAuthEvent);
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [pending, setPending] = useState(false);

  useEffect(() => {
    void bootstrap().catch(() => undefined);
    void supabase.auth.getUser().then(({ data }) => {
      if (data.user) void navigate({ to: "/dashboard", replace: true });
    });
  }, [bootstrap, navigate]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: usernameToEmail(username),
      password: pin,
    });
    if (error) {
      setPending(false);
      toast.error("Identifiants invalides ou compte désactivé.");
      return;
    }
    await logEvent({ data: { event: "login" } }).catch(() => undefined);
    await queryClient.invalidateQueries();
    toast.success("Connexion établie.");
    void navigate({ to: "/dashboard", replace: true });
  }

  return (
    <div className="grid min-h-screen place-items-center bg-background px-4">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface-1 p-6 shadow-lg">
        <div className="flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-lg bg-primary/15 text-primary">
            <ShieldCheck className="size-4" />
          </span>
          <div className="leading-tight">
            <h1 className="font-display text-lg font-semibold">Nova Cockpit</h1>
            <p className="text-xs text-muted-foreground">Accès restreint</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-3">
          <label className="block text-sm">
            <span className="text-muted-foreground">Identifiant</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
              maxLength={64}
              className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted-foreground">Code PIN</span>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              autoComplete="current-password"
              required
              maxLength={64}
              className="mt-1 w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-center text-lg tracking-[0.5em] outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
          <button
            type="submit"
            disabled={pending}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
            Se connecter
          </button>
        </form>

        <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">
          Aucune inscription publique. Les comptes sont créés par un administrateur. Toute connexion est
          journalisée.
        </p>
      </div>
    </div>
  );
}
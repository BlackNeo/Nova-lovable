import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const SYNTHETIC_EMAIL_DOMAIN = "nova-cockpit.local";

export function usernameToEmail(username: string): string {
  return `${username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "")}@${SYNTHETIC_EMAIL_DOMAIN}`;
}

/**
 * Amorçage idempotent : crée le super-admin initial « gzsd » s'il n'existe pas.
 * Ne renvoie jamais d'informations sensibles.
 */
export const bootstrapSystem = createServerFn({ method: "POST" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { audit, runtimeLog } = await import("./rbac.server");

  const { data: existing } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .eq("username", "gzsd")
    .maybeSingle();

  if (existing) return { created: false } as const;

  const email = usernameToEmail("gzsd");
  const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
    email,
    password: "2244",
    email_confirm: true,
    user_metadata: { username: "gzsd" },
  });

  if (error || !created.user) {
    return { created: false, error: "Amorçage impossible." } as const;
  }

  await supabaseAdmin.from("profiles").insert({
    id: created.user.id,
    username: "gzsd",
    display_name: "Super Admin",
    status: "active",
    force_password_change: true,
  });
  await supabaseAdmin.from("user_roles").insert({ user_id: created.user.id, role: "super-admin" });

  await audit({ action: "bootstrap.super_admin_created", targetType: "user", targetId: created.user.id });
  await runtimeLog({ eventCode: "bootstrap.completed", message: "Compte super-admin initial créé.", category: "system" });

  return { created: true } as const;
});

/** Contexte de l'utilisateur connecté : profil, rôles, permissions résolues côté serveur. */
export const getMyContext = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { loadActor } = await import("./rbac.server");
    const actor = await loadActor(context.userId);
    return {
      userId: actor.userId,
      username: actor.username,
      displayName: actor.displayName,
      status: actor.status,
      forcePasswordChange: actor.forcePasswordChange,
      roles: actor.roles,
      permissions: actor.permissions,
    };
  });

export const changeMyPassword = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        newPassword: z
          .string()
          .regex(/^\d+$/, "Le code PIN doit contenir uniquement des chiffres.")
          .min(4)
          .max(64),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadActor, audit } = await import("./rbac.server");
    const actor = await loadActor(context.userId);
    const { error } = await supabaseAdmin.auth.admin.updateUserById(context.userId, {
      password: data.newPassword,
    });
    if (error) throw new Error("Changement de mot de passe refusé.");
    await supabaseAdmin.from("profiles").update({ force_password_change: false }).eq("id", context.userId);
    await audit({ actor, action: "auth.password_changed", targetType: "user", targetId: context.userId });
    return { ok: true } as const;
  });

export const logAuthEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ event: z.enum(["login", "logout"]) }).parse(input))
  .handler(async ({ data, context }) => {
    const { loadActor, audit } = await import("./rbac.server");
    const actor = await loadActor(context.userId);
    await audit({ actor, action: `auth.${data.event}`, targetType: "user", targetId: context.userId });
    return { ok: true } as const;
  });
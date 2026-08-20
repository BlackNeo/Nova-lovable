import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { usernameToEmail } from "./auth.functions";

const ROLES = ["super-admin", "admin", "modo", "viewer"] as const;

export const listUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requirePermission } = await import("./rbac.server");
    await requirePermission(context.userId, "users.read");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: profiles } = await supabaseAdmin
      .from("profiles")
      .select("id, username, display_name, status, force_password_change, created_at")
      .order("created_at", { ascending: true });
    const { data: roles } = await supabaseAdmin.from("user_roles").select("user_id, role");

    return (profiles ?? []).map((p) => ({
      id: p.id,
      username: p.username,
      displayName: p.display_name,
      status: p.status as string,
      forcePasswordChange: p.force_password_change,
      createdAt: p.created_at,
      roles: (roles ?? []).filter((r) => r.user_id === p.id).map((r) => r.role as string),
    }));
  });

export const createUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        username: z
          .string()
          .trim()
          .min(3)
          .max(32)
          .regex(/^[a-zA-Z0-9._-]+$/, "Identifiant invalide"),
        displayName: z.string().trim().max(80).optional(),
        password: z
          .string()
          .regex(/^\d+$/, "Le code PIN doit contenir uniquement des chiffres.")
          .min(4)
          .max(64),
        role: z.enum(ROLES),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { requirePermission, audit } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "users.create");
    if (data.role === "super-admin" && !actor.roles.includes("super-admin")) {
      throw new Error("Seul un super-administrateur peut créer un super-administrateur.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const username = data.username.toLowerCase();
    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email: usernameToEmail(username),
      password: data.password,
      email_confirm: true,
      user_metadata: { username },
    });
    if (error || !created.user) throw new Error("Création impossible : identifiant déjà utilisé ?");

    await supabaseAdmin.from("profiles").insert({
      id: created.user.id,
      username,
      display_name: data.displayName ?? null,
      status: "active",
      force_password_change: true,
    });
    await supabaseAdmin.from("user_roles").insert({ user_id: created.user.id, role: data.role });
    await audit({ actor, action: "users.created", targetType: "user", targetId: created.user.id, after: { username, role: data.role } });
    return { ok: true } as const;
  });

export const setUserStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ userId: z.string().uuid(), status: z.enum(["active", "disabled", "locked"]) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { requirePermission, audit } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "users.write");
    if (data.userId === context.userId) throw new Error("Impossible de modifier son propre statut.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("profiles").update({ status: data.status }).eq("id", data.userId);
    await audit({ actor, action: "users.status_changed", targetType: "user", targetId: data.userId, after: { status: data.status } });
    return { ok: true } as const;
  });

export const setUserRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: z.string().uuid(), role: z.enum(ROLES) }).parse(input))
  .handler(async ({ data, context }) => {
    const { requirePermission, audit } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "users.roles.assign");
    if (data.role === "super-admin" && !actor.roles.includes("super-admin")) {
      throw new Error("Seul un super-administrateur peut accorder ce rôle.");
    }
    if (data.userId === context.userId) throw new Error("Impossible de modifier son propre rôle.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("user_roles").delete().eq("user_id", data.userId);
    await supabaseAdmin.from("user_roles").insert({ user_id: data.userId, role: data.role });
    await audit({ actor, action: "users.role_assigned", targetType: "user", targetId: data.userId, after: { role: data.role } });
    return { ok: true } as const;
  });

export const resetUserPassword = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        userId: z.string().uuid(),
        password: z
          .string()
          .regex(/^\d+$/, "Le code PIN doit contenir uniquement des chiffres.")
          .min(4)
          .max(64),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { requirePermission, audit } = await import("./rbac.server");
    const actor = await requirePermission(context.userId, "users.password.reset");
    if (!actor.roles.includes("super-admin")) {
      throw new Error("Seul un super-administrateur peut réinitialiser un code PIN.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.updateUserById(data.userId, { password: data.password });
    if (error) throw new Error("Réinitialisation refusée.");
    await supabaseAdmin.from("profiles").update({ force_password_change: true }).eq("id", data.userId);
    await audit({ actor, action: "users.password_reset", targetType: "user", targetId: data.userId });
    return { ok: true } as const;
  });
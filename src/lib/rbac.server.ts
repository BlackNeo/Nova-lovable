import { supabaseAdmin } from "@/integrations/supabase/client.server";

export type PermissionCode = string;

export interface ActorContext {
  userId: string;
  username: string;
  displayName: string | null;
  status: string;
  forcePasswordChange: boolean;
  roles: string[];
  permissions: string[];
}

export async function loadActor(userId: string): Promise<ActorContext> {
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("id, username, display_name, status, force_password_change")
    .eq("id", userId)
    .maybeSingle();

  const { data: roleRows } = await supabaseAdmin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);

  const roles = (roleRows ?? []).map((r) => r.role as string);

  let permissions: string[] = [];
  if (roles.length > 0) {
    const { data: roleIds } = await supabaseAdmin
      .from("roles")
      .select("id, code")
      .in("code", roles as ("super-admin" | "admin" | "modo" | "viewer")[]);
    const ids = (roleIds ?? []).map((r) => r.id);
    if (ids.length > 0) {
      const { data: perms } = await supabaseAdmin
        .from("role_permissions")
        .select("permissions(code)")
        .in("role_id", ids);
      permissions = Array.from(
        new Set(
          (perms ?? [])
            .map((row) => (row as unknown as { permissions: { code: string } | null }).permissions?.code)
            .filter((c): c is string => Boolean(c)),
        ),
      );
    }
  }

  return {
    userId,
    username: profile?.username ?? "inconnu",
    displayName: profile?.display_name ?? null,
    status: profile?.status ?? "active",
    forcePasswordChange: profile?.force_password_change ?? false,
    roles,
    permissions,
  };
}

export class ForbiddenError extends Error {
  constructor(permission: string) {
    super(`Accès refusé : permission « ${permission} » requise.`);
    this.name = "ForbiddenError";
  }
}

/** Autorisation réelle, côté serveur. La visibilité front n'est qu'un confort. */
export async function requirePermission(userId: string, permission: PermissionCode): Promise<ActorContext> {
  const actor = await loadActor(userId);
  if (actor.status !== "active") throw new Error("Compte désactivé ou verrouillé.");
  if (!actor.permissions.includes(permission)) throw new ForbiddenError(permission);
  return actor;
}

export async function requireAnyPermission(userId: string, permissions: PermissionCode[]): Promise<ActorContext> {
  const actor = await loadActor(userId);
  if (actor.status !== "active") throw new Error("Compte désactivé ou verrouillé.");
  if (!permissions.some((p) => actor.permissions.includes(p))) throw new ForbiddenError(permissions.join(" | "));
  return actor;
}

export async function requireSuperAdmin(userId: string): Promise<ActorContext> {
  const actor = await loadActor(userId);
  if (actor.status !== "active") throw new Error("Compte désactivé ou verrouillé.");
  if (!actor.roles.includes("super-admin")) throw new Error("Action réservée au super-administrateur.");
  return actor;
}

export async function audit(params: {
  actor?: ActorContext | null;
  action: string;
  targetType?: string;
  targetId?: string;
  before?: unknown;
  after?: unknown;
}) {
  await supabaseAdmin.from("audit_logs").insert({
    actor_user_id: params.actor?.userId ?? null,
    actor_username: params.actor?.username ?? "system",
    action: params.action,
    target_type: params.targetType ?? null,
    target_id: params.targetId ?? null,
    before_json: (params.before ?? null) as never,
    after_json: (params.after ?? null) as never,
  });
}

export async function runtimeLog(params: {
  level?: "debug" | "info" | "warn" | "error";
  category?: string;
  eventCode: string;
  message: string;
  payload?: unknown;
}) {
  await supabaseAdmin.from("runtime_logs").insert({
    level: params.level ?? "info",
    category: params.category ?? "runtime",
    event_code: params.eventCode,
    message: params.message,
    payload_json: (params.payload ?? null) as never,
  });
}

/** Message d'erreur nettoyé : jamais de secret, jamais de trace brute. */
export function sanitizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/[A-Za-z0-9_-]{24,}/g, "***").slice(0, 240);
}
-- canonical_provider_state
DROP POLICY IF EXISTS "canonical_provider_state_read" ON public.canonical_provider_state;
CREATE POLICY "canonical_provider_state_read" ON public.canonical_provider_state
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'provider.metadata.read')
  OR private.has_permission(auth.uid(), 'production.read')
  OR private.has_permission(auth.uid(), 'monitoring.read')
);

-- engine_control
DROP POLICY IF EXISTS "Authenticated users can read engine control" ON public.engine_control;
CREATE POLICY "engine_control_read" ON public.engine_control
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'production.read')
  OR private.has_permission(auth.uid(), 'monitoring.read')
);

-- engine_cooldowns
DROP POLICY IF EXISTS "Authenticated can read cooldowns" ON public.engine_cooldowns;
CREATE POLICY "engine_cooldowns_read" ON public.engine_cooldowns
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'production.read')
  OR private.has_permission(auth.uid(), 'monitoring.read')
);

-- notifications
DROP POLICY IF EXISTS "notifications read" ON public.notifications;
CREATE POLICY "notifications read" ON public.notifications
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'logs.read')
  OR private.has_permission(auth.uid(), 'logs.read_limited')
  OR private.has_permission(auth.uid(), 'monitoring.read')
);

-- order_events
DROP POLICY IF EXISTS "Authenticated users can read order events" ON public.order_events;
CREATE POLICY "order_events_read" ON public.order_events
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'production.read')
  OR private.has_permission(auth.uid(), 'monitoring.read')
  OR private.has_permission(auth.uid(), 'logs.read')
  OR private.has_permission(auth.uid(), 'logs.read_limited')
);

-- provider_registry
DROP POLICY IF EXISTS "provider_registry_read" ON public.provider_registry;
CREATE POLICY "provider_registry_read" ON public.provider_registry
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'provider.metadata.read')
  OR private.has_permission(auth.uid(), 'provider.secret.write')
);

-- roles / permissions / role_permissions : modèle d'autorisation réservé aux admins
DROP POLICY IF EXISTS "roles read" ON public.roles;
CREATE POLICY "roles read" ON public.roles
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'users.roles.assign')
  OR private.has_permission(auth.uid(), 'users.read')
);

DROP POLICY IF EXISTS "permissions read" ON public.permissions;
CREATE POLICY "permissions read" ON public.permissions
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'users.roles.assign')
  OR private.has_permission(auth.uid(), 'users.read')
);

DROP POLICY IF EXISTS "role_permissions read" ON public.role_permissions;
CREATE POLICY "role_permissions read" ON public.role_permissions
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'users.roles.assign')
  OR private.has_permission(auth.uid(), 'users.read')
);

-- provider_secrets : refus explicite pour tout rôle client, accès serveur uniquement
REVOKE ALL ON public.provider_secrets FROM anon, authenticated;
GRANT ALL ON public.provider_secrets TO service_role;
DROP POLICY IF EXISTS "provider_secrets_no_client_access" ON public.provider_secrets;
CREATE POLICY "provider_secrets_no_client_access" ON public.provider_secrets
FOR ALL TO anon, authenticated
USING (false) WITH CHECK (false);
COMMENT ON TABLE public.provider_secrets IS 'Credentials chiffres. Aucun acces client: lecture/ecriture uniquement via le backend (service role).';
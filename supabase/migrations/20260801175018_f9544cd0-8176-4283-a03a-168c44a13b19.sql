create schema if not exists private;
revoke all on schema private from anon, authenticated;
grant usage on schema private to authenticated, service_role;

create or replace function private.has_role(_user_id uuid, _role app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role);
$$;

create or replace function private.has_permission(_user_id uuid, _permission text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.code = ur.role
    join public.role_permissions rp on rp.role_id = r.id
    join public.permissions p on p.id = rp.permission_id
    where ur.user_id = _user_id and p.code = _permission
  );
$$;

revoke all on function private.has_role(uuid, app_role) from public, anon;
revoke all on function private.has_permission(uuid, text) from public, anon;
grant execute on function private.has_role(uuid, app_role) to authenticated, service_role;
grant execute on function private.has_permission(uuid, text) to authenticated, service_role;

drop policy if exists "audit read" on public.audit_logs;
create policy "audit read" on public.audit_logs for select to authenticated using (private.has_permission(auth.uid(), 'audit.read'));

drop policy if exists "environment read" on public.environment_config;
create policy "environment read" on public.environment_config for select to authenticated using (private.has_permission(auth.uid(), 'environment.read'));

drop policy if exists "pair strategy config read" on public.pair_strategy_config;
create policy "pair strategy config read" on public.pair_strategy_config for select to authenticated using (private.has_permission(auth.uid(), 'strategies.read') or private.has_permission(auth.uid(), 'config.read'));

drop policy if exists "profiles admin delete" on public.profiles;
create policy "profiles admin delete" on public.profiles for delete to authenticated using (private.has_role(auth.uid(), 'super-admin'::app_role));

drop policy if exists "profiles admin write" on public.profiles;
create policy "profiles admin write" on public.profiles for insert to authenticated with check (private.has_permission(auth.uid(), 'users.write'));

drop policy if exists "profiles self read" on public.profiles;
create policy "profiles self read" on public.profiles for select to authenticated using (id = auth.uid() or private.has_permission(auth.uid(), 'users.read'));

drop policy if exists "profiles self update" on public.profiles;
create policy "profiles self update" on public.profiles for update to authenticated using (id = auth.uid() or private.has_permission(auth.uid(), 'users.write')) with check (id = auth.uid() or private.has_permission(auth.uid(), 'users.write'));

drop policy if exists "provider metadata read" on public.provider_config_metadata;
create policy "provider metadata read" on public.provider_config_metadata for select to authenticated using (private.has_permission(auth.uid(), 'provider.metadata.read'));

drop policy if exists "runtime logs read" on public.runtime_logs;
create policy "runtime logs read" on public.runtime_logs for select to authenticated using (private.has_permission(auth.uid(), 'logs.read') or (private.has_permission(auth.uid(), 'logs.read_limited') and level = any (array['info','warn'])));

drop policy if exists "simulation read" on public.simulation_runs;
create policy "simulation read" on public.simulation_runs for select to authenticated using (private.has_permission(auth.uid(), 'simulation.read'));

drop policy if exists "strategies read" on public.strategies_config;
create policy "strategies read" on public.strategies_config for select to authenticated using (private.has_permission(auth.uid(), 'strategies.read'));

drop policy if exists "user_roles read" on public.user_roles;
create policy "user_roles read" on public.user_roles for select to authenticated using (user_id = auth.uid() or private.has_permission(auth.uid(), 'users.read'));

drop function if exists public.has_role(uuid, app_role);
drop function if exists public.has_permission(uuid, text);
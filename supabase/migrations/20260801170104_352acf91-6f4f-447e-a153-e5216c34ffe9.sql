
-- ENUMS
create type public.app_role as enum ('super-admin','admin','modo','viewer');
create type public.user_status as enum ('active','disabled','locked');
create type public.sensitivity_level as enum ('normal','sensitive');

-- UPDATED_AT TRIGGER FN
create or replace function public.update_updated_at_column()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end; $$;

-- PROFILES (users)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text,
  status public.user_status not null default 'active',
  force_password_change boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;
create trigger trg_profiles_updated before update on public.profiles for each row execute function public.update_updated_at_column();

-- ROLES
create table public.roles (
  id uuid primary key default gen_random_uuid(),
  code public.app_role not null unique,
  label text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select on public.roles to authenticated;
grant all on public.roles to service_role;
alter table public.roles enable row level security;

-- PERMISSIONS
create table public.permissions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  label text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select on public.permissions to authenticated;
grant all on public.permissions to service_role;
alter table public.permissions enable row level security;

-- ROLE_PERMISSIONS
create table public.role_permissions (
  id uuid primary key default gen_random_uuid(),
  role_id uuid not null references public.roles(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (role_id, permission_id)
);
grant select on public.role_permissions to authenticated;
grant all on public.role_permissions to service_role;
alter table public.role_permissions enable row level security;

-- USER_ROLES
create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);
grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;

-- SECURITY DEFINER HELPERS
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role);
$$;

create or replace function public.has_permission(_user_id uuid, _permission text)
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

-- PROFILES POLICIES
create policy "profiles self read" on public.profiles for select to authenticated
  using (id = auth.uid() or public.has_permission(auth.uid(), 'users.read'));
create policy "profiles self update" on public.profiles for update to authenticated
  using (id = auth.uid() or public.has_permission(auth.uid(), 'users.write'))
  with check (id = auth.uid() or public.has_permission(auth.uid(), 'users.write'));
create policy "profiles admin write" on public.profiles for insert to authenticated
  with check (public.has_permission(auth.uid(), 'users.write'));
create policy "profiles admin delete" on public.profiles for delete to authenticated
  using (public.has_role(auth.uid(), 'super-admin'));

-- ROLES / PERMISSIONS / ROLE_PERMISSIONS POLICIES (read for authenticated)
create policy "roles read" on public.roles for select to authenticated using (true);
create policy "permissions read" on public.permissions for select to authenticated using (true);
create policy "role_permissions read" on public.role_permissions for select to authenticated using (true);

-- USER_ROLES POLICIES
create policy "user_roles read" on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.has_permission(auth.uid(), 'users.read'));

-- PROVIDER CONFIG METADATA
create table public.provider_config_metadata (
  id uuid primary key default gen_random_uuid(),
  provider_name text not null unique,
  quote_currency text not null default 'USD',
  api_base_url text not null default 'https://api.fusion.bitpanda.com',
  connection_mode text not null default 'read_only',
  secret_configured boolean not null default false,
  secret_last_updated_at timestamptz,
  secret_last_updated_by uuid,
  connection_status text not null default 'not_configured',
  last_connection_test_at timestamptz,
  last_connection_test_by uuid,
  last_connection_error_summary text,
  active_environment text not null default 'simulation',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select on public.provider_config_metadata to authenticated;
grant all on public.provider_config_metadata to service_role;
alter table public.provider_config_metadata enable row level security;
create policy "provider metadata read" on public.provider_config_metadata for select to authenticated
  using (public.has_permission(auth.uid(), 'provider.metadata.read'));
create trigger trg_provider_updated before update on public.provider_config_metadata for each row execute function public.update_updated_at_column();

-- ENVIRONMENT CONFIG
create table public.environment_config (
  id uuid primary key default gen_random_uuid(),
  environment_code text not null unique,
  label text not null,
  trading_enabled boolean not null default false,
  simulation_enabled boolean not null default true,
  logs_level text not null default 'info',
  alerts_enabled boolean not null default true,
  order_submission_allowed boolean not null default false,
  read_only_mode boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select on public.environment_config to authenticated;
grant all on public.environment_config to service_role;
alter table public.environment_config enable row level security;
create policy "environment read" on public.environment_config for select to authenticated
  using (public.has_permission(auth.uid(), 'environment.read'));
create trigger trg_env_updated before update on public.environment_config for each row execute function public.update_updated_at_column();

-- STRATEGIES CONFIG
create table public.strategies_config (
  id uuid primary key default gen_random_uuid(),
  strategy_code text not null unique,
  label text not null,
  description text,
  enabled boolean not null default false,
  params_json jsonb not null default '{}'::jsonb,
  sensitivity_level public.sensitivity_level not null default 'normal',
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select on public.strategies_config to authenticated;
grant all on public.strategies_config to service_role;
alter table public.strategies_config enable row level security;
create policy "strategies read" on public.strategies_config for select to authenticated
  using (public.has_permission(auth.uid(), 'strategies.read'));
create trigger trg_strategies_updated before update on public.strategies_config for each row execute function public.update_updated_at_column();

-- AUDIT LOGS
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid,
  actor_username text,
  action text not null,
  target_type text,
  target_id text,
  before_json jsonb,
  after_json jsonb,
  created_at timestamptz not null default now()
);
grant select on public.audit_logs to authenticated;
grant all on public.audit_logs to service_role;
alter table public.audit_logs enable row level security;
create policy "audit read" on public.audit_logs for select to authenticated
  using (public.has_permission(auth.uid(), 'audit.read'));
create index idx_audit_created on public.audit_logs (created_at desc);

-- RUNTIME LOGS
create table public.runtime_logs (
  id uuid primary key default gen_random_uuid(),
  level text not null default 'info',
  category text not null default 'runtime',
  event_code text not null,
  message text not null,
  payload_json jsonb,
  created_at timestamptz not null default now()
);
grant select on public.runtime_logs to authenticated;
grant all on public.runtime_logs to service_role;
alter table public.runtime_logs enable row level security;
create policy "runtime logs read" on public.runtime_logs for select to authenticated
  using (
    public.has_permission(auth.uid(), 'logs.read')
    or (public.has_permission(auth.uid(), 'logs.read_limited') and level in ('info','warn'))
  );
create index idx_runtime_created on public.runtime_logs (created_at desc);

-- SIMULATION RUNS
create table public.simulation_runs (
  id uuid primary key default gen_random_uuid(),
  triggered_by uuid,
  strategy_code text not null,
  pair_code text not null,
  environment_code text not null,
  input_json jsonb not null default '{}'::jsonb,
  result_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
grant select on public.simulation_runs to authenticated;
grant all on public.simulation_runs to service_role;
alter table public.simulation_runs enable row level security;
create policy "simulation read" on public.simulation_runs for select to authenticated
  using (public.has_permission(auth.uid(), 'simulation.read'));
create index idx_simruns_created on public.simulation_runs (created_at desc);

-- SEED ROLES
insert into public.roles (code, label) values
  ('super-admin','Super administrateur'),
  ('admin','Administrateur'),
  ('modo','Modérateur'),
  ('viewer','Observateur');

-- SEED PERMISSIONS
insert into public.permissions (code, label)
select code, label from (values
  ('users.read','Lire les utilisateurs'),
  ('users.write','Gérer les utilisateurs'),
  ('users.password.reset','Réinitialiser les mots de passe'),
  ('users.roles.assign','Attribuer les rôles'),
  ('provider.metadata.read','Lire la configuration provider'),
  ('provider.secret.write','Enregistrer la clé API provider'),
  ('provider.connection.test','Tester la connexion provider'),
  ('provider.sync.run','Lancer une synchronisation'),
  ('environment.read','Lire les environnements'),
  ('environment.write','Modifier les environnements'),
  ('config.read','Lire la configuration'),
  ('config.write','Modifier la configuration'),
  ('config.write_non_sensitive','Modifier la configuration non sensible'),
  ('config.sensitive.write','Modifier la configuration sensible'),
  ('strategies.read','Lire les stratégies'),
  ('strategies.write','Modifier les stratégies'),
  ('strategies.write_non_sensitive','Modifier les stratégies non sensibles'),
  ('production.read','Lire la production'),
  ('production.write','Agir en production'),
  ('simulation.read','Lire les simulations'),
  ('simulation.write','Lancer des simulations'),
  ('monitoring.read','Lire le monitoring'),
  ('logs.read','Lire les journaux'),
  ('logs.read_limited','Lire les journaux (limité)'),
  ('logs.export','Exporter les journaux'),
  ('audit.read','Lire le journal d''audit')
) as t(code, label);

-- SEED ROLE_PERMISSIONS
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r, public.permissions p
where r.code = 'super-admin';

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.code in (
  'users.read','provider.metadata.read','provider.connection.test','environment.read',
  'config.read','config.write_non_sensitive','strategies.read','strategies.write_non_sensitive',
  'production.read','simulation.read','simulation.write','monitoring.read','logs.read','logs.export'
) where r.code = 'admin';

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.code in (
  'provider.metadata.read','provider.connection.test','environment.read','config.read',
  'strategies.read','production.read','simulation.read','simulation.write','monitoring.read','logs.read'
) where r.code = 'modo';

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.code in (
  'provider.metadata.read','environment.read','config.read','strategies.read',
  'production.read','simulation.read','monitoring.read','logs.read_limited'
) where r.code = 'viewer';

-- SEED PROVIDER METADATA
insert into public.provider_config_metadata (provider_name, quote_currency, api_base_url, connection_mode, secret_configured, connection_status, active_environment)
values ('bitpanda_fusion','USD','https://api.fusion.bitpanda.com','read_only',false,'not_configured','simulation');

-- SEED ENVIRONMENTS
insert into public.environment_config (environment_code, label, trading_enabled, simulation_enabled, logs_level, alerts_enabled, order_submission_allowed, read_only_mode) values
  ('simulation','Simulation', false, true, 'debug', true, false, true),
  ('production_readonly','Production lecture seule', false, false, 'info', true, false, true),
  ('production_simulation','Production simulée', false, true, 'info', true, false, true),
  ('production_enabled','Production active', true, false, 'warn', true, false, false);

-- SEED STRATEGIES
insert into public.strategies_config (strategy_code, label, description, enabled, params_json, sensitivity_level) values
  ('swift-core','Swift Core','Impulsions court terme avec filtre anti faux positifs.', true,
   '{"minConfidence":62,"cooldownMinutes":8,"maxNotionalPct":12}'::jsonb, 'normal'),
  ('ema-rsi-5m-pullback','EMA + RSI 5m Pullback','Repli sur EMA avec confirmation RSI en 5 minutes.', true,
   '{"emaFast":9,"emaSlow":21,"rsiPeriod":14,"rsiMax":42,"minConfidence":65,"cooldownMinutes":12}'::jsonb, 'normal'),
  ('ema-vwap-rsi-confirm','EMA + VWAP + RSI Confirm','Tendance intraday confirmée par VWAP et RSI.', false,
   '{"emaFast":20,"vwapWindow":60,"rsiPeriod":14,"rsiMin":52,"minConfidence":70,"cooldownMinutes":15}'::jsonb, 'sensitive');

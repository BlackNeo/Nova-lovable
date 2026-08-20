
create table public.provider_secrets (
  id uuid primary key default gen_random_uuid(),
  provider_name text not null unique,
  cipher_text text not null,
  iv text not null,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
revoke all on public.provider_secrets from anon, authenticated;
grant all on public.provider_secrets to service_role;
alter table public.provider_secrets enable row level security;
create trigger trg_provider_secrets_updated before update on public.provider_secrets
  for each row execute function public.update_updated_at_column();

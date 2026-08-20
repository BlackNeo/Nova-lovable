create table public.test_sessions (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  notes text,
  environment_code text not null default 'simulation',
  status text not null default 'running',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  snapshot_json jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

grant select, insert, update, delete on public.test_sessions to authenticated;
grant all on public.test_sessions to service_role;

alter table public.test_sessions enable row level security;

create policy "test sessions read" on public.test_sessions
  for select to authenticated
  using (private.has_permission(auth.uid(), 'simulation.read') or private.has_permission(auth.uid(), 'config.read'));

create policy "test sessions write" on public.test_sessions
  for insert to authenticated
  with check (private.has_permission(auth.uid(), 'config.write'));

create policy "test sessions update" on public.test_sessions
  for update to authenticated
  using (private.has_permission(auth.uid(), 'config.write'))
  with check (private.has_permission(auth.uid(), 'config.write'));

create policy "test sessions delete" on public.test_sessions
  for delete to authenticated
  using (private.has_permission(auth.uid(), 'config.write'));

create trigger update_test_sessions_updated_at
  before update on public.test_sessions
  for each row execute function public.update_updated_at_column();

create index test_sessions_status_idx on public.test_sessions (status, started_at desc);
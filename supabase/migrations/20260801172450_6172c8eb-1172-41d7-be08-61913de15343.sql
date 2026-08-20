ALTER TABLE public.provider_config_metadata
  ADD COLUMN IF NOT EXISTS key_label text,
  ADD COLUMN IF NOT EXISTS key_scopes text NOT NULL DEFAULT 'read',
  ADD COLUMN IF NOT EXISTS account_reference text;
CREATE TABLE public.provider_registry (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  provider_code text NOT NULL UNIQUE,
  label text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT false,
  api_base_url text NOT NULL,
  quote_currency text NOT NULL DEFAULT 'USD',
  connection_mode text NOT NULL DEFAULT 'read_only',
  connection_status text NOT NULL DEFAULT 'not_configured',
  last_connection_test_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.provider_registry TO authenticated;
GRANT ALL ON public.provider_registry TO service_role;
ALTER TABLE public.provider_registry ENABLE ROW LEVEL SECURITY;
CREATE POLICY "provider_registry_read" ON public.provider_registry FOR SELECT TO authenticated USING (true);
CREATE TRIGGER provider_registry_updated BEFORE UPDATE ON public.provider_registry FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.canonical_provider_state (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  singleton boolean NOT NULL DEFAULT true UNIQUE,
  provider_code text NOT NULL DEFAULT 'bitpanda_fusion',
  connection_state text NOT NULL DEFAULT 'disconnected',
  quote_currency text NOT NULL DEFAULT 'USD',
  trading_blocked boolean NOT NULL DEFAULT false,
  block_reason text,
  balances_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  orders_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  positions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  rules_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  gross_balance_usd numeric NOT NULL DEFAULT 0,
  locked_balance_usd numeric NOT NULL DEFAULT 0,
  free_balance_usd numeric NOT NULL DEFAULT 0,
  open_exposure_usd numeric NOT NULL DEFAULT 0,
  internal_balance_usd numeric NOT NULL DEFAULT 0,
  drift_pct numeric NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  resync_count integer NOT NULL DEFAULT 0,
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.canonical_provider_state TO authenticated;
GRANT ALL ON public.canonical_provider_state TO service_role;
ALTER TABLE public.canonical_provider_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY "canonical_provider_state_read" ON public.canonical_provider_state FOR SELECT TO authenticated USING (true);
CREATE TRIGGER canonical_provider_state_updated BEFORE UPDATE ON public.canonical_provider_state FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

INSERT INTO public.provider_registry (provider_code, label, enabled, is_active, api_base_url, connection_mode)
VALUES
  ('bitpanda_fusion', 'Bitpanda Fusion', true, true, 'https://api.fusion.bitpanda.com', 'read_only'),
  ('binance', 'Binance', true, false, 'https://api.binance.com', 'read_only');

INSERT INTO public.canonical_provider_state (singleton, provider_code) VALUES (true, 'bitpanda_fusion');

INSERT INTO public.provider_config_metadata (provider_name, quote_currency, api_base_url, connection_mode, secret_configured, connection_status, active_environment, key_scopes)
SELECT 'binance', 'USD', 'https://api.binance.com', 'read_only', false, 'not_configured', 'simulation', 'read'
WHERE NOT EXISTS (SELECT 1 FROM public.provider_config_metadata WHERE provider_name = 'binance');
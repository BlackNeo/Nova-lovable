CREATE TABLE public.positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair text NOT NULL,
  strategy_id text NOT NULL,
  direction text NOT NULL DEFAULT 'long',
  status text NOT NULL DEFAULT 'open',
  environment_code text NOT NULL DEFAULT 'simulation',
  simulated boolean NOT NULL DEFAULT true,
  entry_price numeric NOT NULL,
  current_price numeric NOT NULL DEFAULT 0,
  initial_take_profit numeric NOT NULL,
  initial_stop_loss numeric NOT NULL,
  take_profit numeric NOT NULL,
  stop_loss numeric NOT NULL,
  notional_usd numeric NOT NULL DEFAULT 0,
  fee_rate numeric NOT NULL DEFAULT 0.0025,
  estimated_fees_usd numeric NOT NULL DEFAULT 0,
  estimated_slippage_usd numeric NOT NULL DEFAULT 0,
  regime_at_entry text NOT NULL DEFAULT 'NEUTRAL',
  confidence numeric NOT NULL DEFAULT 0,
  entry_reason text NOT NULL DEFAULT '',
  protection_phase text NOT NULL DEFAULT 'sl_initial',
  peak_price numeric NOT NULL DEFAULT 0,
  trough_price numeric NOT NULL DEFAULT 0,
  unrealized_pnl_usd numeric NOT NULL DEFAULT 0,
  realized_pnl_usd numeric,
  close_reason text,
  opened_at timestamp with time zone NOT NULL DEFAULT now(),
  closed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT ON public.positions TO authenticated;
GRANT ALL ON public.positions TO service_role;
ALTER TABLE public.positions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "positions read" ON public.positions FOR SELECT TO authenticated
  USING (private.has_permission(auth.uid(), 'strategies.read') OR private.has_permission(auth.uid(), 'config.read'));

CREATE INDEX positions_status_idx ON public.positions (status, opened_at DESC);
CREATE INDEX positions_pair_idx ON public.positions (pair, status);

CREATE TRIGGER positions_updated_at BEFORE UPDATE ON public.positions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.position_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position_id uuid NOT NULL REFERENCES public.positions(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  message text NOT NULL DEFAULT '',
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT ON public.position_events TO authenticated;
GRANT ALL ON public.position_events TO service_role;
ALTER TABLE public.position_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "position events read" ON public.position_events FOR SELECT TO authenticated
  USING (private.has_permission(auth.uid(), 'strategies.read') OR private.has_permission(auth.uid(), 'config.read'));

CREATE INDEX position_events_position_idx ON public.position_events (position_id, created_at DESC);

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  priority text NOT NULL DEFAULT 'MEDIUM',
  title text NOT NULL,
  message text NOT NULL DEFAULT '',
  pair text,
  strategy_id text,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  aggregate_key text,
  occurrence_count integer NOT NULL DEFAULT 1,
  last_occurrence_at timestamp with time zone NOT NULL DEFAULT now(),
  read_at timestamp with time zone,
  archived_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT, UPDATE ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY "notifications read" ON public.notifications FOR SELECT TO authenticated USING (true);
CREATE POLICY "notifications mark" ON public.notifications FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

CREATE INDEX notifications_feed_idx ON public.notifications (archived_at, created_at DESC);
CREATE UNIQUE INDEX notifications_aggregate_idx ON public.notifications (aggregate_key) WHERE aggregate_key IS NOT NULL;

CREATE TRIGGER notifications_updated_at BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
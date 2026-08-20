CREATE TABLE public.order_events (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  event_key text NOT NULL,
  cycle_id text,
  pair text NOT NULL,
  strategy_id text NOT NULL,
  side text NOT NULL DEFAULT 'long',
  status text NOT NULL,
  stage text NOT NULL DEFAULT 'detection',
  rejection_reason text,
  reason_detail text,
  position_id uuid REFERENCES public.positions(id) ON DELETE SET NULL,
  environment_code text NOT NULL DEFAULT 'simulation',
  simulated boolean NOT NULL DEFAULT true,
  entry_price numeric,
  take_profit numeric,
  stop_loss numeric,
  notional_usd numeric,
  confidence numeric,
  expected_net_pnl_usd numeric,
  regime text,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurrence_count integer NOT NULL DEFAULT 1,
  first_seen_at timestamp with time zone NOT NULL DEFAULT now(),
  last_seen_at timestamp with time zone NOT NULL DEFAULT now(),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX order_events_event_key_idx ON public.order_events (event_key);
CREATE INDEX order_events_last_seen_idx ON public.order_events (last_seen_at DESC);
CREATE INDEX order_events_status_idx ON public.order_events (status);
CREATE INDEX order_events_pair_idx ON public.order_events (pair, strategy_id);

GRANT SELECT ON public.order_events TO authenticated;
GRANT ALL ON public.order_events TO service_role;

ALTER TABLE public.order_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read order events"
ON public.order_events FOR SELECT TO authenticated USING (true);

CREATE TRIGGER update_order_events_updated_at
BEFORE UPDATE ON public.order_events
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
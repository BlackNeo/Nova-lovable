CREATE TABLE public.copilot_offers (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  pair text NOT NULL,
  strategy_id text NOT NULL,
  regime text,
  cycle_id text,
  environment_code text NOT NULL DEFAULT 'simulation',
  status text NOT NULL DEFAULT 'pending',
  expected_net_pnl_usd numeric NOT NULL DEFAULT 0,
  confidence numeric NOT NULL DEFAULT 0,
  required_confidence numeric NOT NULL DEFAULT 0,
  soft_passed text[] NOT NULL DEFAULT '{}',
  copilot_reason text,
  entry_price numeric NOT NULL DEFAULT 0,
  notional_usd numeric NOT NULL DEFAULT 0,
  size_reduction_factor numeric NOT NULL DEFAULT 1,
  decision_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  auto_mode_evaluation jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamp with time zone NOT NULL DEFAULT (now() + interval '5 minutes'),
  decided_at timestamp with time zone,
  decided_by uuid,
  decision_note text,
  position_id uuid REFERENCES public.positions(id),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX copilot_offers_status_idx ON public.copilot_offers (status, created_at DESC);
CREATE INDEX copilot_offers_pair_idx ON public.copilot_offers (pair, strategy_id, created_at DESC);

GRANT SELECT ON public.copilot_offers TO authenticated;
GRANT ALL ON public.copilot_offers TO service_role;

ALTER TABLE public.copilot_offers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "copilot_offers_read" ON public.copilot_offers
FOR SELECT TO authenticated
USING (
  private.has_permission(auth.uid(), 'production.read')
  OR private.has_permission(auth.uid(), 'monitoring.read')
  OR private.has_permission(auth.uid(), 'logs.read')
  OR private.has_permission(auth.uid(), 'logs.read_limited')
);

CREATE TRIGGER update_copilot_offers_updated_at
BEFORE UPDATE ON public.copilot_offers
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
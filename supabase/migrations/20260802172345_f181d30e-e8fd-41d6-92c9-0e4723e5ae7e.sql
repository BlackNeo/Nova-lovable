ALTER TABLE public.positions
  ADD COLUMN IF NOT EXISTS cycle_id text,
  ADD COLUMN IF NOT EXISTS expected_net_pnl_usd numeric,
  ADD COLUMN IF NOT EXISTS strategy_decision_key text;

CREATE INDEX IF NOT EXISTS positions_cycle_id_idx ON public.positions (cycle_id);
CREATE INDEX IF NOT EXISTS positions_decision_key_idx ON public.positions (strategy_decision_key);
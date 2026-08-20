ALTER TABLE public.positions
  ADD COLUMN IF NOT EXISTS realized_gross_pnl_usd numeric,
  ADD COLUMN IF NOT EXISTS realized_fees_usd numeric,
  ADD COLUMN IF NOT EXISTS realized_slippage_usd numeric,
  ADD COLUMN IF NOT EXISTS delta_expected_vs_realized_usd numeric,
  ADD COLUMN IF NOT EXISTS cost_basis text,
  ADD COLUMN IF NOT EXISTS provider_code text,
  ADD COLUMN IF NOT EXISTS exit_price numeric;

CREATE INDEX IF NOT EXISTS positions_calibration_idx
  ON public.positions (pair, strategy_id, closed_at DESC);
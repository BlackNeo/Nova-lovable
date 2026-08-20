CREATE TABLE public.strategy_confidence_stats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair text NOT NULL,
  strategy text NOT NULL,
  trades_count integer NOT NULL DEFAULT 0,
  wins_count integer NOT NULL DEFAULT 0,
  win_rate numeric NOT NULL DEFAULT 0,
  avg_pnl_usd numeric NOT NULL DEFAULT 0,
  total_pnl_usd numeric NOT NULL DEFAULT 0,
  current_threshold numeric NOT NULL DEFAULT 72,
  last_trade_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pair, strategy)
);

GRANT SELECT ON public.strategy_confidence_stats TO authenticated;
GRANT ALL ON public.strategy_confidence_stats TO service_role;

ALTER TABLE public.strategy_confidence_stats ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated can read confidence stats"
ON public.strategy_confidence_stats
FOR SELECT
TO authenticated
USING (true);

CREATE TRIGGER update_strategy_confidence_stats_updated_at
BEFORE UPDATE ON public.strategy_confidence_stats
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
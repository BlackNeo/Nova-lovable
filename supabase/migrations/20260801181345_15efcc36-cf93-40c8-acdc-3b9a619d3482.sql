
CREATE TABLE public.market_pairs_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair text NOT NULL UNIQUE,
  base_asset text NOT NULL,
  quote_asset text NOT NULL DEFAULT 'USD',
  active boolean NOT NULL DEFAULT true,
  tick_size numeric NOT NULL DEFAULT 0.01,
  size_increment numeric NOT NULL DEFAULT 0.0001,
  amount_increment numeric NOT NULL DEFAULT 0.0001,
  min_order_amount numeric NOT NULL DEFAULT 10,
  max_order_amount numeric NOT NULL DEFAULT 1000000,
  raw_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.market_pairs_cache TO authenticated;
GRANT ALL ON public.market_pairs_cache TO service_role;
ALTER TABLE public.market_pairs_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY "market pairs read" ON public.market_pairs_cache FOR SELECT TO authenticated
USING (private.has_permission(auth.uid(), 'strategies.read') OR private.has_permission(auth.uid(), 'config.read'));
CREATE TRIGGER market_pairs_cache_updated_at BEFORE UPDATE ON public.market_pairs_cache
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.market_candles_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair text NOT NULL,
  timeframe text NOT NULL,
  candles_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  candle_count integer NOT NULL DEFAULT 0,
  last_candle_at timestamptz,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pair, timeframe)
);
GRANT SELECT ON public.market_candles_cache TO authenticated;
GRANT ALL ON public.market_candles_cache TO service_role;
ALTER TABLE public.market_candles_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY "market candles read" ON public.market_candles_cache FOR SELECT TO authenticated
USING (private.has_permission(auth.uid(), 'strategies.read') OR private.has_permission(auth.uid(), 'config.read'));
CREATE TRIGGER market_candles_cache_updated_at BEFORE UPDATE ON public.market_candles_cache
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.market_tickers_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair text NOT NULL UNIQUE,
  last_price numeric NOT NULL DEFAULT 0,
  price_change_24h numeric NOT NULL DEFAULT 0,
  volume_24h numeric NOT NULL DEFAULT 0,
  high_24h numeric NOT NULL DEFAULT 0,
  low_24h numeric NOT NULL DEFAULT 0,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.market_tickers_cache TO authenticated;
GRANT ALL ON public.market_tickers_cache TO service_role;
ALTER TABLE public.market_tickers_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY "market tickers read" ON public.market_tickers_cache FOR SELECT TO authenticated
USING (private.has_permission(auth.uid(), 'strategies.read') OR private.has_permission(auth.uid(), 'config.read'));
CREATE TRIGGER market_tickers_cache_updated_at BEFORE UPDATE ON public.market_tickers_cache
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.market_orderbook_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair text NOT NULL UNIQUE,
  best_bid numeric NOT NULL DEFAULT 0,
  best_ask numeric NOT NULL DEFAULT 0,
  spread_absolute numeric NOT NULL DEFAULT 0,
  spread_percent numeric NOT NULL DEFAULT 0,
  bid_depth_top_n numeric NOT NULL DEFAULT 0,
  ask_depth_top_n numeric NOT NULL DEFAULT 0,
  imbalance_ratio numeric NOT NULL DEFAULT 0,
  levels_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.market_orderbook_cache TO authenticated;
GRANT ALL ON public.market_orderbook_cache TO service_role;
ALTER TABLE public.market_orderbook_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY "market orderbook read" ON public.market_orderbook_cache FOR SELECT TO authenticated
USING (private.has_permission(auth.uid(), 'strategies.read') OR private.has_permission(auth.uid(), 'config.read'));
CREATE TRIGGER market_orderbook_cache_updated_at BEFORE UPDATE ON public.market_orderbook_cache
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.market_indicators_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair text NOT NULL UNIQUE,
  indicators_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  constants_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  computed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.market_indicators_cache TO authenticated;
GRANT ALL ON public.market_indicators_cache TO service_role;
ALTER TABLE public.market_indicators_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY "market indicators read" ON public.market_indicators_cache FOR SELECT TO authenticated
USING (private.has_permission(auth.uid(), 'strategies.read') OR private.has_permission(auth.uid(), 'config.read'));
CREATE TRIGGER market_indicators_cache_updated_at BEFORE UPDATE ON public.market_indicators_cache
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.market_regime_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  pair text,
  regime text NOT NULL DEFAULT 'NEUTRAL',
  bias text NOT NULL DEFAULT 'neutral',
  score numeric NOT NULL DEFAULT 0,
  details_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  computed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX market_regime_cache_scope_pair_idx ON public.market_regime_cache (scope, COALESCE(pair, '*'));
GRANT SELECT ON public.market_regime_cache TO authenticated;
GRANT ALL ON public.market_regime_cache TO service_role;
ALTER TABLE public.market_regime_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY "market regime read" ON public.market_regime_cache FOR SELECT TO authenticated
USING (private.has_permission(auth.uid(), 'strategies.read') OR private.has_permission(auth.uid(), 'config.read'));
CREATE TRIGGER market_regime_cache_updated_at BEFORE UPDATE ON public.market_regime_cache
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


INSERT INTO public.strategies_config (strategy_code, label, description, enabled, params_json, sensitivity_level)
VALUES ('ema-vwap-rsi', 'EMA VWAP RSI', 'Confirmation de tendance EMA + VWAP avec filtre RSI', true, '{}'::jsonb, 'normal')
ON CONFLICT (strategy_code) DO UPDATE SET enabled = true, label = EXCLUDED.label, updated_at = now();

UPDATE public.strategies_config SET enabled = true, updated_at = now()
WHERE strategy_code IN ('ema-rsi-5m','pullback','breakout-atr','ema-vwap-rsi');

UPDATE public.strategies_config SET enabled = false, updated_at = now()
WHERE strategy_code NOT IN ('ema-rsi-5m','pullback','breakout-atr','ema-vwap-rsi');

INSERT INTO public.pair_strategy_config (pair_code, strategy_id, enabled, priority_rank, params_json, status)
SELECT v.pair_code, v.strategy_id, true, v.rank, '{}'::jsonb, 'active'
FROM (VALUES
  ('BTC-USDC','ema-rsi-5m',1),
  ('BTC-USDC','pullback',2),
  ('ETH-USDC','ema-vwap-rsi',1),
  ('ETH-USDC','pullback',2),
  ('SOL-USDC','pullback',1),
  ('SOL-USDC','breakout-atr',2),
  ('BNB-USDC','ema-rsi-5m',1),
  ('BNB-USDC','ema-vwap-rsi',2),
  ('LTC-USDC','ema-vwap-rsi',1),
  ('LTC-USDC','pullback',2)
) AS v(pair_code, strategy_id, rank)
WHERE NOT EXISTS (
  SELECT 1 FROM public.pair_strategy_config p
  WHERE p.pair_code = v.pair_code AND p.strategy_id = v.strategy_id
);

UPDATE public.pair_strategy_config SET enabled = false, status = 'inactive', updated_at = now();

UPDATE public.pair_strategy_config p SET enabled = true, status = 'active', priority_rank = v.rank, updated_at = now()
FROM (VALUES
  ('BTC-USDC','ema-rsi-5m',1),
  ('BTC-USDC','pullback',2),
  ('ETH-USDC','ema-vwap-rsi',1),
  ('ETH-USDC','pullback',2),
  ('SOL-USDC','pullback',1),
  ('SOL-USDC','breakout-atr',2),
  ('BNB-USDC','ema-rsi-5m',1),
  ('BNB-USDC','ema-vwap-rsi',2),
  ('LTC-USDC','ema-vwap-rsi',1),
  ('LTC-USDC','pullback',2)
) AS v(pair_code, strategy_id, rank)
WHERE p.pair_code = v.pair_code AND p.strategy_id = v.strategy_id;

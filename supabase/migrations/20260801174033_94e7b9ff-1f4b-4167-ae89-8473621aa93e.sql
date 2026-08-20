CREATE TABLE public.pair_strategy_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair_code text NOT NULL,
  strategy_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  priority_rank integer NOT NULL DEFAULT 99,
  params_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'inactive',
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pair_code, strategy_id)
);

GRANT SELECT ON public.pair_strategy_config TO authenticated;
GRANT ALL ON public.pair_strategy_config TO service_role;

ALTER TABLE public.pair_strategy_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "pair strategy config read"
ON public.pair_strategy_config
FOR SELECT
TO authenticated
USING (public.has_permission(auth.uid(), 'strategies.read') OR public.has_permission(auth.uid(), 'config.read'));

CREATE TRIGGER update_pair_strategy_config_updated_at
BEFORE UPDATE ON public.pair_strategy_config
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE INDEX pair_strategy_config_pair_idx ON public.pair_strategy_config (pair_code);

INSERT INTO public.strategies_config (strategy_code, label, description, enabled, params_json, sensitivity_level) VALUES
  ('swift', 'Swift', 'moteur principal court terme multi-filtre', true, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.15,"cooldownMinutes":20,"tpPercent":1,"slPercent":0.6,"minExpectedNetProfitUsd":0.3}'::jsonb, 'normal'),
  ('swift-custom', 'Swift Custom', 'variante plus nerveuse et adaptable selon la paire', true, '{"trendMode":"balanced","entryAggressiveness":0.7,"emaFast":9,"emaSlow":21,"rsiLength":14,"volumeFactor":1.25,"pullbackDepthPercent":0.8,"cooldownMinutes":30,"tpPercent":1.5,"slPercent":0.85}'::jsonb, 'normal'),
  ('ema-rsi-5m', 'EMA RSI 5m', 'stratégie standard simple pour impulsion courte', true, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":53,"shortMaxRsi":47,"minTrendGapPercent":0.18,"cooldownMinutes":20,"tpPercent":0.9,"slPercent":0.55}'::jsonb, 'normal'),
  ('pullback', 'Pullback Trend Continuation', 'reprise de tendance après retracement contrôlé', true, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.6,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.1,"cooldownMinutes":25,"tpPercent":1.2,"slPercent":0.65}'::jsonb, 'normal'),
  ('breakout-atr', 'Breakout Volume ATR Confirm', 'cassure propre avec validation volume + volatilité', true, '{"breakoutLookback":12,"atrLength":14,"minAtrPercent":0.5,"volumeFactor":1.35,"candleCloseConfirmation":true,"cooldownMinutes":32,"tpPercent":1.6,"slPercent":0.85}'::jsonb, 'normal')
ON CONFLICT (strategy_code) DO NOTHING;

INSERT INTO public.pair_strategy_config (pair_code, strategy_id, enabled, priority_rank, params_json, status) VALUES
  ('BTC-USD', 'swift', true, 1, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.15,"cooldownMinutes":20,"tpPercent":0.9,"slPercent":0.55,"minExpectedNetProfitUsd":0.35}'::jsonb, 'active'),
  ('BTC-USD', 'swift-custom', false, 99, '{"trendMode":"balanced","entryAggressiveness":0.7,"emaFast":9,"emaSlow":21,"rsiLength":14,"volumeFactor":1.25,"pullbackDepthPercent":0.8,"cooldownMinutes":30,"tpPercent":1.5,"slPercent":0.85}'::jsonb, 'inactive'),
  ('BTC-USD', 'ema-rsi-5m', true, 2, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":53,"shortMaxRsi":47,"minTrendGapPercent":0.18,"cooldownMinutes":20,"tpPercent":0.8,"slPercent":0.5}'::jsonb, 'active'),
  ('BTC-USD', 'pullback', true, 3, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.45,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.05,"cooldownMinutes":25,"tpPercent":1,"slPercent":0.55}'::jsonb, 'active'),
  ('BTC-USD', 'breakout-atr', false, 99, '{"breakoutLookback":12,"atrLength":14,"minAtrPercent":0.5,"volumeFactor":1.35,"candleCloseConfirmation":true,"cooldownMinutes":32,"tpPercent":1.6,"slPercent":0.85}'::jsonb, 'inactive'),
  ('ETH-USD', 'swift', true, 1, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.18,"cooldownMinutes":18,"tpPercent":1,"slPercent":0.6,"minExpectedNetProfitUsd":0.35}'::jsonb, 'active'),
  ('ETH-USD', 'swift-custom', false, 99, '{"trendMode":"balanced","entryAggressiveness":0.7,"emaFast":9,"emaSlow":21,"rsiLength":14,"volumeFactor":1.25,"pullbackDepthPercent":0.8,"cooldownMinutes":30,"tpPercent":1.5,"slPercent":0.85}'::jsonb, 'inactive'),
  ('ETH-USD', 'ema-rsi-5m', true, 2, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":52,"shortMaxRsi":48,"minTrendGapPercent":0.2,"cooldownMinutes":18,"tpPercent":0.95,"slPercent":0.55}'::jsonb, 'active'),
  ('ETH-USD', 'pullback', true, 3, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.55,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.1,"cooldownMinutes":22,"tpPercent":1.15,"slPercent":0.6}'::jsonb, 'active'),
  ('ETH-USD', 'breakout-atr', false, 99, '{"breakoutLookback":12,"atrLength":14,"minAtrPercent":0.5,"volumeFactor":1.35,"candleCloseConfirmation":true,"cooldownMinutes":32,"tpPercent":1.6,"slPercent":0.85}'::jsonb, 'inactive'),
  ('SOL-USD', 'swift', false, 99, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.15,"cooldownMinutes":20,"tpPercent":1,"slPercent":0.6,"minExpectedNetProfitUsd":0.3}'::jsonb, 'inactive'),
  ('SOL-USD', 'swift-custom', true, 1, '{"trendMode":"aggressive","entryAggressiveness":0.75,"emaFast":8,"emaSlow":21,"rsiLength":13,"volumeFactor":1.25,"pullbackDepthPercent":0.8,"cooldownMinutes":30,"tpPercent":1.6,"slPercent":0.85}'::jsonb, 'active'),
  ('SOL-USD', 'ema-rsi-5m', false, 99, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":53,"shortMaxRsi":47,"minTrendGapPercent":0.18,"cooldownMinutes":20,"tpPercent":0.9,"slPercent":0.55}'::jsonb, 'inactive'),
  ('SOL-USD', 'pullback', true, 2, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.9,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.15,"cooldownMinutes":28,"tpPercent":1.7,"slPercent":0.9}'::jsonb, 'active'),
  ('SOL-USD', 'breakout-atr', true, 3, '{"breakoutLookback":12,"atrLength":14,"minAtrPercent":0.55,"volumeFactor":1.4,"candleCloseConfirmation":true,"cooldownMinutes":35,"tpPercent":1.9,"slPercent":0.95}'::jsonb, 'active'),
  ('LTC-USD', 'swift', true, 1, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.08,"cooldownMinutes":20,"tpPercent":0.9,"slPercent":0.55,"minExpectedNetProfitUsd":0.3}'::jsonb, 'active'),
  ('LTC-USD', 'swift-custom', false, 99, '{"trendMode":"balanced","entryAggressiveness":0.7,"emaFast":9,"emaSlow":21,"rsiLength":14,"volumeFactor":1.25,"pullbackDepthPercent":0.8,"cooldownMinutes":30,"tpPercent":1.5,"slPercent":0.85}'::jsonb, 'inactive'),
  ('LTC-USD', 'ema-rsi-5m', true, 2, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":52,"shortMaxRsi":48,"minTrendGapPercent":0.16,"cooldownMinutes":20,"tpPercent":0.85,"slPercent":0.5}'::jsonb, 'active'),
  ('LTC-USD', 'pullback', true, 3, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.5,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.05,"cooldownMinutes":24,"tpPercent":1,"slPercent":0.58}'::jsonb, 'active'),
  ('LTC-USD', 'breakout-atr', false, 99, '{"breakoutLookback":12,"atrLength":14,"minAtrPercent":0.5,"volumeFactor":1.35,"candleCloseConfirmation":true,"cooldownMinutes":32,"tpPercent":1.6,"slPercent":0.85}'::jsonb, 'inactive'),
  ('BNB-USD', 'swift', true, 1, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.12,"cooldownMinutes":22,"tpPercent":0.95,"slPercent":0.55,"minExpectedNetProfitUsd":0.32}'::jsonb, 'active'),
  ('BNB-USD', 'swift-custom', false, 99, '{"trendMode":"balanced","entryAggressiveness":0.7,"emaFast":9,"emaSlow":21,"rsiLength":14,"volumeFactor":1.25,"pullbackDepthPercent":0.8,"cooldownMinutes":30,"tpPercent":1.5,"slPercent":0.85}'::jsonb, 'inactive'),
  ('BNB-USD', 'ema-rsi-5m', false, 99, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":53,"shortMaxRsi":47,"minTrendGapPercent":0.18,"cooldownMinutes":20,"tpPercent":0.9,"slPercent":0.55}'::jsonb, 'inactive'),
  ('BNB-USD', 'pullback', true, 2, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.55,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.1,"cooldownMinutes":24,"tpPercent":1.1,"slPercent":0.6}'::jsonb, 'active'),
  ('BNB-USD', 'breakout-atr', true, 3, '{"breakoutLookback":10,"atrLength":14,"minAtrPercent":0.4,"volumeFactor":1.25,"candleCloseConfirmation":true,"cooldownMinutes":30,"tpPercent":1.35,"slPercent":0.7}'::jsonb, 'active'),
  ('LINK-USD', 'swift', false, 99, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.15,"cooldownMinutes":20,"tpPercent":1,"slPercent":0.6,"minExpectedNetProfitUsd":0.3}'::jsonb, 'inactive'),
  ('LINK-USD', 'swift-custom', true, 1, '{"trendMode":"balanced","entryAggressiveness":0.65,"emaFast":9,"emaSlow":21,"rsiLength":14,"volumeFactor":1.22,"pullbackDepthPercent":0.7,"cooldownMinutes":28,"tpPercent":1.35,"slPercent":0.75}'::jsonb, 'active'),
  ('LINK-USD', 'ema-rsi-5m', false, 99, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":53,"shortMaxRsi":47,"minTrendGapPercent":0.18,"cooldownMinutes":20,"tpPercent":0.9,"slPercent":0.55}'::jsonb, 'inactive'),
  ('LINK-USD', 'pullback', true, 2, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.75,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.12,"cooldownMinutes":26,"tpPercent":1.45,"slPercent":0.78}'::jsonb, 'active'),
  ('LINK-USD', 'breakout-atr', true, 3, '{"breakoutLookback":12,"atrLength":14,"minAtrPercent":0.48,"volumeFactor":1.35,"candleCloseConfirmation":true,"cooldownMinutes":32,"tpPercent":1.55,"slPercent":0.82}'::jsonb, 'active'),
  ('DOGE-USD', 'swift', false, 99, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.15,"cooldownMinutes":20,"tpPercent":1,"slPercent":0.6,"minExpectedNetProfitUsd":0.3}'::jsonb, 'inactive'),
  ('DOGE-USD', 'swift-custom', true, 1, '{"trendMode":"aggressive","entryAggressiveness":0.82,"emaFast":8,"emaSlow":20,"rsiLength":12,"volumeFactor":1.45,"pullbackDepthPercent":1,"cooldownMinutes":35,"tpPercent":1.8,"slPercent":1}'::jsonb, 'active'),
  ('DOGE-USD', 'ema-rsi-5m', false, 99, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":53,"shortMaxRsi":47,"minTrendGapPercent":0.18,"cooldownMinutes":20,"tpPercent":0.9,"slPercent":0.55}'::jsonb, 'inactive'),
  ('DOGE-USD', 'pullback', false, 99, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.6,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.1,"cooldownMinutes":25,"tpPercent":1.2,"slPercent":0.65}'::jsonb, 'inactive'),
  ('DOGE-USD', 'breakout-atr', true, 2, '{"breakoutLookback":14,"atrLength":14,"minAtrPercent":0.7,"volumeFactor":1.6,"candleCloseConfirmation":true,"cooldownMinutes":40,"tpPercent":2,"slPercent":1.05}'::jsonb, 'active'),
  ('TRX-USD', 'swift', false, 99, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.15,"cooldownMinutes":20,"tpPercent":1,"slPercent":0.6,"minExpectedNetProfitUsd":0.3}'::jsonb, 'inactive'),
  ('TRX-USD', 'swift-custom', false, 99, '{"trendMode":"balanced","entryAggressiveness":0.7,"emaFast":9,"emaSlow":21,"rsiLength":14,"volumeFactor":1.25,"pullbackDepthPercent":0.8,"cooldownMinutes":30,"tpPercent":1.5,"slPercent":0.85}'::jsonb, 'inactive'),
  ('TRX-USD', 'ema-rsi-5m', true, 1, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":54,"shortMaxRsi":46,"minTrendGapPercent":0.14,"cooldownMinutes":18,"tpPercent":0.7,"slPercent":0.42}'::jsonb, 'active'),
  ('TRX-USD', 'pullback', true, 2, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.4,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.02,"cooldownMinutes":20,"tpPercent":0.82,"slPercent":0.45}'::jsonb, 'active'),
  ('TRX-USD', 'breakout-atr', false, 99, '{"breakoutLookback":12,"atrLength":14,"minAtrPercent":0.5,"volumeFactor":1.35,"candleCloseConfirmation":true,"cooldownMinutes":32,"tpPercent":1.6,"slPercent":0.85}'::jsonb, 'inactive'),
  ('SUI-USD', 'swift', false, 99, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.15,"cooldownMinutes":20,"tpPercent":1,"slPercent":0.6,"minExpectedNetProfitUsd":0.3}'::jsonb, 'inactive'),
  ('SUI-USD', 'swift-custom', true, 1, '{"trendMode":"aggressive","entryAggressiveness":0.78,"emaFast":8,"emaSlow":21,"rsiLength":13,"volumeFactor":1.32,"pullbackDepthPercent":0.95,"cooldownMinutes":32,"tpPercent":1.7,"slPercent":0.95}'::jsonb, 'active'),
  ('SUI-USD', 'ema-rsi-5m', false, 99, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":53,"shortMaxRsi":47,"minTrendGapPercent":0.18,"cooldownMinutes":20,"tpPercent":0.9,"slPercent":0.55}'::jsonb, 'inactive'),
  ('SUI-USD', 'pullback', true, 2, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.85,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.18,"cooldownMinutes":30,"tpPercent":1.8,"slPercent":0.98}'::jsonb, 'active'),
  ('SUI-USD', 'breakout-atr', true, 3, '{"breakoutLookback":12,"atrLength":14,"minAtrPercent":0.6,"volumeFactor":1.45,"candleCloseConfirmation":true,"cooldownMinutes":38,"tpPercent":2,"slPercent":1.05}'::jsonb, 'active'),
  ('XRP-USD', 'swift', false, 99, '{"trendFilterEnabled":true,"emaFast":9,"emaSlow":21,"rsiLength":14,"minVolumeFactor":1.15,"cooldownMinutes":20,"tpPercent":1,"slPercent":0.6,"minExpectedNetProfitUsd":0.3}'::jsonb, 'inactive'),
  ('XRP-USD', 'swift-custom', false, 99, '{"trendMode":"balanced","entryAggressiveness":0.7,"emaFast":9,"emaSlow":21,"rsiLength":14,"volumeFactor":1.25,"pullbackDepthPercent":0.8,"cooldownMinutes":30,"tpPercent":1.5,"slPercent":0.85}'::jsonb, 'inactive'),
  ('XRP-USD', 'ema-rsi-5m', true, 1, '{"timeframe":"5m","emaFast":9,"emaSlow":21,"rsiLength":14,"longMinRsi":53,"shortMaxRsi":47,"minTrendGapPercent":0.18,"cooldownMinutes":20,"tpPercent":0.95,"slPercent":0.55}'::jsonb, 'active'),
  ('XRP-USD', 'pullback', true, 2, '{"trendTimeframe":"15m","executionTimeframe":"5m","emaFast":9,"emaSlow":21,"pullbackMaxDepthPercent":0.55,"candleConfirmationRequired":true,"volumeConfirmationFactor":1.08,"cooldownMinutes":24,"tpPercent":1.1,"slPercent":0.58}'::jsonb, 'active'),
  ('XRP-USD', 'breakout-atr', true, 3, '{"breakoutLookback":11,"atrLength":14,"minAtrPercent":0.42,"volumeFactor":1.28,"candleCloseConfirmation":true,"cooldownMinutes":28,"tpPercent":1.3,"slPercent":0.68}'::jsonb, 'active')
ON CONFLICT (pair_code, strategy_id) DO NOTHING;
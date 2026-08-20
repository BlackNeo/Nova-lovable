
DROP INDEX IF EXISTS public.market_regime_cache_scope_pair_idx;
UPDATE public.market_regime_cache SET pair = '*' WHERE pair IS NULL;
ALTER TABLE public.market_regime_cache ALTER COLUMN pair SET DEFAULT '*';
ALTER TABLE public.market_regime_cache ALTER COLUMN pair SET NOT NULL;
ALTER TABLE public.market_regime_cache ADD CONSTRAINT market_regime_cache_scope_pair_key UNIQUE (scope, pair);

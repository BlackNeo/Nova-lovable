ALTER TABLE public.engine_control
  ADD COLUMN IF NOT EXISTS run_state text NOT NULL DEFAULT 'stopped',
  ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz,
  ADD COLUMN IF NOT EXISTS paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS auto_stop_hours numeric NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS daily_loss_limit_usd numeric NOT NULL DEFAULT 25,
  ADD COLUMN IF NOT EXISTS default_cooldown_minutes integer NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS guard_reason text;

CREATE TABLE IF NOT EXISTS public.engine_cooldowns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pair text NOT NULL,
  strategy_id text NOT NULL,
  until_at timestamptz NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pair, strategy_id)
);

GRANT SELECT ON public.engine_cooldowns TO authenticated;
GRANT ALL ON public.engine_cooldowns TO service_role;
ALTER TABLE public.engine_cooldowns ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated can read cooldowns" ON public.engine_cooldowns FOR SELECT TO authenticated USING (true);
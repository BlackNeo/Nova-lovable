CREATE TABLE public.engine_control (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  singleton boolean NOT NULL DEFAULT true UNIQUE,
  detection_enabled boolean NOT NULL DEFAULT true,
  orders_enabled boolean NOT NULL DEFAULT true,
  emergency_stopped boolean NOT NULL DEFAULT false,
  state_reason text,
  updated_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT ON public.engine_control TO authenticated;
GRANT ALL ON public.engine_control TO service_role;

ALTER TABLE public.engine_control ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read engine control"
ON public.engine_control FOR SELECT TO authenticated USING (true);

CREATE TRIGGER update_engine_control_updated_at
BEFORE UPDATE ON public.engine_control
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

INSERT INTO public.engine_control (singleton, detection_enabled, orders_enabled, emergency_stopped, state_reason)
VALUES (true, true, true, false, 'Moteur actif');
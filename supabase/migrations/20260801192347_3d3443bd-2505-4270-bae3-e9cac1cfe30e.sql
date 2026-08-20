DROP POLICY "notifications mark" ON public.notifications;
REVOKE UPDATE ON public.notifications FROM authenticated;
GRANT UPDATE (read_at, archived_at) ON public.notifications TO authenticated;
CREATE POLICY "notifications mark" ON public.notifications FOR UPDATE TO authenticated
  USING (private.has_permission(auth.uid(), 'logs.read') OR private.has_permission(auth.uid(), 'logs.read_limited') OR private.has_permission(auth.uid(), 'monitoring.read'))
  WITH CHECK (private.has_permission(auth.uid(), 'logs.read') OR private.has_permission(auth.uid(), 'logs.read_limited') OR private.has_permission(auth.uid(), 'monitoring.read'));
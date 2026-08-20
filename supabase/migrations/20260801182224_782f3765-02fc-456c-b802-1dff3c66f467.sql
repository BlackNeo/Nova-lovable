INSERT INTO public.permissions (code, label)
VALUES ('users.create', 'Créer un utilisateur')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE p.code = 'users.create'
  AND r.code IN ('super-admin', 'admin')
ON CONFLICT DO NOTHING;
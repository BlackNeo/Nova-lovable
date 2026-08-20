import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { supabase } from "@/integrations/supabase/client";
import { getMyContext } from "@/lib/auth.functions";

export interface SessionContext {
  userId: string;
  username: string;
  displayName: string | null;
  status: string;
  forcePasswordChange: boolean;
  roles: string[];
  permissions: string[];
}

export function useSession() {
  const fetchContext = useServerFn(getMyContext);
  const query = useQuery({
    queryKey: ["session-context"],
    queryFn: () => fetchContext(),
    staleTime: 60_000,
    retry: false,
  });

  const permissions = query.data?.permissions ?? [];
  return {
    ...query,
    session: (query.data ?? null) as SessionContext | null,
    can: (permission: string) => permissions.includes(permission),
    canAny: (list: string[]) => list.some((p) => permissions.includes(p)),
    isSuperAdmin: (query.data?.roles ?? []).includes("super-admin"),
  };
}

export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: async () => {
      await queryClient.cancelQueries();
      queryClient.clear();
      await supabase.auth.signOut();
    },
    onSuccess: () => {
      void navigate({ to: "/auth", replace: true });
    },
  });
}
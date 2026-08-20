import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";

import { getNotifications } from "@/lib/notifications.functions";

/** Catégories poussées sur mobile : uniquement les ordres acceptés et leurs issues. */
const PUSHED_CATEGORIES = new Set(["position_opened", "position_closed", "tp_hit", "sl_hit", "market_move"]);
const STORAGE_KEY = "nova-cockpit:alerts:seen";

export type AlertPermission = "unsupported" | "default" | "granted" | "denied";

/**
 * Fonctionnement en arrière-plan : le flux de notifications continue d'être
 * interrogé même onglet masqué, et les ordres acceptés déclenchent une
 * notification système sur mobile.
 */
export function useBackgroundAlerts() {
  const fetchNotifications = useServerFn(getNotifications);
  const [permission, setPermission] = useState<AlertPermission>("unsupported");
  const seen = useRef<Set<string>>(new Set());
  const primed = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    setPermission(Notification.permission as AlertPermission);
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) seen.current = new Set(JSON.parse(raw) as string[]);
    } catch {
      seen.current = new Set();
    }
  }, []);

  const requestPermission = useCallback(async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    const result = await Notification.requestPermission();
    setPermission(result as AlertPermission);
  }, []);

  const { data } = useQuery({
    queryKey: ["notifications", "background"],
    queryFn: () => fetchNotifications({ data: { limit: 30 } }),
    refetchInterval: 20_000,
    refetchIntervalInBackground: true,
  });

  useEffect(() => {
    const items = data?.items ?? [];
    if (items.length === 0) return;

    const fresh = items.filter((item) => PUSHED_CATEGORIES.has(item.category) && !seen.current.has(item.id));
    for (const item of fresh) seen.current.add(item.id);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...seen.current].slice(-200)));
    } catch {
      /* stockage indisponible */
    }

    // Premier passage : on mémorise sans notifier pour éviter un flot au chargement.
    if (!primed.current) {
      primed.current = true;
      return;
    }
    if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return;

    for (const item of fresh.slice(0, 3)) {
      try {
        new Notification(item.title, { body: item.message, tag: item.id, icon: "/favicon.ico" });
      } catch {
        /* notification refusée par la plateforme */
      }
    }
  }, [data]);

  return { permission, requestPermission };
}

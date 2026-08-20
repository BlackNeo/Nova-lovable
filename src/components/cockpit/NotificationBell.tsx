import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Bell } from "lucide-react";
import { useState } from "react";

import { Pill } from "./primitives";
import { PRIORITY_LABELS, PRIORITY_TONES } from "@/lib/domain/notifications";
import { relative } from "@/lib/format";
import { getNotifications, markNotifications } from "@/lib/notifications.functions";
import { cn } from "@/lib/utils";

/** Centre de notifications priorisées : critiques immédiates, rejets agrégés en résumé. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const fetchNotifications = useServerFn(getNotifications);
  const mark = useServerFn(markNotifications);

  const { data } = useQuery({
    queryKey: ["notifications"],
    queryFn: () => fetchNotifications({ data: {} }),
    refetchInterval: 20_000,
  });

  const markMutation = useMutation({
    mutationFn: mark,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  const items = data?.items ?? [];
  const unread = data?.unreadCount ?? 0;

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label="Notifications"
        className="relative inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-secondary"
      >
        <Bell className="size-3.5" />
        {unread > 0 ? (
          <span className="absolute -right-1 -top-1 grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="absolute right-0 z-50 mt-2 max-h-[70vh] w-[min(22rem,90vw)] overflow-y-auto rounded-xl border border-border bg-surface-1 p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium">Notifications</p>
            <button
              onClick={() => markMutation.mutate({ data: { action: "read_all" } })}
              className="text-[11px] text-muted-foreground underline-offset-2 hover:underline"
            >
              Tout marquer comme lu
            </button>
          </div>

          {items.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">Aucune notification.</p>
          ) : (
            <ul className="space-y-2">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={cn("rounded-lg border border-border/60 bg-surface-2/50 p-2.5", !item.readAt && "border-primary/40 bg-primary/5")}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium">{item.title}</p>
                    <Pill tone={PRIORITY_TONES[item.priority]}>{PRIORITY_LABELS[item.priority]}</Pill>
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">{item.message}</p>
                  <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>
                      {relative(item.lastOccurrenceAt)}
                      {item.occurrenceCount > 1 ? ` · ${item.occurrenceCount} occurrences` : ""}
                    </span>
                    <button
                      onClick={() => markMutation.mutate({ data: { action: "archive", ids: [item.id] } })}
                      className="underline-offset-2 hover:underline"
                    >
                      Archiver
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
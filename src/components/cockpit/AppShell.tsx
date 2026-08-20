import { Link, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  BarChart3,
  BellRing,
  Cog,
  CandlestickChart as CandlestickIcon,
  FlaskConical,
  Gauge as GaugeIcon,
  History,
  LayoutDashboard,
  ListOrdered,
  LogOut,
  Plug,
  RefreshCw,
  Save,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  Filter,
  Layers,
  Signal as SignalIcon,
  Users,
} from "lucide-react";
import { Menu } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { NotificationBell } from "./NotificationBell";
import { EngineStatusIndicator } from "./EngineStatusIndicator";
import { FreezeAlert } from "./FreezeAlert";
import { Pill } from "./primitives";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useBackgroundAlerts } from "@/hooks/use-background-alerts";
import { useBackgroundEngine } from "@/hooks/use-background-engine";
import { useSession, useSignOut } from "@/hooks/use-session";
import { policyOf } from "@/lib/domain/environments";
import { boot, forceResync, useAppState } from "@/lib/domain/store";
import { relative } from "@/lib/format";
import { initPwa } from "@/lib/pwa";
import { cn } from "@/lib/utils";

type NavPath =
  | "/dashboard"
  | "/chart"
  | "/ordres"
  | "/simulation"
  | "/signaux"
  | "/marches"
  | "/strategies"
  | "/reglages-strategies"
  | "/historique"
  | "/rejets"
  | "/sessions"
  | "/configuration"
  | "/moteur"
  | "/logs"
  | "/production"
  | "/monitoring"
  | "/environnements"
  | "/provider"
  | "/utilisateurs";

type NavItem = {
  to: NavPath;
  label: string;
  icon: typeof Cog;
  permissions: string[];
};

type NavGroup = { label: string; items: NavItem[] };

/** Menu latéral organisé par domaine fonctionnel. */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Pilotage",
    items: [
      { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, permissions: [] },
      { to: "/chart", label: "Charts", icon: CandlestickIcon, permissions: [] },
      { to: "/ordres", label: "Ordres en cours", icon: ListOrdered, permissions: [] },
      { to: "/simulation", label: "Ordres en simulation", icon: FlaskConical, permissions: [] },
      { to: "/signaux", label: "Signaux", icon: SignalIcon, permissions: [] },
    ],
  },
  {
    label: "Analyse",
    items: [
      { to: "/marches", label: "Courbes", icon: BarChart3, permissions: ["strategies.read", "config.read"] },
      { to: "/strategies", label: "Stratégies", icon: Layers, permissions: ["strategies.read", "config.read"] },
      { to: "/reglages-strategies", label: "Réglages stratégies", icon: SlidersHorizontal, permissions: ["strategies.read", "config.read"] },
      { to: "/historique", label: "Historique", icon: History, permissions: ["simulation.read", "audit.read"] },
      { to: "/rejets", label: "Rejets & filtrage", icon: Filter, permissions: ["logs.read", "logs.read_limited"] },
      { to: "/sessions", label: "Sessions de test", icon: Save, permissions: ["simulation.read", "config.read"] },
    ],
  },
  {
    label: "Exploitation",
    items: [
      { to: "/configuration", label: "Configuration", icon: Cog, permissions: ["config.read"] },
      { to: "/moteur", label: "Config moteur", icon: SlidersHorizontal, permissions: ["config.read", "strategies.read"] },
      { to: "/logs", label: "Logs", icon: ScrollText, permissions: ["logs.read", "logs.read_limited"] },
      { to: "/production", label: "Production", icon: GaugeIcon, permissions: ["production.read"] },
      { to: "/monitoring", label: "Monitoring", icon: Activity, permissions: ["monitoring.read"] },
    ],
  },
  {
    label: "Système",
    items: [
      { to: "/environnements", label: "Sécurité", icon: ShieldCheck, permissions: ["environment.read"] },
      { to: "/provider", label: "Bitpanda", icon: Plug, permissions: ["provider.metadata.read"] },
      { to: "/utilisateurs", label: "Utilisateurs", icon: Users, permissions: ["users.read"] },
    ],
  },
];

export const NAV = NAV_GROUPS.flatMap((group) => group.items);

/** 5 raccourcis mobiles : opérations simulées, ordres, dashboard, signaux, configuration. */
const MOBILE_SHORTCUTS = ["/simulation", "/ordres", "/dashboard", "/signaux", "/configuration"] as const;

const MOBILE_LABELS: Record<string, string> = {
  "/simulation": "Simulé",
  "/ordres": "Ordres",
  "/dashboard": "Cockpit",
  "/signaux": "Signaux",
  "/configuration": "Config",
};

const syncTone = {
  idle: "neutral",
  syncing: "info",
  synced: "success",
  error: "danger",
  mismatch: "danger",
} as const;

const syncLabel = {
  idle: "En attente",
  syncing: "Synchronisation…",
  synced: "Synchronisé",
  error: "Échec de synchro",
  mismatch: "Divergence détectée",
} as const;

export function AppShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const canonical = useAppState((s) => s.canonical);
  const environment = useAppState((s) => s.config.environment);
  const policy = policyOf(environment);
  const { session, canAny } = useSession();
  const signOut = useSignOut();
  const isVisible = (item: NavItem) => item.permissions.length === 0 || canAny([...item.permissions]);
  const visibleGroups = NAV_GROUPS.map((group) => ({
    label: group.label,
    items: group.items.filter(isVisible),
  })).filter((group) => group.items.length > 0);
  const visibleNav = NAV.filter(isVisible);
  const { permission, requestPermission } = useBackgroundAlerts();
  useBackgroundEngine();
  const mobileNav = MOBILE_SHORTCUTS.map((to) => visibleNav.find((item) => item.to === to)).filter(
    (item): item is NavItem => Boolean(item),
  );
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    void boot();
  }, []);

  // PWA : enregistrement gardé du service worker, invite d'installation,
  // notifications et réveil déclenché par la sync périodique d'arrière-plan.
  useEffect(() => initPwa(() => void forceResync()), []);

  const bannerTone =
    policy.bannerTone === "danger"
      ? "bg-destructive/15 text-destructive"
      : policy.bannerTone === "warning"
        ? "bg-warning/15 text-warning"
        : policy.bannerTone === "info"
          ? "bg-info/15 text-info"
          : "bg-secondary text-muted-foreground";

  return (
    <div className="min-h-screen lg:flex">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-sidebar px-3 py-5 lg:flex">
        <SidebarBody
          groups={visibleGroups}
          username={session?.username ?? "…"}
          roles={session?.roles ?? []}
          onSignOut={() => signOut.mutate()}
        />
      </aside>
      <div className="flex-1 pb-24 lg:pb-8">
        <div className={cn("px-4 py-2 text-center text-xs font-medium", bannerTone)}>
          Environnement : {policy.label} · {canonical.providerName} · {canonical.quoteCurrency}
        </div>

        <header className="space-y-3 px-4 pt-4 sm:px-6 sm:pt-5">
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
            <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
              <SheetTrigger asChild>
                <button
                  aria-label="Ouvrir le menu"
                  className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-surface-2 lg:hidden"
                >
                  <Menu className="size-4" />
                </button>
              </SheetTrigger>
              <SheetContent side="left" className="w-72 bg-sidebar p-0">
                <SheetTitle className="sr-only">Navigation</SheetTitle>
                <div className="flex h-full flex-col px-3 py-5" onClick={() => setDrawerOpen(false)}>
                  <SidebarBody
                    groups={visibleGroups}
                    username={session?.username ?? "…"}
                    roles={session?.roles ?? []}
                    onSignOut={() => signOut.mutate()}
                  />
                </div>
              </SheetContent>
            </Sheet>
            <div className="min-w-0">
              <h1 className="truncate font-display text-xl font-semibold sm:text-3xl">{title}</h1>
              <p className="mt-1 hidden max-w-2xl text-sm text-muted-foreground sm:block">{description}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <EngineStatusIndicator compact className="hidden sm:inline-flex" />
              <NotificationBell />
              <button
                onClick={() => void forceResync()}
                aria-label="Resynchroniser"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-2 px-2.5 py-2 text-xs font-medium transition-colors hover:bg-secondary sm:rounded-full sm:px-3 sm:py-1.5"
              >
                <RefreshCw className={cn("size-3.5", canonical.syncStatus === "syncing" && "animate-spin")} />
                <span className="hidden sm:inline">Resynchroniser</span>
              </button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground sm:hidden">{description}</p>
          <div className="flex flex-wrap items-center gap-2">
            <EngineStatusIndicator />
            <Pill tone={syncTone[canonical.syncStatus]} dot>
              {syncLabel[canonical.syncStatus]} · {relative(canonical.lastSyncAt)}
            </Pill>
            {permission === "default" ? (
              <button
                onClick={() => void requestPermission()}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-secondary"
              >
                <BellRing className="size-3.5" /> Alertes mobiles
              </button>
            ) : null}
          </div>
        </header>

        <main className="space-y-5 px-4 py-5 sm:px-6">
          <FreezeAlert />
          {children}
        </main>
      </div>
      <MobileNav items={mobileNav} />
    </div>
  );
}

function SidebarBody({
  groups,
  username,
  roles,
  onSignOut,
}: {
  groups: readonly NavGroup[];
  username: string;
  roles: string[];
  onSignOut: () => void;
}) {
  return (
    <>
      <Brand />
      <nav className="mt-5 flex-1 space-y-4 overflow-y-auto">
        {groups.map((group) => (
          <div key={group.label}>
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/70">
              {group.label}
            </p>
            <div className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[status=active]:bg-primary/15 data-[status=active]:font-medium data-[status=active]:text-primary"
                >
                  <item.icon className="size-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </Link>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="mt-4 space-y-2 px-3">
        <div className="rounded-lg bg-sidebar-accent/40 px-3 py-2">
          <p className="text-xs font-medium">{username}</p>
          <p className="text-[11px] text-muted-foreground">{roles.join(", ") || "sans rôle"}</p>
        </div>
        <button
          onClick={onSignOut}
          className="inline-flex w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-secondary"
        >
          <LogOut className="size-3.5" /> Se déconnecter
        </button>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Provider unique Bitpanda Fusion · devise USD · aucun calcul avant synchronisation confirmée.
        </p>
      </div>
    </>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-2 px-3">
      <span className="grid size-8 place-items-center rounded-lg bg-primary/15 text-primary">
        <BarChart3 className="size-4" />
      </span>
      <div className="leading-tight">
        <p className="font-display text-sm font-semibold">Nova Cockpit</p>
        <p className="text-[11px] text-muted-foreground">Signaux & supervision</p>
      </div>
    </div>
  );
}

function MobileNav({ items }: { items: readonly NavItem[] }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-sidebar/95 backdrop-blur lg:hidden">
      <div className="grid grid-cols-5 gap-1 px-1 py-1.5">
        {items.map((item) => {
          const active = pathname.startsWith(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              className={cn(
                "flex flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-[10px] font-medium",
                active ? "bg-primary/10 text-primary" : "text-muted-foreground",
              )}
            >
              <item.icon className="size-4" />
              <span className="truncate">{MOBILE_LABELS[item.to] ?? item.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
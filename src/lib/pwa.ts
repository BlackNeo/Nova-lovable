/**
 * Couche PWA : enregistrement gardé du service worker, état d'installation,
 * permission de notification et sync périodique d'arrière-plan (Chromium),
 * avec repli propre quand la capacité n'est pas supportée.
 */

const SW_URL = "/sw.js";
const PERIODIC_TAG = "nova-engine-cycle";

export type PwaInstallState = "installed" | "installable" | "unsupported" | "browser";
export type PushPermission = "unsupported" | "default" | "granted" | "denied";

export interface PwaSnapshot {
  install: PwaInstallState;
  permission: PushPermission;
  serviceWorker: "unsupported" | "blocked" | "registered" | "pending";
  periodicSync: "unsupported" | "granted" | "denied";
}

let snapshot: PwaSnapshot = {
  install: "unsupported",
  permission: "unsupported",
  serviceWorker: "pending",
  periodicSync: "unsupported",
};

const listeners = new Set<() => void>();
let deferredPrompt: (Event & { prompt: () => Promise<void> }) | null = null;

function publish(patch: Partial<PwaSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((listener) => listener());
}

export function subscribePwa(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPwaSnapshot(): PwaSnapshot {
  return snapshot;
}

/** Contextes où l'enregistrement d'un service worker est interdit (dev / preview Lovable). */
function registrationBlocked(): boolean {
  if (typeof window === "undefined") return true;
  if (!import.meta.env.PROD) return true;
  if (window.top !== window.self) return true;
  const host = window.location.hostname;
  if (host.startsWith("id-preview--") || host.startsWith("preview--")) return true;
  if (host === "lovableproject.com" || host.endsWith(".lovableproject.com")) return true;
  if (host === "lovableproject-dev.com" || host.endsWith(".lovableproject-dev.com")) return true;
  if (host === "beta.lovable.dev" || host.endsWith(".beta.lovable.dev")) return true;
  if (new URLSearchParams(window.location.search).get("sw") === "off") return true;
  return false;
}

function detectInstall(): PwaInstallState {
  if (typeof window === "undefined") return "unsupported";
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  if (standalone) return "installed";
  return deferredPrompt ? "installable" : "browser";
}

/** Déclenche l'invite d'installation native quand le navigateur l'a proposée. */
export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false;
  await deferredPrompt.prompt();
  deferredPrompt = null;
  publish({ install: detectInstall() });
  return true;
}

export async function requestPushPermission(): Promise<PushPermission> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  const result = (await Notification.requestPermission()) as PushPermission;
  publish({ permission: result });
  void enablePeriodicSync();
  return result;
}

/** Sync périodique d'arrière-plan : disponible surtout sur Chromium, sinon fallback. */
async function enablePeriodicSync() {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const registration = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      periodicSync?: { register: (tag: string, opts: { minInterval: number }) => Promise<void> };
    };
    if (!registration.periodicSync) {
      publish({ periodicSync: "unsupported" });
      return;
    }
    const status = await navigator.permissions?.query({
      name: "periodic-background-sync" as PermissionName,
    });
    if (status && status.state !== "granted") {
      publish({ periodicSync: "denied" });
      return;
    }
    await registration.periodicSync.register(PERIODIC_TAG, { minInterval: 15 * 60 * 1000 });
    publish({ periodicSync: "granted" });
  } catch {
    publish({ periodicSync: "unsupported" });
  }
}

/** À appeler une seule fois au montage de l'application. */
export function initPwa(onCycleMessage?: () => void) {
  if (typeof window === "undefined") return () => {};

  publish({
    install: detectInstall(),
    permission: "Notification" in window ? (Notification.permission as PushPermission) : "unsupported",
  });

  const onBeforeInstall = (event: Event) => {
    event.preventDefault();
    deferredPrompt = event as Event & { prompt: () => Promise<void> };
    publish({ install: detectInstall() });
  };
  const onInstalled = () => {
    deferredPrompt = null;
    publish({ install: "installed" });
  };
  window.addEventListener("beforeinstallprompt", onBeforeInstall);
  window.addEventListener("appinstalled", onInstalled);

  const onMessage = (event: MessageEvent) => {
    if (event.data?.type === "nova:cycle") onCycleMessage?.();
  };

  if (!("serviceWorker" in navigator)) {
    publish({ serviceWorker: "unsupported" });
  } else if (registrationBlocked()) {
    publish({ serviceWorker: "blocked" });
    void navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        if (registration.active?.scriptURL.endsWith(SW_URL)) void registration.unregister();
      }
    });
  } else {
    navigator.serviceWorker.addEventListener("message", onMessage);
    void navigator.serviceWorker
      .register(SW_URL, { scope: "/" })
      .then(() => {
        publish({ serviceWorker: "registered" });
        if (Notification.permission === "granted") void enablePeriodicSync();
      })
      .catch(() => publish({ serviceWorker: "unsupported" }));
  }

  return () => {
    window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    window.removeEventListener("appinstalled", onInstalled);
    if ("serviceWorker" in navigator) navigator.serviceWorker.removeEventListener("message", onMessage);
  };
}

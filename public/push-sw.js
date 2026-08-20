/* Handlers de notifications push et de synchronisation d'arrière-plan.
   Importé par le service worker généré (Workbox). Ce fichier ne gère pas de
   cache applicatif : uniquement push, periodicsync et clics de notification. */

self.addEventListener("push", (event) => {
  let payload = { title: "Nova Cockpit", body: "Nouvel évènement moteur." };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: payload.tag || "nova-cockpit",
      data: { url: payload.url || "/dashboard" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/dashboard";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => "focus" in client);
      if (existing) return existing.focus();
      return self.clients.openWindow(target);
    }),
  );
});

/* Sync périodique (Chromium uniquement) : réveille les onglets ouverts pour
   qu'ils relancent un cycle. Fallback géré côté application si non supporté. */
self.addEventListener("periodicsync", (event) => {
  if (event.tag !== "nova-engine-cycle") return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) client.postMessage({ type: "nova:cycle" });
    }),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

/*
 * Thanjozmart web app service worker: shows order notifications and opens the
 * app when one is tapped. It deliberately caches nothing, so a new version of
 * the app is never hidden behind an old copy; the app has its own offline screen.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// The API sends { title, body, data, tag }.
self.addEventListener("push", (event) => {
  let msg = {};
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = { body: event.data ? event.data.text() : "" };
  }
  const data = msg.data || {};
  event.waitUntil(
    self.registration.showNotification(msg.title || "Thanjozmart", {
      body: msg.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      data,
      // One notification per order: a newer update replaces the older one.
      tag: msg.tag || (data.orderId ? "order-" + data.orderId : undefined),
      renotify: !!(msg.tag || data.orderId),
    }),
  );
});

// Tapped: bring the open app forward and let it go to the right screen, or open it there.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (win) {
        win.postMessage({ type: "thanjozmart-push-open", data });
        return win.focus();
      }
      return self.clients.openWindow("/?push=" + encodeURIComponent(JSON.stringify(data)));
    }),
  );
});

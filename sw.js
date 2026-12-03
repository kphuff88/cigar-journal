// ============================================================
// Huffman's Cigar Log — service worker (Web Push only).
//
// It deliberately does NOT cache the app: every request goes to the
// network, so there's never a stale or blank load. Its only job is to
// receive a Web Push and show a notification (with sound) + badge the icon.
// ============================================================

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Clear any caches left by the old caching service worker.
    try { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); } catch (e) { /* ignore */ }
    try { await self.clients.claim(); } catch (e) { /* ignore */ }
  })());
});

// Never intercept fetch — the app always loads fresh from the network.
self.addEventListener("fetch", () => {});

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; }
  catch (e) { try { d = { body: (event.data && event.data.text()) || "" }; } catch (_) { /* ignore */ } }

  const title = d.title || "Huffman's Cigar Log";
  const options = {
    body: d.body || "",
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: d.tag || "cigarlog",
    renotify: true,
    data: { url: d.url || "./" },
  };

  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    try {
      if (typeof d.count === "number" && self.navigator && "setAppBadge" in self.navigator) {
        if (d.count > 0) await self.navigator.setAppBadge(d.count);
        else await self.navigator.clearAppBadge();
      }
    } catch (e) { /* ignore */ }
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) { if (c.url.startsWith(self.location.origin)) { try { return c.focus(); } catch (e) { /* ignore */ } } }
    if (self.clients.openWindow) return self.clients.openWindow(url);
  })());
});

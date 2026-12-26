// sw.js — the service worker that shows browser notifications (push). It does nothing else: no caching, no offline mode.
self.addEventListener("push", e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (err) { d = {}; }
  e.waitUntil(self.registration.showNotification(d.title || "Meher Textile Traders", { body: d.body || "", icon: "/assets/logo.svg", data: { url: d.url || "/me.html#notifications" } }));
});
self.addEventListener("notificationclick", e => { e.notification.close(); e.waitUntil(clients.openWindow(e.notification.data.url)); });   // open the account page

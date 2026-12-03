// Row 15b: push-only service worker. It does ONE job: show a notification when the sender pushes one, and open the right screen when it is tapped.
// No fetch handler and no cache on purpose: the site keeps loading exactly as before, and a release/rollback is never held back by a stale cached file.
// Scope and URLs are relative, so the stable and beta Home-Screen apps stay separate (own scope, own subscription).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Lab Portal' }; }
  // iOS requires every push to show something; no `tag`, so two pushes are two notifications and never silently replace each other
  e.waitUntil(self.registration.showNotification(String(d.title || 'Lab Portal').slice(0, 80), {
    body: String(d.body || '').slice(0, 200), icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { url: typeof d.url === 'string' ? d.url : './' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const scope = self.registration.scope;
  let url = scope;
  try { const u = new URL((e.notification.data && e.notification.data.url) || './', scope); if (u.href.startsWith(scope)) url = u.href; } catch { /* keep scope */ }
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) if (c.url.startsWith(scope)) { await c.focus(); c.postMessage({ open: url }); return; }
    await self.clients.openWindow(url);
  })());
});

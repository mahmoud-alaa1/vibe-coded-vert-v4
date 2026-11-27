// Service worker: only shows push notifications and opens the right page when one is tapped. No caching, so app updates are never stale.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('push', e => {
  let d = {}
  try { d = e.data ? e.data.json() : {} } catch { d = { body: e.data ? e.data.text() : '' } }
  e.waitUntil(self.registration.showNotification(d.title || 'VERT', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', dir: 'rtl', lang: 'ar', tag: d.tag || undefined, data: { url: d.url || '' },
  }))
})
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const target = new URL(e.notification.data && e.notification.data.url ? e.notification.data.url : '', self.registration.scope).href
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) { c.navigate(target).catch(() => {}); return c.focus() } }
    return self.clients.openWindow(target)
  }))
})

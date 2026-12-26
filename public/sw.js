/* RKS ERP service worker. It does two things only: show a push notification, and open the right page when it is tapped.
   It has NO fetch handler and NO cache: bookings and money are never stored or served from here, and an old app version can never be kept by it.
   The text arrives already short and plain (no amounts or customer names); the details open inside the app. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let d = {}
  try { d = event.data ? event.data.json() : {} } catch (e) { d = { title: 'RKS ERP', body: event.data ? event.data.text() : '' } }
  const title = d.title || 'RKS ERP'
  event.waitUntil(self.registration.showNotification(title, {
    body: d.body || 'Open the app for the details',
    tag: d.tag || undefined,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: d.url || '/' },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const asked = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin)
  // a notification only ever opens a page of this app
  const target = asked.origin === self.location.origin ? asked.href : self.location.origin + '/'
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const c of all) {
      if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
        await c.focus()
        if ('navigate' in c) { try { await c.navigate(target) } catch (e) { c.postMessage({ type: 'open', url: target }) } } else c.postMessage({ type: 'open', url: target })
        return
      }
    }
    await self.clients.openWindow(target)
  })())
})

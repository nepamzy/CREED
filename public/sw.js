// Minimal offline fallback. Caches only /offline; all other requests go to the network.
// Account, order and admin pages are never cached by this worker.
const CACHE = 'creed-offline-v1'
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.add('/offline'))
      .then(() => self.skipWaiting()),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(fetch(event.request).catch(() => caches.match('/offline')))
})

// Pop-up notifications (Web Push). The payload is {title, body, url}; the url is always an in-app path.
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  const title = String(data.title || 'Creed').slice(0, 100)
  const url =
    typeof data.url === 'string' && /^\/[A-Za-z0-9_/-]{0,120}$/.test(data.url)
      ? data.url
      : '/notifications'
  // the colour of the tag, only from this list
  const colour = ['order', 'money', 'problem', 'offer', 'other'].includes(data.tag)
    ? data.tag
    : null
  // Tell any open Creed window, so it can play the app sound (the page de-duplicates by id).
  const id = typeof data.id === 'string' && /^[0-9a-f-]{36}$/.test(data.id) ? data.id : null
  event.waitUntil(
    Promise.all([
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((list) => list.forEach((c) => c.postMessage({ type: 'creed-notification', id }))),
      self.registration.showNotification(title, {
        body: String(data.body || '').slice(0, 200),
        icon: colour ? `/icons/tag-${colour}.png` : '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        // one pop-up per notification: a shared tag would swap the old pop-up for the new one without alerting
        tag: id ? 'n-' + id : url,
        renotify: true,
        vibrate: [200, 100, 200],
        timestamp: Date.now(),
        data: { url },
      }),
    ]),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/notifications'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.navigate(url).catch(() => undefined)
          return c.focus()
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})

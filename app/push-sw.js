/* Dedicated Web Push Service Worker for Sa Likod na Tuwid */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Posture Check',
    body: 'Gentle reminder: sit tall, relax your shoulders, and tuck your chin.',
    url: './?checkin=1',
    badgeCount: 1,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    } catch (_) {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  const title = payload.title || 'Posture Check';
  const badgeCount =
    typeof payload.badgeCount === 'number' && payload.badgeCount > 0
      ? payload.badgeCount
      : 1;

  const notifyPromise = self.registration.showNotification(title, {
    body: payload.body,
    icon: './icons/Icon-192.png',
    badge: './icons/Icon-192.png',
    data: { url: payload.url || './?checkin=1' },
    tag: 'posture-check',
    renotify: true,
  });

  const badgePromise =
    self.navigator && typeof self.navigator.setAppBadge === 'function'
      ? self.navigator.setAppBadge(badgeCount).catch(() => {})
      : Promise.resolve();

  event.waitUntil(Promise.all([notifyPromise, badgePromise]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || './?checkin=1';

  const clearBadgePromise =
    self.navigator && typeof self.navigator.clearAppBadge === 'function'
      ? self.navigator.clearAppBadge().catch(() => {})
      : Promise.resolve();

  const focusOrOpen = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(async (windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          await client.focus();
          client.postMessage({ type: 'OPEN_CHECKIN', url: targetUrl });
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return null;
    });

  event.waitUntil(Promise.all([clearBadgePromise, focusOrOpen]));
});

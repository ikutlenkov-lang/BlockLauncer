self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data?.text() || 'У тебя новое сообщение' }; }
  const title = data.title || 'BLOCK';
  const options = {
    body: data.body || 'У тебя новое сообщение',
    // Give each message its own stable notification identity when the sender supplies one.
    // Without an identity, omit tag so unrelated messages cannot replace each other.
    ...(data.tag ? { tag: String(data.tag) } : data.messageId ? { tag: 'block-message-' + String(data.messageId) } : {}),
    // Re-alert only when the server explicitly requests it for an intentional update.
    renotify: data.renotify === true,
    requireInteraction: data.requireInteraction === true,
    vibrate: [180, 80, 180],
    actions: data.requireInteraction ? [{ action: 'open', title: 'Открыть BLOCK' }] : [],
    data: { url: data.url || self.registration.scope }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '.', self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(target);
        return;
      }
    }
    if (clients.openWindow) await clients.openWindow(target);
  })());
});

/* NextWave service worker: shows Web Push notifications and opens the deep link on click. */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'NextWave', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'NextWave', {
      body: data.body || '',
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      tag: data.tag || undefined,
      data: { link: data.link || '/' },
    }),
  );
});

/* A tab in a live class (/meetings/<id>, /room, /canvas …; the recap page is not live) must never be navigated away. */
const IN_MEETING = /^\/meetings\/[^/]+(?!\/recap(?:\/|$))(?:\/|$)/;
const inMeeting = (client) => {
  try {
    return IN_MEETING.test(new URL(client.url).pathname);
  } catch {
    return false;
  }
};

/*
 * Ask a tab to open the link with its own router (lib/push.ts onNotificationNavigate).
 * Resolves 'ok' (it navigated), 'busy' (it is in a meeting: leave it alone) or 'silent' (no
 * answer: a page without the listener, e.g. one loaded before this version).
 */
const ask = (client, link) =>
  new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve('silent'), 400);
    channel.port1.onmessage = (e) => {
      clearTimeout(timer);
      resolve(e.data && e.data.ok ? 'ok' : e.data && e.data.busy ? 'busy' : 'silent');
    };
    try {
      client.postMessage({ type: 'navigate', link }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve('silent');
    }
  });

const focus = (client) => ('focus' in client ? client.focus().catch(() => undefined) : undefined);

async function openLink(link) {
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // The URL the worker sees can be stale after in-app navigation, so the tab's own answer
  // ('busy') is what counts; the URL test only protects tabs that cannot answer.
  const free = wins.filter((w) => !inMeeting(w));
  free.sort((a, b) => Number(b.focused) - Number(a.focused) || Number(b.visibilityState === 'visible') - Number(a.visibilityState === 'visible'));
  // One tab at a time: a tab that answers 'ok' has already navigated, so never ask two at once.
  const silent = [];
  for (const w of free) {
    const answer = await ask(w, link);
    if (answer === 'ok') return focus(w);
    if (answer === 'silent') silent.push(w);
  }
  for (const w of silent) {
    if (!('navigate' in w)) continue;
    // navigate() rejects for a tab this worker does not control, or one that is closing.
    const moved = await w.navigate(link).catch(() => null);
    if (moved) return focus(moved);
  }
  return self.clients.openWindow(link).catch(() => undefined);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/';
  event.waitUntil(openLink(link));
});

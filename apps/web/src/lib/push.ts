import { api } from './api';

/**
 * Web Push: register the service worker and send the subscription to the API.
 * Silently does nothing when the browser lacks support, the user says no, or the server has
 * no VAPID key configured (push is optional; the in-app inbox always works).
 */
function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function enablePush(): Promise<'enabled' | 'denied' | 'unsupported' | 'unavailable'> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  const { vapidPublicKey } = await api<{ vapidPublicKey: string | null }>('/public/config');
  if (!vapidPublicKey) return 'unavailable';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';
  const reg = await navigator.serviceWorker.register('/sw.js');
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) }));
  const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await api('/me/push-subscriptions', { body: { endpoint: json.endpoint, keys: json.keys } });
  return 'enabled';
}

/**
 * Sign-out: stop this browser from showing the user's notifications (shared computers). Call it
 * while the access token is still valid. Returns true when a subscription was removed.
 * The local unsubscribe() runs even if the server call fails: it is what actually silences this
 * browser, and the server drops an endpoint the push service reports as gone.
 */
export async function disablePush(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager?.getSubscription();
  if (!sub) return false;
  // noRefresh: a 401 here must not start the "session expired" flow in the middle of a sign-out.
  await api('/me/push-subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint }, noRefresh: true }).catch(() => undefined);
  return sub.unsubscribe();
}

/** Pages where a click on a notification must not pull the user away (a live class). */
const IN_MEETING = /^\/meetings\/[^/]+(?!\/recap(?:\/|$))(?:\/|$)/;

/**
 * Lets the service worker open a notification's link through the app router instead of
 * reloading the tab (public/sw.js posts `{ type: 'navigate', link }` with a reply port).
 * The tab answers `busy` while it is in a meeting, so the worker picks another tab or opens a
 * new one. Returns the function that removes the listener.
 */
export function onNotificationNavigate(navigate: (link: string) => void): () => void {
  if (!('serviceWorker' in navigator)) return () => undefined;
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; link?: unknown } | null;
    if (!data || data.type !== 'navigate' || typeof data.link !== 'string') return;
    let url: URL;
    try {
      url = new URL(data.link, window.location.origin);
    } catch {
      return;
    }
    // Only in-app paths go through the router; anything else gets no reply and the worker falls back.
    if (url.origin !== window.location.origin) return;
    const reply = event.ports[0];
    if (IN_MEETING.test(window.location.pathname)) return reply?.postMessage({ ok: false, busy: true });
    reply?.postMessage({ ok: true });
    navigate(url.pathname + url.search + url.hash);
  };
  navigator.serviceWorker.addEventListener('message', onMessage);
  return () => navigator.serviceWorker.removeEventListener('message', onMessage);
}

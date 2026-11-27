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

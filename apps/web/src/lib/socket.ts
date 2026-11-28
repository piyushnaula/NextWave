import type { SocketAck } from '@nextwave/shared';
import { io, Socket } from 'socket.io-client';
import { refreshSession, tokenStore } from './api';

/**
 * One Socket.IO connection per tab. Auth uses the in-memory access token; when the server
 * rejects the handshake (expired token) we refresh once and reconnect.
 */
let socket: Socket | null = null;
const AUTH_RETRY_MS = 5000;

export function getSocket(): Socket {
  if (socket) return socket;
  socket = io({
    path: '/socket.io',
    autoConnect: false,
    transports: ['websocket', 'polling'],
    auth: (cb) => cb({ token: tokenStore.get() }),
    reconnectionDelay: 500,
    reconnectionDelayMax: 5000,
  });
  const s = socket;
  s.on('connect_error', async (err) => {
    // Socket.IO does not retry by itself after the server refuses the handshake.
    if (err.message !== 'UNAUTHENTICATED') return;
    const refreshed = await refreshSession();
    if (socket !== s) return; // signed out meanwhile
    if (refreshed.ok) s.connect();
    // The refresh could not be made (offline, server restarting): the session is still valid, so
    // try again shortly instead of staying disconnected until a reload.
    else if (!refreshed.expired) setTimeout(() => socket === s && !s.connected && s.connect(), AUTH_RETRY_MS);
  });
  return socket;
}

export function connectSocket() {
  const s = getSocket();
  if (!s.connected) s.connect();
  return s;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}

/** Emit with an acknowledgement; rejects with the server's error code/message. */
export function emitAck<T>(event: string, payload: unknown, timeoutMs = 8000): Promise<T> {
  const s = getSocket();
  return new Promise((resolve, reject) => {
    s.timeout(timeoutMs).emit(event, payload, (err: Error | null, ack: SocketAck<T>) => {
      if (err) return reject(Object.assign(new Error('The server did not answer in time.'), { code: 'TIMEOUT' }));
      if (ack.ok) resolve(ack.data);
      else reject(Object.assign(new Error(ack.error.message), { code: ack.error.code }));
    });
  });
}

/**
 * Chat outbox: messages are written here before they are sent and removed only when the server
 * acknowledges them, so a dropped network, a closed tab or a crash never loses a message. The
 * server deduplicates by `clientMsgId`, which makes resending after a reconnect safe.
 *
 * Small IndexedDB wrapper (no dependency); falls back to memory when IndexedDB is unavailable
 * (private mode in some browsers).
 */
export interface OutboxItem {
  clientMsgId: string;
  /** Owner: only this user's session may send it (another person may sign in on the same browser). */
  userId: string;
  conversationId: string;
  body?: string;
  mediaId?: string;
  replyToId?: string;
  createdAt: string;
  /** Set when the server refused it for good (muted, read-only…): shown as failed, not retried. */
  error?: string;
}

const DB = 'nextwave';
const STORE = 'outbox';
let dbPromise: Promise<IDBDatabase | null> | null = null;
const memory = new Map<string, OutboxItem>();

function open(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'clientMsgId' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) return resolve(undefined);
        const req = fn(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(undefined);
      }),
  );
}

export const outbox = {
  async all(userId: string): Promise<OutboxItem[]> {
    const rows = (await tx<OutboxItem[]>('readonly', (s) => s.getAll() as IDBRequest<OutboxItem[]>)) ?? [...memory.values()];
    return rows.filter((r) => r.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },
  async put(item: OutboxItem) {
    memory.set(item.clientMsgId, item);
    await tx('readwrite', (s) => s.put(item));
  },
  async remove(clientMsgId: string) {
    memory.delete(clientMsgId);
    await tx('readwrite', (s) => s.delete(clientMsgId));
  },
  /** Sign-out: never leave someone's unsent messages on a shared computer. */
  async clear() {
    memory.clear();
    await tx('readwrite', (s) => s.clear());
  },
};

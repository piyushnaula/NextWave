import type { ChatMessage } from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { outbox } from '../../../lib/outbox';
import { chatEngine } from '../chatEngine';

type Handler = (...args: unknown[]) => void;

// The engine talks to the server only through these two modules: a fake socket that records its
// listeners, and scripted answers for socket acks and HTTP calls.
const h = vi.hoisted(() => {
  const makeSocket = () => {
    const handlers = new Map<string, Set<Handler>>();
    return {
      connected: true,
      on(ev: string, fn: Handler) {
        if (!handlers.has(ev)) handlers.set(ev, new Set());
        handlers.get(ev)!.add(fn);
      },
      off(ev: string, fn: Handler) {
        handlers.get(ev)?.delete(fn);
      },
      fire(ev: string, ...args: unknown[]) {
        for (const fn of [...(handlers.get(ev) ?? [])]) fn(...args);
      },
      count: (ev: string) => handlers.get(ev)?.size ?? 0,
    };
  };
  return { makeSocket, socket: makeSocket(), emitAck: vi.fn(), api: vi.fn() };
});
vi.mock('../../../lib/socket', () => ({ getSocket: () => h.socket, emitAck: h.emitAck }));
vi.mock('../../../lib/api', () => ({ api: h.api }));

const msg = (seq: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${seq}`,
  conversationId: 'c1',
  seq,
  clientMsgId: null,
  type: 'TEXT',
  sender: { id: 'u2', name: 'Other' },
  body: `message ${seq}`,
  media: null,
  replyTo: null,
  createdAt: new Date(2026, 0, 1, 0, 0, seq).toISOString(),
  removed: false,
  ...over,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** HTTP: the first page of c1 is `page`; nobody is blocked. */
function serveHistory(page: ChatMessage[], hasMore = false) {
  h.api.mockImplementation(async (path: string) => (path === '/users/blocked' ? [] : { items: page, hasMore }));
}
const sends = () => h.emitAck.mock.calls.filter(([ev]) => ev === Ev.chatSend).map(([, p]) => (p as { clientMsgId: string }).clientMsgId);
const syncs = () => h.emitAck.mock.calls.filter(([ev]) => ev === Ev.chatSync).map(([, p]) => (p as { cursors: { conversationId: string; lastSeq: number }[] }).cursors);
const seqs = () => chatEngine.getState().threads.c1?.messages.map((m) => m.seq);

beforeEach(async () => {
  chatEngine.stop();
  await outbox.clear();
  h.socket = h.makeSocket();
  h.emitAck.mockReset().mockResolvedValue({});
  h.api.mockReset();
  serveHistory([]);
});
afterEach(() => {
  chatEngine.stop();
  vi.useRealTimers();
});

describe('chat engine', () => {
  // Regression: the meeting room is outside AppShell, where the engine used to be started only.
  // send() returned without queuing and the room cleared the box, so the message vanished.
  it('reports that nothing was queued when it has not been started for a user', async () => {
    expect(await chatEngine.send({ conversationId: 'c1', body: 'hello' })).toBe(false);
    expect(chatEngine.getState().pending).toEqual([]);
  });
});

// H8: sign-out discards the socket; the engine used to stay "started" on the dead one.
describe('chat engine: stop and start', () => {
  it('stop() removes the socket listeners, clears the user state and tells subscribers', async () => {
    serveHistory([msg(1), msg(2)]);
    await chatEngine.start('u1');
    await chatEngine.load('c1');
    await chatEngine.send({ conversationId: 'c1', body: 'queued' });
    expect(h.socket.count(Ev.chatNew)).toBe(1);

    const seen = vi.fn();
    const unsubscribe = chatEngine.subscribe(seen);
    chatEngine.stop();
    unsubscribe();

    expect(seen).toHaveBeenCalled();
    expect(h.socket.count(Ev.chatNew)).toBe(0);
    expect(h.socket.count('connect')).toBe(0);
    expect(chatEngine.getState()).toEqual({ threads: {}, pending: [], typing: {}, synced: null, online: false });
  });

  it('wires the new socket when the same user signs in again in the same tab', async () => {
    serveHistory([msg(1)]);
    const first = h.socket;
    await chatEngine.start('u1');
    await chatEngine.load('c1');
    chatEngine.markRead('c1');
    expect(h.emitAck.mock.calls.filter(([ev]) => ev === Ev.chatRead)).toHaveLength(1);

    chatEngine.stop(); // AuthProvider.reset()
    h.socket = h.makeSocket(); // disconnectSocket() + the next getSocket()
    await chatEngine.start('u1');
    await chatEngine.load('c1');

    expect(first.count(Ev.chatNew)).toBe(0);
    expect(h.socket.count(Ev.chatNew)).toBe(1);
    h.socket.fire(Ev.chatNew, msg(2));
    expect(seqs()).toEqual([1, 2]);
    // The read marker of the previous session is gone, so the receipt is sent again.
    chatEngine.markRead('c1');
    expect(h.emitAck.mock.calls.filter(([ev]) => ev === Ev.chatRead)).toHaveLength(2);
  });

  it('re-wires when only the socket instance changed', async () => {
    const first = h.socket;
    await chatEngine.start('u1');
    h.socket = h.makeSocket();
    await chatEngine.start('u1');
    expect(first.count(Ev.chatNew)).toBe(0);
    expect(h.socket.count(Ev.chatNew)).toBe(1);
  });

  it('ignores a history page that answers after sign-out', async () => {
    const page = deferred<{ items: ChatMessage[]; hasMore: boolean }>();
    h.api.mockImplementation((path: string) => (path === '/users/blocked' ? Promise.resolve([]) : page.promise));
    await chatEngine.start('u1');
    const loading = chatEngine.load('c1');
    chatEngine.stop();
    page.resolve({ items: [msg(1)], hasMore: false });
    await loading;
    expect(chatEngine.getState().threads).toEqual({});
  });
});

// M26
describe('chat engine: flush', () => {
  it('sends a message queued while another awaits its ack, in order and once each', async () => {
    const acks = [deferred<object>(), deferred<object>()];
    let n = 0;
    h.emitAck.mockImplementation((ev: string) => (ev === Ev.chatSend ? acks[n++]!.promise : Promise.resolve({})));
    await chatEngine.start('u1');

    await chatEngine.send({ conversationId: 'c1', body: 'first' });
    await chatEngine.send({ conversationId: 'c1', body: 'second' }); // queued while "first" is in flight
    const [a, b] = chatEngine.getState().pending.map((p) => p.clientMsgId);
    expect(sends()).toEqual([a]);

    acks[0]!.resolve({});
    await vi.waitFor(() => expect(sends()).toEqual([a, b]));
    acks[1]!.resolve({});
    await vi.waitFor(() => expect(chatEngine.getState().pending.map((p) => p.status)).toEqual(['sent', 'sent']));
    expect(sends()).toEqual([a, b]);
    expect(await outbox.all('u1')).toEqual([]);
  });

  it('retries a transient failure on a timer and keeps the order', async () => {
    vi.useFakeTimers();
    const slow = deferred<object>();
    let first = true;
    h.emitAck.mockImplementation((ev: string) => {
      if (ev !== Ev.chatSend || !first) return Promise.resolve({});
      first = false;
      return slow.promise;
    });
    await chatEngine.start('u1');
    await chatEngine.send({ conversationId: 'c1', body: 'first' });
    await chatEngine.send({ conversationId: 'c1', body: 'second' });
    const [a, b] = chatEngine.getState().pending.map((p) => p.clientMsgId);
    slow.reject(Object.assign(new Error('The server did not answer in time.'), { code: 'TIMEOUT' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(sends()).toEqual([a]); // stopped at the failed one: "second" must not overtake it
    expect(chatEngine.getState().pending.map((p) => p.status)).toEqual(['sending', 'sending']);

    await vi.advanceTimersByTimeAsync(1000);
    expect(sends()).toEqual([a, a, b]);
    expect(chatEngine.getState().pending.map((p) => p.status)).toEqual(['sent', 'sent']);
  });

  it('marks a refused message as failed and goes on with the next', async () => {
    let first = true;
    h.emitAck.mockImplementation((ev: string) => {
      if (ev !== Ev.chatSend || !first) return Promise.resolve({});
      first = false;
      return Promise.reject(Object.assign(new Error('You are muted.'), { code: 'MUTED' }));
    });
    await chatEngine.start('u1');
    await chatEngine.send({ conversationId: 'c1', body: 'first' });
    await chatEngine.send({ conversationId: 'c1', body: 'second' });
    await vi.waitFor(() => expect(chatEngine.getState().pending.map((p) => p.status)).toEqual(['failed', 'sent']));
    expect(sends()).toHaveLength(2);
  });
});

// M27
describe('chat engine: resync after a reconnect', () => {
  const reconnect = () => {
    h.socket.fire('disconnect');
    h.socket.fire('connect');
  };

  it('keeps paging while the server says the answer was truncated', async () => {
    serveHistory([msg(1), msg(2)]);
    await chatEngine.start('u1');
    await chatEngine.load('c1');
    const pages = [
      { conversations: [{ conversationId: 'c1', messages: [msg(3), msg(4)], truncated: true }] },
      { conversations: [{ conversationId: 'c1', messages: [msg(5)], truncated: false }] },
    ];
    let n = 0;
    h.emitAck.mockImplementation(async (ev: string) => {
      if (ev !== Ev.chatSync) return {};
      // A live message lands past the hole between the two pages: the next cursor must still be 4.
      if (n === 1) h.socket.fire(Ev.chatNew, msg(9));
      return pages[n++];
    });

    reconnect();
    await vi.waitFor(() => expect(seqs()).toEqual([1, 2, 3, 4, 5, 9]));
    expect(syncs()).toEqual([[{ conversationId: 'c1', lastSeq: 2 }], [{ conversationId: 'c1', lastSeq: 4 }]]);
    expect(chatEngine.getState().synced?.count).toBe(3);
  });

  it('resets the thread to its newest page when it is still truncated after the page budget', async () => {
    serveHistory([msg(1), msg(2)]);
    await chatEngine.start('u1');
    await chatEngine.load('c1');
    let next = 3;
    h.emitAck.mockImplementation(async (ev: string) =>
      ev === Ev.chatSync ? { conversations: [{ conversationId: 'c1', messages: [msg(next++)], truncated: true }] } : {},
    );
    serveHistory([msg(900), msg(901)], true);

    reconnect();
    // Nothing older than the new page is kept: it would sit on the far side of a hole.
    await vi.waitFor(() => expect(seqs()).toEqual([900, 901]));
    expect(chatEngine.getState().threads.c1?.hasMore).toBe(true);
    expect(syncs()).toHaveLength(5);
  });

  it('tries again when the sync fails while still connected', async () => {
    vi.useFakeTimers();
    serveHistory([msg(1)]);
    await chatEngine.start('u1');
    await chatEngine.load('c1');
    let failures = 1;
    h.emitAck.mockImplementation((ev: string) => {
      if (ev !== Ev.chatSync) return Promise.resolve({});
      if (failures-- > 0) return Promise.reject(Object.assign(new Error('slow'), { code: 'TIMEOUT' }));
      return Promise.resolve({ conversations: [{ conversationId: 'c1', messages: [msg(2)], truncated: false }] });
    });

    reconnect();
    await vi.advanceTimersByTimeAsync(0);
    expect(seqs()).toEqual([1]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(seqs()).toEqual([1, 2]);
    expect(syncs()).toEqual([[{ conversationId: 'c1', lastSeq: 1 }], [{ conversationId: 'c1', lastSeq: 1 }]]);
  });

  it('keeps a live message that arrives while the first page is loading', async () => {
    const page = deferred<{ items: ChatMessage[]; hasMore: boolean }>();
    h.api.mockImplementation((path: string) => (path === '/users/blocked' ? Promise.resolve([]) : page.promise));
    await chatEngine.start('u1');
    const loading = chatEngine.load('c1');
    h.socket.fire(Ev.chatNew, msg(3)); // stored after the server read the page
    page.resolve({ items: [msg(1), msg(2)], hasMore: false });
    await loading;
    expect(seqs()).toEqual([1, 2, 3]);
  });
});

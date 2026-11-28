import type { ChatMessage, SendAck } from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { api } from '../../lib/api';
import { outbox, OutboxItem } from '../../lib/outbox';
import { emitAck, getSocket } from '../../lib/socket';

/** Errors the server will give again on retry: show the message as failed instead of resending. */
const PERMANENT = new Set(['VALIDATION', 'READ_ONLY', 'MUTED', 'NOT_FOUND', 'FORBIDDEN', 'MEDIA_NOT_READY', 'CONFLICT', 'FEATURE_DISABLED']);

export interface Pending extends OutboxItem {
  status: 'sending' | 'sent' | 'failed';
}

export interface Thread {
  messages: ChatMessage[];
  hasMore: boolean;
  loaded: boolean;
  /** Member cursors for receipts: userId → { read, delivered }. */
  cursors: Record<string, { read: number; delivered: number }>;
}

export interface EngineState {
  threads: Record<string, Thread>;
  pending: Pending[];
  /** conversationId → userId → { name, until } */
  typing: Record<string, Record<string, { name: string; until: number }>>;
  /** Set after a reconnect: how many messages arrived while offline (banner). */
  synced: { count: number; at: number } | null;
  online: boolean;
}

type Listener = () => void;
type EngineSocket = ReturnType<typeof getSocket>;
const TYPING_TTL_MS = 6000;
/** Backoff for transient failures (timeout, rate limit, server error): 1 s, 2 s, 4 s … capped. */
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 30_000;
/** chat:sync pages fetched per reconnect before a thread is reset to its newest page instead. */
const MAX_SYNC_ROUNDS = 5;
/** The server accepts at most this many cursors per chat:sync (syncSchema). */
const MAX_SYNC_CURSORS = 500;

const backoff = (attempt: number) => Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt);
const emptyState = (): EngineState => ({ threads: {}, pending: [], typing: {}, synced: null, online: false });

interface SyncResponse {
  conversations: { conversationId: string; messages: ChatMessage[]; truncated: boolean }[];
}

/**
 * Client chat engine, one per signed-in tab. Ordering comes from the server `seq`; the engine
 * only merges by id/seq, so duplicate deliveries (ack + broadcast, sync after reconnect) are
 * harmless.
 */
class ChatEngine {
  private state: EngineState = emptyState();
  private listeners = new Set<Listener>();
  private userId: string | null = null;
  /** The socket the listeners are attached to: sign-out discards it and the next sign-in makes a new one. */
  private socket: EngineSocket | null = null;
  /**
   * Bumped by stop(). Every async step compares it after an await, so a reply that arrives after
   * sign-out (or after another user signed in) is never written into the new session's state.
   */
  private epoch = 0;
  private blocked = new Set<string>();
  private flushing = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAttempt = 0;
  private wasDisconnected = false;
  private detach: (() => void) | null = null;
  /** Threads whose first page is being fetched (count of requests in flight). */
  private loading = new Map<string, number>();
  /**
   * conversationId → last seq known to be gap-free, kept while a resync is unfinished. The thread's
   * own last message cannot be used: a live message can land beyond the hole before it is filled.
   */
  private syncFrom: Record<string, number> = {};
  private resyncRun = 0;
  private resyncTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncAttempt = 0;
  /** Called when the conversation list should refresh (new message, membership change). */
  onListChange: () => void = () => undefined;
  onPresence: (userId: string, online: boolean) => void = () => undefined;
  /** Membership / mute / role changed for me: refetch list and details. */
  onConversationChange: (conversationId: string) => void = () => undefined;

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  getState = () => this.state;
  private set(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
  private setThread(id: string, fn: (t: Thread) => Thread) {
    const cur = this.state.threads[id] ?? { messages: [], hasMore: false, loaded: false, cursors: {} };
    this.set({ threads: { ...this.state.threads, [id]: fn(cur) } });
  }

  /** Start for a user (idempotent). Restores their outbox and wires socket events. */
  async start(userId: string) {
    const s = getSocket();
    // Same user on a new socket (signed out and in again in this tab) must re-wire: the old
    // listeners sit on a socket that will never connect again.
    if (this.userId === userId && this.socket === s) return;
    this.stop();
    const epoch = this.epoch;
    this.userId = userId;
    this.socket = s;
    const onNew = (m: ChatMessage) => this.receive(m);
    const onRemoved = (p: { conversationId: string; messageId: string }) =>
      this.setThread(p.conversationId, (t) => ({ ...t, messages: t.messages.map((m) => (m.id === p.messageId ? { ...m, removed: true, body: null, media: null } : m)) }));
    const onReceipt = (p: { conversationId: string; userId: string; lastReadSeq: number; lastDeliveredSeq: number }) =>
      this.setThread(p.conversationId, (t) => ({ ...t, cursors: { ...t.cursors, [p.userId]: { read: p.lastReadSeq, delivered: p.lastDeliveredSeq } } }));
    const onTyping = (p: { conversationId: string; userId: string; name: string; typing: boolean }) => {
      const conv = { ...(this.state.typing[p.conversationId] ?? {}) };
      if (p.typing) conv[p.userId] = { name: p.name, until: Date.now() + TYPING_TTL_MS };
      else delete conv[p.userId];
      this.set({ typing: { ...this.state.typing, [p.conversationId]: conv } });
    };
    const onConv = (p: { conversationId: string }) => this.onConversationChange(p.conversationId);
    const onPresence = (p: { userId: string; online: boolean }) => this.onPresence(p.userId, p.online);
    const onConnect = () => {
      this.set({ online: true });
      void this.flush();
      // Also when an earlier resync did not finish: its cursors are still waiting in syncFrom.
      if (this.wasDisconnected || Object.keys(this.syncFrom).length) void this.resync();
      this.wasDisconnected = false;
      // Read receipts that could not be sent while offline (the thread was on screen then).
      for (const [conversationId, seq] of Object.entries(this.readRetry)) this.sendRead(conversationId, seq);
    };
    const onDisconnect = () => {
      this.wasDisconnected = true;
      this.set({ online: false });
    };
    s.on(Ev.chatNew, onNew);
    s.on(Ev.chatRemoved, onRemoved);
    s.on(Ev.chatReceipt, onReceipt);
    s.on(Ev.chatTyping, onTyping);
    s.on(Ev.chatConversation, onConv);
    s.on(Ev.presenceUpdate, onPresence);
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    this.detach = () => {
      s.off(Ev.chatNew, onNew);
      s.off(Ev.chatRemoved, onRemoved);
      s.off(Ev.chatReceipt, onReceipt);
      s.off(Ev.chatTyping, onTyping);
      s.off(Ev.chatConversation, onConv);
      s.off(Ev.presenceUpdate, onPresence);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
    };
    const saved = await outbox.all(userId);
    if (epoch !== this.epoch) return; // stopped (or restarted) while the outbox was being read
    // send() may have queued something meanwhile: keep the live entry (it knows the newer status).
    const live = new Map(this.state.pending.map((p) => [p.clientMsgId, p]));
    const restored: Pending[] = saved.map((i) => live.get(i.clientMsgId) ?? { ...i, status: i.error ? 'failed' : 'sending' });
    const known = new Set(saved.map((i) => i.clientMsgId));
    this.set({ pending: [...restored, ...this.state.pending.filter((p) => !known.has(p.clientMsgId))], online: s.connected });
    void this.refreshBlocked();
    if (s.connected) void this.flush();
  }

  /**
   * Sign-out / session reset. Clears everything tied to the user (threads, outbox view, read
   * markers, blocked list, timers) so the next person in this tab starts clean, and tells the
   * subscribers so no stale thread stays on screen.
   */
  stop() {
    this.detach?.();
    this.detach = null;
    this.socket = null;
    this.userId = null;
    this.epoch++;
    this.flushing = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    this.retryTimer = null;
    this.resyncTimer = null;
    this.retryAttempt = 0;
    this.resyncAttempt = 0;
    this.blocked = new Set();
    this.wasDisconnected = false;
    this.loading.clear();
    this.syncFrom = {};
    this.lastRead = {};
    this.readRetry = {};
    this.lastTyping = {};
    this.set(emptyState());
  }

  async refreshBlocked() {
    const epoch = this.epoch;
    const rows = await api<{ id: string }[]>('/users/blocked').catch(() => []);
    if (epoch === this.epoch) this.blocked = new Set(rows.map((r) => r.id));
  }

  private merge(list: ChatMessage[], incoming: ChatMessage[]) {
    const byId = new Map(list.map((m) => [m.id, m]));
    for (const m of incoming) if (!m.sender || !this.blocked.has(m.sender.id) || m.sender.id === this.userId) byId.set(m.id, m);
    return [...byId.values()].sort((a, b) => a.seq - b.seq);
  }

  private receive(m: ChatMessage) {
    const mine = m.sender?.id === this.userId;
    // Also while the first page is being fetched: the page may have been read before this message
    // was stored, and it will not be delivered again. load() merges it with the page.
    if (this.state.threads[m.conversationId]?.loaded || this.loading.has(m.conversationId))
      this.setThread(m.conversationId, (t) => ({ ...t, messages: this.merge(t.messages, [m]) }));
    if (mine && m.clientMsgId) this.dropPending(m.clientMsgId);
    // The sender stops typing once their message lands.
    if (m.sender && this.state.typing[m.conversationId]?.[m.sender.id]) {
      const conv = { ...this.state.typing[m.conversationId] };
      delete conv[m.sender.id];
      this.set({ typing: { ...this.state.typing, [m.conversationId]: conv } });
    }
    if (!mine) void emitAck(Ev.chatDelivered, { conversationId: m.conversationId, seq: m.seq }).catch(() => undefined);
    this.onListChange();
  }

  /**
   * Loads the newest page and makes it the thread. Anything already held that is older than the
   * page is dropped (it may not be contiguous with it: a reset after a long disconnect, or a
   * message buffered during an earlier failed load); newer live messages are kept.
   */
  async load(conversationId: string) {
    const epoch = this.epoch;
    this.loading.set(conversationId, (this.loading.get(conversationId) ?? 0) + 1);
    try {
      const page = await api<{ items: ChatMessage[]; hasMore: boolean }>(`/conversations/${conversationId}/messages`, { query: { limit: 50 } });
      if (epoch !== this.epoch) return;
      const last = page.items.at(-1);
      this.setThread(conversationId, (t) => ({
        ...t,
        messages: this.merge([], [...page.items, ...t.messages.filter((m) => m.seq > (last?.seq ?? 0))]),
        hasMore: page.hasMore,
        loaded: true,
      }));
      if (last) void emitAck(Ev.chatDelivered, { conversationId, seq: last.seq }).catch(() => undefined);
    } finally {
      if (epoch === this.epoch) {
        const n = (this.loading.get(conversationId) ?? 1) - 1;
        if (n > 0) this.loading.set(conversationId, n);
        else this.loading.delete(conversationId);
      }
    }
  }

  async loadOlder(conversationId: string) {
    const epoch = this.epoch;
    const first = this.state.threads[conversationId]?.messages[0];
    if (!first) return;
    const page = await api<{ items: ChatMessage[]; hasMore: boolean }>(`/conversations/${conversationId}/messages`, { query: { beforeSeq: first.seq, limit: 50 } });
    if (epoch !== this.epoch) return;
    this.setThread(conversationId, (t) => ({ ...t, messages: this.merge(t.messages, page.items), hasMore: page.hasMore }));
  }

  setCursors(conversationId: string, members: { id: string; lastReadSeq: number; lastDeliveredSeq: number }[]) {
    this.setThread(conversationId, (t) => {
      const cursors = { ...t.cursors };
      // Live receipts may be newer than the fetched detail: keep the larger value.
      for (const m of members) {
        const cur = cursors[m.id];
        cursors[m.id] = { read: Math.max(cur?.read ?? 0, m.lastReadSeq), delivered: Math.max(cur?.delivered ?? 0, m.lastDeliveredSeq) };
      }
      return { ...t, cursors };
    });
  }

  /**
   * Reconnect: fetch everything after the last seq of each open thread, in order. The server
   * answers at most CHAT_LIMITS.syncPerConversation messages per chat and says `truncated` when
   * there are more, so keep paging from the last seq it returned. A thread still truncated after
   * MAX_SYNC_ROUNDS is reset to its newest page (older messages come back with "Load earlier"),
   * which bounds the work after a very long absence and still leaves no hole.
   */
  private async resync() {
    const epoch = this.epoch;
    const run = ++this.resyncRun;
    // A newer run (another reconnect) takes over; it continues from the cursors kept in syncFrom.
    const stale = () => epoch !== this.epoch || run !== this.resyncRun;
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    this.resyncTimer = null;
    for (const [id, t] of Object.entries(this.state.threads)) if (t.loaded) this.syncFrom[id] ??= t.messages.at(-1)?.seq ?? 0;
    if (!Object.keys(this.syncFrom).length) return this.onListChange();
    let count = 0;
    try {
      for (let round = 0; round < MAX_SYNC_ROUNDS && Object.keys(this.syncFrom).length; round++) {
        const cursors = Object.entries(this.syncFrom)
          .slice(0, MAX_SYNC_CURSORS)
          .map(([conversationId, lastSeq]) => ({ conversationId, lastSeq }));
        const res = await emitAck<SyncResponse>(Ev.chatSync, { cursors });
        if (stale()) return;
        const more = new Set<string>();
        for (const c of res.conversations) {
          count += c.messages.filter((m) => m.sender?.id !== this.userId).length;
          this.setThread(c.conversationId, (t) => ({ ...t, messages: this.merge(t.messages, c.messages) }));
          if (!c.truncated) continue;
          more.add(c.conversationId);
          const last = c.messages.at(-1);
          if (last) this.syncFrom[c.conversationId] = last.seq;
        }
        // Asked and not truncated (or not in the answer: nothing new, or no longer a member) → done.
        for (const c of cursors) if (!more.has(c.conversationId)) delete this.syncFrom[c.conversationId];
      }
      for (const id of Object.keys(this.syncFrom)) {
        await this.load(id);
        if (stale()) return;
        delete this.syncFrom[id];
      }
      this.resyncAttempt = 0;
    } catch {
      if (stale()) return;
      // Still connected but the sync failed (timeout, rate limit): without a retry the hole would
      // stay until the next disconnect. The unfinished cursors are kept in syncFrom.
      this.resyncTimer = setTimeout(() => {
        this.resyncTimer = null;
        if (this.socket?.connected) void this.resync();
      }, backoff(this.resyncAttempt++));
    }
    if (count) this.set({ synced: { count, at: Date.now() } });
    this.onListChange();
  }

  dismissSynced() {
    this.set({ synced: null });
  }

  /** Queues a message; false when the engine has not been started for a user (nothing queued). */
  async send(input: { conversationId: string; body?: string; mediaId?: string; replyToId?: string }): Promise<boolean> {
    if (!this.userId) return false;
    const item: OutboxItem = { clientMsgId: crypto.randomUUID(), userId: this.userId, createdAt: new Date().toISOString(), ...input };
    await outbox.put(item);
    this.set({ pending: [...this.state.pending, { ...item, status: 'sending' }] });
    void this.flush();
    return true;
  }

  /**
   * Sends queued messages one at a time, oldest first, so order is kept across reconnects.
   * - Only one loop runs at a time and it re-reads the live queue after every ack, so a message
   *   queued while another awaits its ack is picked up by the same loop (no second sender, no
   *   double send).
   * - A transient failure (timeout, rate limit, server error) stops the loop at that message, to
   *   keep the order, and retries on a capped backoff timer. Resending is safe: the server
   *   deduplicates by clientMsgId.
   */
  async flush() {
    if (this.flushing || !this.userId || !getSocket().connected) return;
    const epoch = this.epoch;
    this.flushing = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    try {
      for (;;) {
        const p = this.state.pending.find((x) => x.status === 'sending');
        if (!p) break;
        try {
          await emitAck<SendAck>(Ev.chatSend, { clientMsgId: p.clientMsgId, conversationId: p.conversationId, body: p.body, mediaId: p.mediaId, replyToId: p.replyToId });
          await outbox.remove(p.clientMsgId);
          if (epoch !== this.epoch) return;
          this.retryAttempt = 0;
          this.markPending(p.clientMsgId, 'sent');
        } catch (err) {
          if (epoch !== this.epoch) return;
          const code = (err as { code?: string }).code ?? '';
          if (!PERMANENT.has(code)) {
            this.retryTimer = setTimeout(() => {
              this.retryTimer = null;
              void this.flush(); // does nothing while offline; the connect handler flushes then
            }, backoff(this.retryAttempt++));
            break;
          }
          // Discarded while it was in flight: do not put it back.
          if (!this.state.pending.some((x) => x.clientMsgId === p.clientMsgId)) continue;
          const message = (err as Error).message;
          await outbox.put({ ...p, error: message });
          if (epoch !== this.epoch) return;
          this.set({ pending: this.state.pending.map((x) => (x.clientMsgId === p.clientMsgId ? { ...x, status: 'failed', error: message } : x)) });
        }
      }
    } finally {
      // After stop() the flag belongs to the next session; do not clear its running loop's flag.
      if (epoch === this.epoch) this.flushing = false;
    }
  }

  private markPending(id: string, status: Pending['status']) {
    const p = this.state.pending.find((x) => x.clientMsgId === id);
    if (!p) return;
    // Sent and already echoed back by chat:new → drop it; otherwise wait for the echo.
    const echoed = Object.values(this.state.threads).some((t) => t.messages.some((m) => m.clientMsgId === id && m.sender?.id === this.userId));
    if (status === 'sent' && echoed) this.dropPending(id);
    else this.set({ pending: this.state.pending.map((x) => (x.clientMsgId === id ? { ...x, status } : x)) });
  }

  private dropPending(id: string) {
    if (this.state.pending.some((x) => x.clientMsgId === id)) this.set({ pending: this.state.pending.filter((x) => x.clientMsgId !== id) });
  }

  async discard(id: string) {
    await outbox.remove(id);
    this.dropPending(id);
  }

  async retry(id: string) {
    const p = this.state.pending.find((x) => x.clientMsgId === id);
    if (!p) return;
    const { error: _drop, ...clean } = p;
    void _drop;
    await outbox.put({ ...clean });
    this.set({ pending: this.state.pending.map((x) => (x.clientMsgId === id ? { ...clean, status: 'sending' } : x)) });
    void this.flush();
  }

  private lastRead: Record<string, number> = {};
  /** conversationId → seq of a read receipt that failed to send; re-sent on the next connect. */
  private readRetry: Record<string, number> = {};
  markRead(conversationId: string) {
    const last = this.state.threads[conversationId]?.messages.at(-1);
    if (!last || (this.lastRead[conversationId] ?? 0) >= last.seq) return;
    this.sendRead(conversationId, last.seq);
  }

  private sendRead(conversationId: string, seq: number) {
    const epoch = this.epoch;
    this.lastRead[conversationId] = Math.max(this.lastRead[conversationId] ?? 0, seq);
    delete this.readRetry[conversationId];
    void emitAck(Ev.chatRead, { conversationId, seq })
      .then(() => this.onListChange())
      .catch((err: { code?: string }) => {
        if (epoch !== this.epoch) return;
        if (this.lastRead[conversationId] === seq) delete this.lastRead[conversationId];
        // The exact seq that was on screen, not "whatever is newest at reconnect": messages that
        // arrive later must not be marked read unseen.
        if (!PERMANENT.has(err?.code ?? '')) this.readRetry[conversationId] = Math.max(this.readRetry[conversationId] ?? 0, seq);
      });
  }

  /** Per conversation: typing in one chat must not swallow the "typing" signal of another. */
  private lastTyping: Record<string, number> = {};
  typing(conversationId: string, typing: boolean) {
    const now = Date.now();
    if (typing && now - (this.lastTyping[conversationId] ?? 0) < 3000) return;
    if (typing) this.lastTyping[conversationId] = now;
    else delete this.lastTyping[conversationId];
    void emitAck(Ev.chatTyping, { conversationId, typing }).catch(() => undefined);
  }

  hideLocally(conversationId: string, messageId: string) {
    this.setThread(conversationId, (t) => ({ ...t, messages: t.messages.filter((m) => m.id !== messageId) }));
  }

  async afterBlock() {
    const epoch = this.epoch;
    await this.refreshBlocked();
    if (epoch !== this.epoch) return;
    for (const [id, t] of Object.entries(this.state.threads)) this.setThread(id, () => ({ ...t, messages: t.messages.filter((m) => !m.sender || !this.blocked.has(m.sender.id)) }));
  }
}

export const chatEngine = new ChatEngine();

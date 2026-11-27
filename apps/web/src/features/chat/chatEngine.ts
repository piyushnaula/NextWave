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
const TYPING_TTL_MS = 6000;

/**
 * Client chat engine, one per signed-in tab. Ordering comes from the server `seq`; the engine
 * only merges by id/seq, so duplicate deliveries (ack + broadcast, sync after reconnect) are
 * harmless.
 */
class ChatEngine {
  private state: EngineState = { threads: {}, pending: [], typing: {}, synced: null, online: false };
  private listeners = new Set<Listener>();
  private userId: string | null = null;
  private blocked = new Set<string>();
  private flushing = false;
  private wasDisconnected = false;
  private detach: (() => void) | null = null;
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
    if (this.userId === userId) return;
    this.stop();
    this.userId = userId;
    const s = getSocket();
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
      if (this.wasDisconnected) void this.resync();
      this.wasDisconnected = false;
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
    this.set({ pending: saved.map((i) => ({ ...i, status: i.error ? 'failed' : 'sending' })), online: s.connected });
    void this.refreshBlocked();
    if (s.connected) void this.flush();
  }

  stop() {
    this.detach?.();
    this.detach = null;
    this.userId = null;
    this.state = { threads: {}, pending: [], typing: {}, synced: null, online: false };
  }

  async refreshBlocked() {
    const rows = await api<{ id: string }[]>('/users/blocked').catch(() => []);
    this.blocked = new Set(rows.map((r) => r.id));
  }

  private merge(list: ChatMessage[], incoming: ChatMessage[]) {
    const byId = new Map(list.map((m) => [m.id, m]));
    for (const m of incoming) if (!m.sender || !this.blocked.has(m.sender.id) || m.sender.id === this.userId) byId.set(m.id, m);
    return [...byId.values()].sort((a, b) => a.seq - b.seq);
  }

  private receive(m: ChatMessage) {
    const mine = m.sender?.id === this.userId;
    if (this.state.threads[m.conversationId]?.loaded) this.setThread(m.conversationId, (t) => ({ ...t, messages: this.merge(t.messages, [m]) }));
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

  async load(conversationId: string) {
    const page = await api<{ items: ChatMessage[]; hasMore: boolean }>(`/conversations/${conversationId}/messages`, { query: { limit: 50 } });
    this.setThread(conversationId, (t) => ({ ...t, messages: this.merge(t.messages, page.items), hasMore: page.hasMore, loaded: true }));
    const last = page.items.at(-1);
    if (last) void emitAck(Ev.chatDelivered, { conversationId, seq: last.seq }).catch(() => undefined);
  }

  async loadOlder(conversationId: string) {
    const first = this.state.threads[conversationId]?.messages[0];
    if (!first) return;
    const page = await api<{ items: ChatMessage[]; hasMore: boolean }>(`/conversations/${conversationId}/messages`, { query: { beforeSeq: first.seq, limit: 50 } });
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

  /** Reconnect: fetch everything after the last seq of each open thread, in order. */
  private async resync() {
    const cursors = Object.entries(this.state.threads)
      .filter(([, t]) => t.loaded)
      .map(([conversationId, t]) => ({ conversationId, lastSeq: t.messages.at(-1)?.seq ?? 0 }));
    if (!cursors.length) return this.onListChange();
    try {
      const res = await emitAck<{ conversations: { conversationId: string; messages: ChatMessage[] }[] }>(Ev.chatSync, { cursors });
      let count = 0;
      for (const c of res.conversations) {
        count += c.messages.filter((m) => m.sender?.id !== this.userId).length;
        this.setThread(c.conversationId, (t) => ({ ...t, messages: this.merge(t.messages, c.messages) }));
      }
      if (count) this.set({ synced: { count, at: Date.now() } });
    } catch {
      // The next reconnect tries again; the list refresh below still shows unread counts.
    }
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

  /** Sends queued messages one at a time, oldest first, so order is kept across reconnects. */
  async flush() {
    if (this.flushing || !getSocket().connected) return;
    this.flushing = true;
    try {
      for (const p of [...this.state.pending]) {
        if (p.status !== 'sending') continue;
        try {
          await emitAck<SendAck>(Ev.chatSend, { clientMsgId: p.clientMsgId, conversationId: p.conversationId, body: p.body, mediaId: p.mediaId, replyToId: p.replyToId });
          await outbox.remove(p.clientMsgId);
          this.markPending(p.clientMsgId, 'sent');
        } catch (err) {
          const code = (err as { code?: string }).code ?? '';
          if (!PERMANENT.has(code)) break; // offline / timeout: keep the order, retry on reconnect
          const message = (err as Error).message;
          await outbox.put({ ...p, error: message });
          this.set({ pending: this.state.pending.map((x) => (x.clientMsgId === p.clientMsgId ? { ...x, status: 'failed', error: message } : x)) });
        }
      }
    } finally {
      this.flushing = false;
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
  markRead(conversationId: string) {
    const last = this.state.threads[conversationId]?.messages.at(-1);
    if (!last || (this.lastRead[conversationId] ?? 0) >= last.seq) return;
    this.lastRead[conversationId] = last.seq;
    void emitAck(Ev.chatRead, { conversationId, seq: last.seq })
      .then(() => this.onListChange())
      .catch(() => delete this.lastRead[conversationId]);
  }

  private lastTyping = 0;
  typing(conversationId: string, typing: boolean) {
    const now = Date.now();
    if (typing && now - this.lastTyping < 3000) return;
    this.lastTyping = typing ? now : 0;
    void emitAck(Ev.chatTyping, { conversationId, typing }).catch(() => undefined);
  }

  hideLocally(conversationId: string, messageId: string) {
    this.setThread(conversationId, (t) => ({ ...t, messages: t.messages.filter((m) => m.id !== messageId) }));
  }

  async afterBlock() {
    await this.refreshBlocked();
    for (const [id, t] of Object.entries(this.state.threads)) this.setThread(id, () => ({ ...t, messages: t.messages.filter((m) => !m.sender || !this.blocked.has(m.sender.id)) }));
  }
}

export const chatEngine = new ChatEngine();

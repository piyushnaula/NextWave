import {
  ChatMessage,
  ConversationDetail,
  ConversationSummary,
  ConversationTab,
  receiptLabel,
  receiptStatus,
} from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Linkify } from '../../components/Linkify';
import { useMe } from '../../app/auth';
import { Dialog, useOverlay } from '../../components/overlay';
import { ErrorBox, initials, PageHeader, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { openAttachment, uploadFile } from '../announcements/announcementsApi';
import {
  dayLabel,
  fmtBytes,
  hm,
  useConversation,
  useConversations,
  useEngine,
  useLongPress,
  useMediaUrl,
} from './chatApi';
import {
  MessageInfoDialog,
  MessageMenu,
  ModMuteDialog,
  NewChatDialog,
  ReportDialog,
} from './ChatDialogs';
import { chatEngine, Pending } from './chatEngine';

const TABS: { value: ConversationTab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'direct', label: 'Direct' },
  { value: 'groups', label: 'Groups' },
  { value: 'sections', label: 'Sections' },
];
const GROUP_HEADERS: [string, ConversationSummary['type'][]][] = [
  ['Section groups', ['SECTION', 'BROADCAST']],
  ['Groups', ['GROUP']],
  ['Direct', ['DIRECT']],
];
const TYPE_BADGE: Record<ConversationSummary['type'], string> = {
  SECTION: 'section',
  BROADCAST: 'read only',
  GROUP: 'group',
  DIRECT: 'direct',
};

function useTypingNames(conversationId: string | undefined) {
  const { typing } = useEngine();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);
  if (!conversationId) return [];
  return Object.values(typing[conversationId] ?? {})
    .filter((t) => t.until > Date.now())
    .map((t) => t.name);
}

function ConversationRow({ c, on }: { c: ConversationSummary; on: boolean }) {
  const typing = useTypingNames(c.id);
  const firstName = (n: string | null) =>
    n?.split(' ').find((w) => !/^(dr|prof|mr|ms|mrs)\.?$/i.test(w)) ?? null;
  const who = c.last
    ? c.last.mine
      ? 'You'
      : c.type === 'DIRECT'
        ? null
        : firstName(c.last.senderName)
    : null;
  const preview = typing.length
    ? 'typing…'
    : c.last
      ? who
        ? `${who}: ${c.last.preview}`
        : c.last.preview
      : c.type === 'BROADCAST'
        ? 'Read only · announcements'
        : 'No messages yet';
  return (
    <Link
      to={`/chat/${c.id}`}
      className={`conv${on ? ' on' : ''}`}
      aria-current={on ? 'page' : undefined}
    >
      <span className="av" style={c.type === 'SECTION' ? { background: 'var(--lime)' } : undefined}>
        {c.initials}
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span
          style={{
            display: 'block',
            fontWeight: 600,
            fontSize: '0.875rem',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {c.title}
          {c.peer?.online && <span className="dot" style={{ marginLeft: 6 }} aria-label="online" />}
          {c.mutedUntil && (
            <span
              className="mono muted"
              style={{ fontSize: 'var(--fs-2xs)', marginLeft: 6 }}
              title="Notifications muted"
            >
              muted
            </span>
          )}
        </span>
        <span
          className="muted"
          style={{
            display: 'block',
            fontSize: 'var(--fs-xs)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {preview}
        </span>
      </span>
      {c.unread > 0 ? (
        <span className="count">{c.unread > 99 ? '99+' : c.unread}</span>
      ) : c.last?.mine && c.peer ? (
        <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
          {c.peer.readMyLast ? '✓✓' : '✓'}
        </span>
      ) : null}
    </Link>
  );
}

function ConversationList({ activeId }: { activeId?: string }) {
  const [tab, setTab] = useState<ConversationTab>('all');
  const [q, setQ] = useState('');
  const list = useConversations(tab, q.trim());
  return (
    <section
      className="card chat-list"
      aria-label="Conversations"
      style={{
        width: 320,
        flex: 'none',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div style={{ padding: '14px 14px 10px' }}>
        <input
          className="input"
          style={{ fontSize: '0.875rem' }}
          placeholder="Search people or groups"
          aria-label="Search chats"
          value={q}
          maxLength={60}
          onChange={(e) => setQ(e.target.value)}
        />
        <div
          role="tablist"
          aria-label="Chat type"
          style={{
            display: 'inline-flex',
            border: '2px solid var(--ink)',
            borderRadius: 12,
            background: '#fff',
            padding: 2,
            marginTop: 10,
          }}
        >
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              className="mono"
              onClick={() => setTab(t.value)}
              style={{
                height: 28,
                border: 0,
                borderRadius: 8,
                padding: '0 10px',
                fontSize: 'var(--fs-2xs)',
                fontWeight: 700,
                cursor: 'pointer',
                background: tab === t.value ? 'var(--ink)' : 'transparent',
                color: tab === t.value ? 'var(--lime)' : 'var(--ink)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '4px 10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        {list.isLoading ? (
          <Spinner />
        ) : list.error ? (
          <ErrorBox error={list.error} onRetry={() => void list.refetch()} />
        ) : list.data?.length === 0 ? (
          <p className="muted" style={{ fontSize: 'var(--fs-sm)', padding: 8 }}>
            {q ? 'No chats match.' : 'No chats yet. Start one with “+ New”.'}
          </p>
        ) : (
          GROUP_HEADERS.map(([label, types], gi) => {
            const rows = list.data!.filter((c) => types.includes(c.type));
            if (!rows.length) return null;
            return (
              <Fragment key={label}>
                <div className="label" style={{ padding: `${gi ? 12 : 8}px 4px 4px` }}>
                  {label}
                </div>
                {rows.map((c) => (
                  <ConversationRow key={c.id} c={c} on={c.id === activeId} />
                ))}
              </Fragment>
            );
          })
        )}
      </div>
    </section>
  );
}

function ImageAttachment({ id, fileName }: { id: string; fileName: string }) {
  const url = useMediaUrl(id);
  return (
    <button
      type="button"
      onClick={() => void openAttachment(id)}
      style={{
        padding: 0,
        border: 0,
        background: 'none',
        cursor: 'pointer',
        display: 'block',
        marginBottom: 6,
      }}
      aria-label={`Open ${fileName}`}
    >
      {url.data ? (
        <img
          src={url.data}
          alt={fileName}
          style={{
            width: 260,
            maxWidth: '100%',
            height: 150,
            objectFit: 'cover',
            borderRadius: 10,
            border: '2px solid var(--ink)',
            display: 'block',
            background: '#ebe8dc',
          }}
        />
      ) : (
        <div
          style={{
            width: 260,
            maxWidth: '100%',
            height: 150,
            borderRadius: 10,
            border: '2px solid var(--ink)',
            background: 'repeating-linear-gradient(45deg, #ebe8dc 0 10px, #f4f2ea 10px 20px)',
            display: 'grid',
            placeItems: 'center',
          }}
        >
          <span className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
            [ image · {fileName} ]
          </span>
        </div>
      )}
    </button>
  );
}

function Bubble({
  m,
  mine,
  showName,
  status,
  onMenu,
}: {
  m: ChatMessage;
  mine: boolean;
  showName: boolean;
  status: { text: string; read: boolean } | null;
  onMenu: (m: ChatMessage, x: number, y: number) => void;
}) {
  const press = useLongPress((x, y) => onMenu(m, x, y));
  if (m.type === 'SYSTEM')
    return (
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <div
          className="mono"
          style={{
            fontSize: 'var(--fs-xs)',
            color: 'var(--muted)',
            background: 'var(--tint)',
            border: '1px dashed rgba(21,22,28,.25)',
            borderRadius: 10,
            padding: '6px 12px',
            textAlign: 'center',
          }}
        >
          <Linkify text={m.body ?? ''} />
        </div>
      </div>
    );
  return (
    <div style={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start' }}>
      <div style={{ maxWidth: '70%', minWidth: 0 }}>
        {showName && (
          <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, margin: '0 0 3px 4px' }}>
            {m.sender?.name}
          </div>
        )}
        <div
          {...press}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              onMenu(m, r.left, r.bottom);
            }
          }}
          aria-label={`${mine ? 'You' : m.sender?.name}: ${m.removed ? 'message removed' : (m.body ?? m.media?.fileName ?? '')}. Press the menu key for options.`}
          style={
            mine
              ? {
                  background: 'var(--ink)',
                  color: 'var(--surface)',
                  border: '2px solid var(--ink)',
                  borderRadius: '14px 14px 4px 14px',
                  padding: '10px 12px',
                  boxShadow: '3px 3px 0 var(--lime)',
                }
              : {
                  background: 'var(--surface)',
                  color: 'var(--ink)',
                  border: '2px solid var(--ink)',
                  borderRadius: '14px 14px 14px 4px',
                  padding: '10px 12px',
                  boxShadow: '3px 3px 0 var(--ink)',
                }
          }
        >
          {m.removed ? (
            <div className="mono" style={{ fontSize: 'var(--fs-sm)', fontStyle: 'italic', opacity: 0.7 }}>
              Message removed by a moderator
            </div>
          ) : (
            <>
              {m.replyTo && (
                <div
                  style={{
                    borderLeft: `3px solid ${mine ? 'var(--lime)' : 'var(--ink)'}`,
                    paddingLeft: 8,
                    marginBottom: 6,
                    fontSize: 'var(--fs-xs)',
                    opacity: 0.85,
                  }}
                >
                  <strong>{m.replyTo.senderName ?? 'Someone'}</strong>
                  <div
                    style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {m.replyTo.removed ? 'Message removed' : m.replyTo.body}
                  </div>
                </div>
              )}
              {m.media && m.type === 'IMAGE' && (
                <ImageAttachment id={m.media.id} fileName={m.media.fileName} />
              )}
              {m.media && m.type !== 'IMAGE' && (
                <button
                  type="button"
                  onClick={() => void openAttachment(m.media!.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    border: '2px solid var(--ink)',
                    borderRadius: 10,
                    background: '#fff',
                    color: 'var(--ink)',
                    padding: '8px 10px',
                    marginBottom: m.body ? 6 : 0,
                    cursor: 'pointer',
                    maxWidth: '100%',
                  }}
                >
                  <span className="badge b-ink">{m.media.kind}</span>
                  <span
                    style={{
                      fontWeight: 600,
                      fontSize: 'var(--fs-sm)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {m.media.fileName}
                  </span>
                  <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                    {fmtBytes(m.media.sizeBytes)}
                  </span>
                </button>
              )}
              {m.body && (
                <div
                  style={{
                    fontSize: '0.875rem',
                    lineHeight: 1.45,
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                  }}
                >
                  <Linkify text={m.body} />
                </div>
              )}
            </>
          )}
        </div>
        <div
          className="mono"
          style={{
            fontSize: 'var(--fs-2xs)',
            marginTop: 4,
            textAlign: mine ? 'right' : 'left',
            color: status?.read ? 'var(--ok)' : 'var(--muted)',
            fontWeight: status?.read ? 700 : 400,
          }}
        >
          {hm(m.createdAt)} {status ? `· ${status.text}` : ''}
        </div>
      </div>
    </div>
  );
}

function PendingBubble({ p }: { p: Pending }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
      <div style={{ maxWidth: '70%' }}>
        <div
          style={{
            background: 'var(--ink)',
            color: 'var(--surface)',
            border: `2px solid ${p.status === 'failed' ? 'var(--coral)' : 'var(--ink)'}`,
            borderRadius: '14px 14px 4px 14px',
            padding: '10px 12px',
            boxShadow: '3px 3px 0 var(--lime)',
            opacity: 0.8,
          }}
        >
          <div
            style={{
              fontSize: '0.875rem',
              lineHeight: 1.45,
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
            }}
          >
            {p.body || (p.mediaId ? 'File' : '')}
          </div>
        </div>
        <div
          className="mono"
          style={{
            fontSize: 'var(--fs-2xs)',
            marginTop: 4,
            textAlign: 'right',
            color: p.status === 'failed' ? 'var(--danger)' : 'var(--muted)',
          }}
        >
          {p.status === 'failed' ? (
            <>
              not sent · {p.error}{' '}
              <button
                type="button"
                className="mono"
                onClick={() => void chatEngine.retry(p.clientMsgId)}
                style={{
                  border: 0,
                  background: 'none',
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  fontSize: 'var(--fs-2xs)',
                  padding: 0,
                }}
              >
                retry
              </button>{' '}
              ·{' '}
              <button
                type="button"
                className="mono"
                onClick={() => void chatEngine.discard(p.clientMsgId)}
                style={{
                  border: 0,
                  background: 'none',
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  fontSize: 'var(--fs-2xs)',
                  padding: 0,
                }}
              >
                delete
              </button>
            </>
          ) : (
            `${hm(p.createdAt)} · ${p.status === 'sent' ? '✓ sent' : 'sending…'}`
          )}
        </div>
      </div>
    </div>
  );
}

function Thread({ d }: { d: ConversationDetail }) {
  const me = useMe();
  const qc = useQueryClient();
  const { toast, confirm } = useOverlay();
  const engine = useEngine();
  const thread = engine.threads[d.id];
  const pending = engine.pending.filter(
    (p) =>
      p.conversationId === d.id &&
      !thread?.messages.some((m) => m.clientMsgId === p.clientMsgId && m.sender?.id === me.id),
  );
  const typing = useTypingNames(d.id);
  const [draft, setDraft] = useState('');
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [menu, setMenu] = useState<{ m: ChatMessage; x: number; y: number } | null>(null);
  const [reportMsg, setReportMsg] = useState<ChatMessage | null>(null);
  const [infoId, setInfoId] = useState<string | null>(null);
  const [muteTarget, setMuteTarget] = useState<{ id: string; name: string } | null>(null);
  const [searching, setSearching] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [upload, setUpload] = useState<{ name: string; pct: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const stick = useRef(true);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  /** Set while "Load earlier messages" runs: the distance from the bottom to restore afterwards. */
  const anchor = useRef<{ firstId: string | undefined; fromBottom: number } | null>(null);
  // What is in the box *now*, for code that finishes later (an upload) than the render it started in.
  const latest = useRef({ draft, reply, mounted: true });
  latest.current.draft = draft;
  latest.current.reply = reply;
  useEffect(() => {
    const l = latest.current;
    l.mounted = true;
    return () => void (l.mounted = false);
  }, []);

  useEffect(() => {
    if (!thread?.loaded) void chatEngine.load(d.id).catch((e: Error) => toast(e.message));
  }, [d.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Read receipts: only while the thread is actually on screen.
  const lastSeq = thread?.messages.at(-1)?.seq ?? 0;
  useEffect(() => {
    const mark = () => document.visibilityState === 'visible' && chatEngine.markRead(d.id);
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [d.id, lastSeq]);

  // Keep the newest message in view unless the reader scrolled up.
  const firstId = thread?.messages[0]?.id;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const a = anchor.current;
    if (a) {
      // Older messages were added above: the browser keeps scrollTop, which would jump the reader
      // up by a whole page. Restore the same distance from the bottom instead.
      if (a.firstId !== firstId) {
        el.scrollTop = el.scrollHeight - a.fromBottom;
        anchor.current = null;
      } else a.fromBottom = el.scrollHeight - el.scrollTop; // a live message grew the list meanwhile
      return;
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [thread?.messages.length, pending.length, d.id, firstId]);

  const loadOlder = async () => {
    const el = scroller.current;
    if (!el || loadingOlder) return;
    stick.current = false;
    const mark = { firstId, fromBottom: el.scrollHeight - el.scrollTop };
    anchor.current = mark;
    setLoadingOlder(true);
    try {
      await chatEngine.loadOlder(d.id);
    } catch (err) {
      toast((err as Error).message || 'Could not load earlier messages.', 'bad');
    } finally {
      // Nothing was added above (error, or no older messages): there is nothing to compensate.
      if (anchor.current === mark && chatEngine.getState().threads[d.id]?.messages[0]?.id === mark.firstId) anchor.current = null;
      setLoadingOlder(false);
    }
  };

  const search = useQuery({
    queryKey: ['chat', 'search', d.id, term],
    queryFn: () =>
      api<{ items: ChatMessage[] }>(`/conversations/${d.id}/messages`, { query: { q: term } }),
    enabled: searching && term.trim().length >= 2,
  });

  const members = useMemo(
    () =>
      (d.members ?? []).map((m) => ({
        id: m.id,
        lastReadSeq: Math.max(m.lastReadSeq, thread?.cursors[m.id]?.read ?? 0),
        lastDeliveredSeq: Math.max(m.lastDeliveredSeq, thread?.cursors[m.id]?.delivered ?? 0),
      })),
    [d.members, thread?.cursors],
  );
  const statusOf = (m: ChatMessage) => {
    if (m.sender?.id !== me.id || !d.members) return null;
    const s = receiptStatus(m.seq, me.id, members);
    return { text: receiptLabel(s, d.type === 'DIRECT'), read: s.kind === 'read' };
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    void chatEngine.send({ conversationId: d.id, body, replyToId: reply?.id });
    setDraft('');
    setReply(null);
    stick.current = true;
    chatEngine.typing(d.id, false);
  };

  const onType = (v: string) => {
    setDraft(v);
    if (v.trim()) chatEngine.typing(d.id, true);
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => chatEngine.typing(d.id, false), 4000);
  };

  const attach = async (file: File) => {
    setUpload({ name: file.name, pct: 0 });
    try {
      const media = await uploadFile(file, 'CHAT', (pct) => setUpload({ name: file.name, pct }));
      // The upload can take a while. `draft`/`reply` in this closure are from when the file was
      // picked: by now that text may have been sent on its own or changed. Use what is in the box
      // now (nothing if the reader has left this chat), and afterwards clear only what was sent.
      const now = latest.current;
      const text = now.mounted ? now.draft : '';
      const replyTo = now.mounted ? now.reply : null;
      const queued = await chatEngine.send({
        conversationId: d.id,
        mediaId: media.id,
        body: text.trim() || undefined,
        replyToId: replyTo?.id,
      });
      if (!queued) return toast('Could not send the file. Try again.', 'bad');
      setDraft((cur) => (cur === text ? '' : cur));
      setReply((cur) => (cur === replyTo ? null : cur));
      stick.current = true;
    } catch (err) {
      toast((err as Error).message, 'bad');
    } finally {
      setUpload(null);
    }
  };

  const menuItems = (m: ChatMessage) => {
    const mine = m.sender?.id === me.id;
    const target = d.members?.find((x) => x.id === m.sender?.id);
    const items: { label: string; onClick: () => void; danger?: boolean }[] = [];
    if (!m.removed && d.canPost && !d.postMutedUntil)
      items.push({ label: 'Reply', onClick: () => setReply(m) });
    if (m.body && !m.removed)
      items.push({
        label: 'Copy text',
        onClick: () =>
          void navigator.clipboard.writeText(m.body ?? '').then(() => toast('Copied.')),
      });
    if (mine || d.canModerate) {
      const s = statusOf(m);
      items.push({
        label: `Message info${s && mine ? ` · ${s.text}` : ''}`,
        onClick: () => setInfoId(m.id),
      });
    }
    items.push({
      label: 'Delete for me',
      onClick: async () => {
        if (
          !(await confirm({
            title: 'Delete this message for you?',
            body: 'Others still see it.',
            confirmLabel: 'Delete for me',
            danger: true,
          }))
        )
          return;
        try {
          await api(`/messages/${m.id}`, { method: 'DELETE' });
          chatEngine.hideLocally(d.id, m.id);
        } catch (err) {
          // Keep the message on screen: hiding it only here would bring it back on the next load.
          toast((err as Error).message || 'Could not delete the message.', 'bad');
        }
      },
    });
    if (!mine && !m.removed)
      items.push({ label: 'Report', danger: true, onClick: () => setReportMsg(m) });
    if (d.canModerate && !mine && target && target.role === 'MEMBER' && d.type !== 'DIRECT') {
      if (target.postMutedUntil)
        items.push({
          label: 'Unmute in group',
          onClick: () =>
            void api(`/conversations/${d.id}/moderation/unmute`, {
              method: 'POST',
              body: { userId: target.id },
            })
              .then(() => qc.invalidateQueries({ queryKey: ['chat', 'detail', d.id] }))
              .catch((e: Error) => toast(e.message)),
        });
      else
        items.push({
          label: 'Mute in group',
          onClick: () => setMuteTarget({ id: target.id, name: target.name }),
        });
      if (d.type === 'GROUP')
        items.push({
          label: 'Remove from group',
          danger: true,
          onClick: async () => {
            if (
              !(await confirm({
                title: `Remove ${target.name}?`,
                body: 'They stop getting this group’s messages.',
                confirmLabel: 'Remove',
                danger: true,
              }))
            )
              return;
            await api(`/conversations/${d.id}/moderation/remove`, {
              method: 'POST',
              body: { userId: target.id },
            }).catch((e: Error) => toast(e.message));
            void qc.invalidateQueries({ queryKey: ['chat', 'detail', d.id] });
          },
        });
    }
    return items;
  };

  const msgs =
    searching && term.trim().length >= 2
      ? [...(search.data?.items ?? [])].reverse()
      : (thread?.messages ?? []);
  const meta =
    d.type === 'DIRECT'
      ? d.peer?.online
        ? 'online'
        : 'offline'
      : `${d.memberCount} members${d.members ? ` · ${d.onlineCount} online` : ''} · ${d.type === 'SECTION' ? 'section chat (auto-created)' : d.type === 'BROADCAST' ? 'read only channel' : 'group'}`;
  const placeholder =
    d.type === 'DIRECT'
      ? `Message ${d.title.split(' ').find((w) => !/^(dr|prof|mr|ms|mrs)\.?$/i.test(w)) ?? d.title}`
      : d.type === 'SECTION'
        ? `Message ${d.title.replace(/^.*·\s*/, '').replace(/^Sec\b/, 'Section')}`
        : `Message ${d.title}`;

  return (
    <section
      className="card chat-thread"
      aria-label={d.title}
      style={{
        flex: 1,
        minWidth: 0,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        background: '#f4f2ea',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '14px 18px',
          borderBottom: '2px solid var(--ink)',
          background: 'var(--surface)',
        }}
      >
        <Link to="/chat" className="chat-back btn btn-g btn-sm" aria-label="Back to chats">
          ←
        </Link>
        <span
          className="av"
          style={d.type === 'SECTION' ? { background: 'var(--lime)' } : undefined}
        >
          {d.initials}
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontWeight: 700,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {d.title}
          </div>
          <div
            className="mono muted"
            style={{
              fontSize: 'var(--fs-xs)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {typing.length
              ? `${typing.slice(0, 2).join(', ')} ${typing.length === 1 ? 'is' : 'are'} typing…`
              : meta}
          </div>
        </div>
        <span className="badge b-mute chat-type-badge">{TYPE_BADGE[d.type]}</span>
        <button
          type="button"
          className="btn btn-g btn-sm"
          aria-label="Search in chat"
          aria-pressed={searching}
          onClick={() => {
            setSearching((s) => !s);
            setTerm('');
          }}
        >
          {searching ? 'Close' : 'Search'}
        </button>
        {/* Shown when the details column is hidden (narrower screens): the same details in a dialog. */}
        <button type="button" className="btn btn-g btn-sm chat-details-toggle" aria-haspopup="dialog" onClick={() => setDetailsOpen(true)}>
          Details
        </button>
      </header>
      <Dialog open={detailsOpen} onClose={() => setDetailsOpen(false)} title={d.title} labelledBy="chat-details-title" width={420}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Details d={d} />
        </div>
      </Dialog>
      {searching && (
        <div style={{ padding: '10px 18px 0' }}>
          <input
            className="input input-sm"
            autoFocus
            placeholder="Search in this chat"
            aria-label="Search messages"
            value={term}
            maxLength={100}
            onChange={(e) => setTerm(e.target.value)}
          />
        </div>
      )}
      {!engine.online && (
        <div
          role="status"
          style={{
            margin: '10px 18px 0',
            borderRadius: 12,
            border: '1px solid #f3d48a',
            background: '#fff5dc',
            color: 'var(--warn)',
            padding: '8px 14px',
            fontSize: 'var(--fs-sm)',
            fontWeight: 600,
          }}
        >
          Offline · messages wait in your outbox and send in order when you are back.
        </div>
      )}
      {engine.synced && Date.now() - engine.synced.at < 15_000 && (
        <div
          role="status"
          style={{
            margin: '10px 18px 0',
            borderRadius: 12,
            border: '1px solid var(--ok-line)',
            background: 'var(--ok-bg)',
            color: 'var(--ok)',
            padding: '8px 14px',
            fontSize: 'var(--fs-sm)',
            fontWeight: 600,
            display: 'flex',
            gap: 8,
          }}
        >
          <span style={{ flex: 1 }}>
            Back online · {engine.synced.count} missed message{engine.synced.count === 1 ? '' : 's'}{' '}
            synced in order.
          </span>
          <button
            type="button"
            onClick={() => chatEngine.dismissSynced()}
            aria-label="Dismiss"
            style={{
              border: 0,
              background: 'none',
              cursor: 'pointer',
              color: 'inherit',
              fontWeight: 700,
            }}
          >
            ×
          </button>
        </div>
      )}

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '14px 18px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
        aria-live="polite"
        aria-relevant="additions"
      >
        {!searching && thread?.hasMore && (
          <button
            type="button"
            className="btn btn-g btn-sm"
            style={{ alignSelf: 'center' }}
            disabled={loadingOlder}
            onClick={() => void loadOlder()}
          >
            {loadingOlder ? 'Loading…' : 'Load earlier messages'}
          </button>
        )}
        {!thread?.loaded && !searching ? (
          <Spinner />
        ) : msgs.length === 0 && !pending.length ? (
          <p className="muted" style={{ alignSelf: 'center', fontSize: 'var(--fs-sm)', marginTop: 24 }}>
            {searching
              ? term.trim().length >= 2
                ? 'No messages match.'
                : 'Type at least 2 characters.'
              : 'No messages yet. Say hello.'}
          </p>
        ) : (
          msgs.map((m, i) => {
            const prev = msgs[i - 1];
            const newDay = !prev || dayLabel(prev.createdAt) !== dayLabel(m.createdAt);
            const mine = m.sender?.id === me.id;
            const showName =
              !mine &&
              m.type !== 'SYSTEM' &&
              d.type !== 'DIRECT' &&
              (newDay || !prev || prev.type === 'SYSTEM' || prev.sender?.id !== m.sender?.id);
            return (
              <Fragment key={m.id}>
                {newDay && (
                  <div style={{ alignSelf: 'center' }} className="label">
                    {dayLabel(m.createdAt)}
                  </div>
                )}
                <Bubble
                  m={m}
                  mine={mine}
                  showName={showName}
                  status={statusOf(m)}
                  onMenu={(mm, x, y) => setMenu({ m: mm, x, y })}
                />
              </Fragment>
            );
          })
        )}
        {!searching && pending.map((p) => <PendingBubble key={p.clientMsgId} p={p} />)}
      </div>

      {reply && (
        <div
          style={{
            display: 'flex',
            gap: 10,
            alignItems: 'center',
            padding: '8px 18px',
            borderTop: '1px solid var(--line)',
            background: 'var(--surface)',
            fontSize: 'var(--fs-sm)',
          }}
        >
          <span
            style={{
              flex: 1,
              minWidth: 0,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            Replying to <strong>{reply.sender?.name}</strong>: {reply.body ?? reply.media?.fileName}
          </span>
          <button
            type="button"
            className="btn btn-g btn-sm"
            onClick={() => setReply(null)}
            aria-label="Cancel reply"
          >
            ×
          </button>
        </div>
      )}
      {d.postMutedUntil ? (
        <div
          style={{
            padding: '14px 18px',
            borderTop: '2px solid var(--ink)',
            background: '#fff5dc',
            color: 'var(--warn)',
            fontWeight: 600,
            fontSize: '0.875rem',
          }}
        >
          A teacher muted you in this group until {hm(d.postMutedUntil)} (
          {dayLabel(d.postMutedUntil)}). You can still read messages.
        </div>
      ) : !d.canPost ? (
        <div
          className="muted"
          style={{
            padding: '14px 18px',
            borderTop: '2px solid var(--ink)',
            background: 'var(--surface)',
            fontSize: '0.875rem',
          }}
        >
          Read only · only teachers and the department post here.
        </div>
      ) : (
        <>
          <form
            onSubmit={submit}
            style={{
              display: 'flex',
              gap: 8,
              alignItems: 'center',
              padding: '12px 18px',
              borderTop: '2px solid var(--ink)',
              background: 'var(--surface)',
            }}
          >
            <button
              type="button"
              className="btn btn-g"
              style={{ width: 44, padding: 0, flex: 'none' }}
              aria-label="Attach file"
              disabled={!!upload}
              onClick={() => fileInput.current?.click()}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7L14 4.5a3.5 3.5 0 0 1 5 5L10.5 18a2 2 0 0 1-3-3l7.5-7.5" />
              </svg>
            </button>
            <input
              ref={fileInput}
              type="file"
              hidden
              accept=".pdf,.jpg,.jpeg,.png,.docx,.pptx,.zip,.mp4"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void attach(f);
              }}
            />
            <input
              className="input"
              value={draft}
              onChange={(e) => onType(e.target.value)}
              placeholder={placeholder}
              aria-label="Message"
              maxLength={4000}
            />
            <button type="submit" className="btn btn-p" disabled={!draft.trim()}>
              Send
            </button>
          </form>
          {/* Only while a file uploads: its progress. No standing hint line under the box. */}
          {upload && (
            <div
              className="mono muted"
              role="status"
              style={{ fontSize: 'var(--fs-2xs)', padding: '0 18px 10px', background: 'var(--surface)' }}
            >
              Uploading {upload.name} · {upload.pct}%
            </div>
          )}
        </>
      )}

      <MessageMenu
        at={menu ? { x: menu.x, y: menu.y } : null}
        onClose={() => setMenu(null)}
        items={menu ? menuItems(menu.m) : []}
      />
      <ReportDialog
        message={reportMsg}
        context={
          d.type === 'SECTION'
            ? d.title.replace(/^.*·\s*/, '').replace(/^Sec\b/, 'Section')
            : d.title
        }
        onClose={() => setReportMsg(null)}
      />
      <MessageInfoDialog messageId={infoId} onClose={() => setInfoId(null)} />
      <ModMuteDialog
        target={muteTarget}
        conversationId={d.id}
        onClose={() => setMuteTarget(null)}
      />
    </section>
  );
}

function SharedThumb({ id, kind, name }: { id: string; kind: string; name: string }) {
  const url = useMediaUrl(kind === 'img' ? id : null);
  return (
    <button
      type="button"
      onClick={() => void openAttachment(id)}
      title={name}
      aria-label={`Open ${name}`}
      style={{
        aspectRatio: '1',
        borderRadius: 8,
        border: '1px solid var(--ink)',
        background: url.data
          ? `center / cover no-repeat url("${url.data}")`
          : kind === 'img'
            ? '#ebe8dc'
            : 'var(--lime)',
        cursor: 'pointer',
        padding: 0,
        display: 'grid',
        placeItems: 'center',
      }}
    >
      {!url.data && (
        <span className="mono" style={{ fontSize: 'var(--fs-2xs)', fontWeight: 700 }}>
          {kind}
        </span>
      )}
    </button>
  );
}

function Details({ d }: { d: ConversationDetail }) {
  const { toast } = useOverlay();
  const qc = useQueryClient();
  const [muteMenu, setMuteMenu] = useState<{ x: number; y: number } | null>(null);
  const muteNotify = useMutation({
    mutationFn: (duration: string) =>
      api(`/conversations/${d.id}/mute`, { method: 'POST', body: { duration } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat'] });
      toast('Notification setting saved.');
    },
    onError: (e) => toast((e as Error).message, 'bad'),
  });
  const about =
    d.about ??
    (d.type === 'DIRECT'
      ? `Direct chat with ${d.title}. Only the two of you can see it.`
      : d.type === 'GROUP'
        ? 'A group made by its members. The owner can add or remove people.'
        : 'Members come from the roster.');
  const modsLabel = d.type === 'GROUP' ? 'Owner' : 'Teachers';
  return (
    <>
      <div>
        <div className="label" style={{ marginBottom: 8 }}>
          About
        </div>
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--ink-2)' }}>{about}</div>
      </div>
      {d.type !== 'DIRECT' && d.moderators.length > 0 && (
        <div>
          <div className="label" style={{ marginBottom: 8 }}>
            {modsLabel}
          </div>
          <ul style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 'var(--fs-sm)' }}>
            {d.moderators.map((m) => (
              <li key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span className="av" style={{ width: 28, height: 28, fontSize: 'var(--fs-2xs)' }}>
                  {initials(m.name)}
                </span>
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {m.name}
                </span>
                <span className="badge b-ink" style={{ marginLeft: 'auto' }}>
                  {d.type === 'GROUP' ? 'owner' : 'mod'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <div className="label" style={{ marginBottom: 8 }}>
          Shared media
        </div>
        {d.media.recent.length > 0 ? (
          <div
            style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}
          >
            {d.media.recent.slice(0, 6).map((m) => (
              <SharedThumb key={m.id} id={m.id} kind={m.kind} name={m.fileName} />
            ))}
          </div>
        ) : (
          <p className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
            Nothing shared yet.
          </p>
        )}
        <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)', marginTop: 6 }}>
          {d.media.files} file{d.media.files === 1 ? '' : 's'} · {d.media.images} image
          {d.media.images === 1 ? '' : 's'}
        </div>
      </div>
      <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
        <div className="label" style={{ marginBottom: 8 }}>
          Safety
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button
            type="button"
            className="btn btn-g btn-sm"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMuteMenu({ x: r.left, y: r.bottom + 4 });
            }}
          >
            {d.mutedUntil ? 'Notifications muted' : 'Mute notifications'}
          </button>
          <button
            type="button"
            className="btn btn-g btn-sm"
            onClick={() => toast('Right-click (or long-press) the message, then choose Report.')}
          >
            Report a message
          </button>
        </div>
        <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 8 }}>
          {d.type === 'DIRECT'
            ? 'Reports go to the admin.'
            : `${d.type === 'GROUP' ? 'The owner' : 'Teachers'} can mute a member in this group. Reports go to the ${d.type === 'GROUP' ? 'owner' : 'teachers'} and the admin.`}
        </p>
      </div>
      <MessageMenu
        at={muteMenu}
        onClose={() => setMuteMenu(null)}
        items={[
          ...(d.mutedUntil
            ? [{ label: 'Turn notifications back on', onClick: () => muteNotify.mutate('off') }]
            : []),
          { label: 'Mute for 1 hour', onClick: () => muteNotify.mutate('1h') },
          { label: 'Mute for 8 hours', onClick: () => muteNotify.mutate('8h') },
          { label: 'Mute for 1 week', onClick: () => muteNotify.mutate('1w') },
          { label: 'Mute until I turn it on', onClick: () => muteNotify.mutate('forever') },
        ]}
      />
    </>
  );
}

/** Chat.html — every role. `/chat` (list) and `/chat/:id` (thread). */
export function ChatPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [newOpen, setNewOpen] = useState(false);
  const detail = useConversation(id);
  useEffect(() => {
    if (detail.error && (detail.error as { status?: number }).status === 404)
      navigate('/chat', { replace: true });
  }, [detail.error, navigate]);

  return (
    // Same page frame as every other screen: page header, then cards (list · conversation · details)
    // that fill the rest of the screen height. On phones one pane shows at a time (nw.css).
    <div className={`chat-shell${id ? ' has-thread' : ''}`}>
      <div className="chat-head">
        <PageHeader
          highlight="Chat"
          subtitle="Section groups, direct messages and your groups in one place."
          actions={
            <button type="button" className="btn btn-p" onClick={() => setNewOpen(true)}>
              + New chat
            </button>
          }
        />
      </div>
      <div className="chat-panes">
        <ConversationList activeId={id} />
        {id ? (
          detail.isLoading ? (
            <div style={{ flex: 1, display: 'grid', placeItems: 'center' }}>
              <Spinner />
            </div>
          ) : detail.data ? (
            <Thread key={id} d={detail.data} />
          ) : (
            <div style={{ flex: 1, padding: 24 }}>
              <ErrorBox error={detail.error} onRetry={() => void detail.refetch()} />
            </div>
          )
        ) : (
          <div
            className="card chat-empty"
            style={{
              flex: 1,
              display: 'grid',
              placeItems: 'center',
              padding: 24,
              textAlign: 'center',
            }}
          >
            <div>
              <div className="disp" style={{ fontSize: '1.75rem', fontWeight: 600 }}>
                Pick a chat
              </div>
              <p className="muted" style={{ marginTop: 6 }}>
                Your section chat is always here. Start a direct chat or a group with “+ New”.
              </p>
            </div>
          </div>
        )}
        {id && detail.data && (
          <section
            className="card chat-details"
            aria-label="Chat details"
            style={{
              width: 280,
              flex: 'none',
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
              overflowY: 'auto',
            }}
          >
            <Details d={detail.data} />
          </section>
        )}
      </div>
      <NewChatDialog open={newOpen} onClose={() => setNewOpen(false)} />
    </div>
  );
}

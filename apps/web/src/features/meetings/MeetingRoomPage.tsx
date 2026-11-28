import type {
  CanvasHostOpen,
  CanvasMode,
  ChatMessage,
  JoinTokenResponse,
  MeetingPerson,
  MeetingSummary,
  PresencePrompt,
} from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { Track } from 'livekit-client';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { roleHome, useMe } from '../../app/auth';
import { WaveMark } from '../../components/Logo';
import { Dialog, useOverlay } from '../../components/overlay';
import { ErrorBox, initials, Spinner } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { emitAck, getSocket } from '../../lib/socket';
import { useChatEngineLifecycle, useEngine } from '../chat/chatApi';
import { CanvasActivityPage } from '../canvas/CanvasActivityPage';
import { MeetingAttendancePage } from './MeetingAttendancePage';
import { PresenceCheckModal } from './PresenceCheckModal';
import { TakeAttendanceDialog } from './TakeAttendanceDialog';
import { HostCanvas, StudentCanvas } from '../canvas/CanvasViews';
import { chatEngine } from '../chat/chatEngine';
import { CANVAS_MODE_LABEL, fetchJoinToken, hhmm, usePeople } from './meetingsApi';
import { disconnectMessage, isExpectedDisconnect } from './mediaErrors';
import { ParticipantView, useLiveRoom } from './useLiveRoom';
import { Ctl, RoomIcon } from './RoomIcons';
import { SheetButton, SheetClose, useRoomSheet } from './roomSheet';
import { PHONE_QUERY, useMediaQuery } from '../../lib/useMediaQuery';

type Hands = Map<string, string>; // userId → name ('' until the name is known)

/** meeting:join retries: 1 s, 2 s, 4 s … capped; the person is told after a few failures. */
const JOIN_RETRY_MS = 1000;
const JOIN_RETRY_MAX_MS = 15_000;
const JOIN_TRIES_BEFORE_ERROR = 3;
const JOIN_MAX_TRIES = 8;
/** Host off the board and back on within this long = switching host views, not a new invite. */
const HOST_VIEW_SWITCH_MS = 3000;
/** LiveKit is reconnecting by itself: the meeting socket (chat, hands) stays joined meanwhile. */
const inRoom = (status: string) => status === 'connected' || status === 'reconnecting';
/** Which screen of the room is showing; the LiveKit connection stays up across all three. */
export type RoomView = 'room' | 'canvas' | 'activity' | 'attendance';

function TrackVideo({ track, contain = false }: { track: Track; contain?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => void track.detach(el);
  }, [track]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      style={
        contain
          ? { width: '100%', height: '100%', objectFit: 'contain', background: '#15161c' }
          : undefined
      }
    />
  );
}

function Tile({ p, label, self }: { p: ParticipantView; label: string; self?: boolean }) {
  return (
    <div
      className={`tile${p.speaking ? ' speak' : ''}`}
      aria-label={`${label}${p.micOn ? '' : ', muted'}`}
    >
      {p.camera ? (
        <TrackVideo track={p.camera} />
      ) : (
        <span
          className="av"
          style={self ? { background: 'var(--lime)', color: 'var(--ink)' } : undefined}
        >
          {initials(p.name)}
        </span>
      )}
      <span className="nm">
        {label}
        {!p.micOn && ' · 🔇'}
      </span>
    </div>
  );
}

function useElapsed(startedAt: string | null) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (!startedAt) return '0:00';
  const s = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
    : `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** Full-screen notice (waiting / ended / removed / not reachable). */
function Notice({
  title,
  children,
  action,
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 20,
        background: 'var(--paper)',
      }}
    >
      <div
        className="dlg"
        style={{ maxWidth: 460, width: '100%', padding: 28, textAlign: 'center' }}
      >
        <h2 style={{ fontSize: 'var(--fs-section-title)', fontWeight: 600 }}>{title}</h2>
        {children && (
          <div className="muted" style={{ marginTop: 8 }}>
            {children}
          </div>
        )}
        {action && <div style={{ marginTop: 18 }}>{action}</div>}
      </div>
    </div>
  );
}

function MeetingChat({ chatId }: { chatId: string }) {
  const me = useMe();
  const engine = useEngine();
  const thread = engine.threads[chatId];
  const pending = engine.pending.filter(
    (p) =>
      p.conversationId === chatId && !thread?.messages.some((m) => m.clientMsgId === p.clientMsgId),
  );
  const [draft, setDraft] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!thread?.loaded) void chatEngine.load(chatId);
  }, [chatId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
    chatEngine.markRead(chatId);
  }, [thread?.messages.length, pending.length, chatId]);
  const { toast } = useOverlay();
  const input = useRef<HTMLInputElement>(null);
  const [queuing, setQueuing] = useState(false);
  const body = draft.trim();
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!body || queuing) return;
    setQueuing(true);
    try {
      // Clear the box only once the message is queued, so nothing typed is lost.
      if (await chatEngine.send({ conversationId: chatId, body })) setDraft('');
      else toast('Chat is still connecting. Try again in a moment.', 'bad');
    } catch {
      toast('Could not send the message. Try again.', 'bad');
    } finally {
      setQueuing(false);
      input.current?.focus();
    }
  };
  const rows: (
    | ChatMessage
    | { pending: true; id: string; body: string; failed: boolean; error?: string }
  )[] = [
    ...(thread?.messages ?? []),
    ...pending.map((p) => ({
      pending: true as const,
      id: p.clientMsgId,
      body: p.body ?? '',
      failed: p.status === 'failed',
      error: p.error,
    })),
  ];
  return (
    <>
      <div
        ref={box}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          fontSize: '0.875rem',
        }}
        aria-live="polite"
      >
        {rows.length === 0 && (
          <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
            No messages yet. Questions here stay with the class recap.
          </p>
        )}
        {rows.map((m) =>
          'pending' in m ? (
            <div key={m.id} style={m.failed ? undefined : { opacity: 0.6 }}>
              <strong>You</strong>{' '}
              {m.failed ? (
                <span
                  className="mono"
                  style={{ fontSize: 'var(--fs-2xs)', color: 'var(--danger)' }}
                  title={m.error}
                >
                  not sent
                </span>
              ) : (
                <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                  sending…
                </span>
              )}
              <div style={{ overflowWrap: 'anywhere' }}>{m.body}</div>
              {m.failed && (
                <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                  {m.error && (
                    <span className="muted" style={{ fontSize: 'var(--fs-xs)', flexBasis: '100%' }}>
                      {m.error}
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn btn-g btn-xs"
                    onClick={() => void chatEngine.retry(m.id)}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    className="btn btn-g btn-xs"
                    onClick={() => void chatEngine.discard(m.id)}
                  >
                    Discard
                  </button>
                </div>
              )}
            </div>
          ) : m.type === 'SYSTEM' ? (
            <div key={m.id} className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
              {m.body}
            </div>
          ) : (
            <div key={m.id}>
              <strong>{m.sender?.id === me.id ? 'You' : m.sender?.name}</strong>{' '}
              <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                {hhmm(m.createdAt)}
              </span>
              <div style={{ overflowWrap: 'anywhere' }}>
                {m.removed ? <em className="muted">Message removed</em> : m.body}
              </div>
            </div>
          ),
        )}
      </div>
      <form
        onSubmit={(e) => void send(e)}
        style={{
          display: 'flex',
          gap: 8,
          padding: '10px 14px',
          borderTop: '1px solid var(--line)',
        }}
      >
        <input
          ref={input}
          value={draft}
          maxLength={4000}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message everyone"
          aria-label="Meeting chat"
          enterKeyHint="send"
          style={{
            flex: 1,
            minWidth: 0,
            height: 40,
            borderRadius: 12,
            border: '2px solid var(--ink)',
            padding: '0 12px',
            font: 'inherit',
            fontSize: '0.875rem',
          }}
        />
        <button
          type="submit"
          className="btn btn-p"
          disabled={!body || queuing}
          aria-label="Send message"
          title="Send"
          style={{ height: 40, flex: 'none', padding: '0 12px' }}
        >
          <RoomIcon name="send" />
          <span>Send</span>
        </button>
      </form>
    </>
  );
}

const tabStyle = (on: boolean) => ({
  cursor: 'pointer',
  borderRadius: 10,
  padding: '6px 12px',
  font: '700 var(--fs-xs) var(--font-mono)',
  color: 'var(--ink)',
  border: `2px solid ${on ? 'var(--ink)' : 'transparent'}`,
  background: on ? 'var(--lime)' : 'transparent',
});
const offStyle = { background: 'var(--ink)', color: 'var(--lime)' };

function Stage({
  sharer,
  host,
  title,
  isHost,
}: {
  sharer: ParticipantView | undefined;
  host: string;
  title: string;
  isHost: boolean;
}) {
  return (
    <div
      className="room-stage"
      style={{
        flex: 1,
        minHeight: 0,
        border: '2px solid var(--ink)',
        borderRadius: 18,
        background: 'var(--surface)',
        boxShadow: '4px 4px 0 var(--ink)',
        position: 'relative',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {sharer?.screen ? (
        <>
          <div
            className="mono"
            style={{
              position: 'absolute',
              top: 10,
              left: 12,
              zIndex: 1,
              fontSize: 'var(--fs-2xs)',
              fontWeight: 700,
              background: 'var(--ink)',
              color: 'var(--lime)',
              borderRadius: 8,
              padding: '3px 8px',
            }}
          >
            {sharer.isLocal ? 'You are' : `${sharer.name} is`} sharing screen
          </div>
          <TrackVideo track={sharer.screen} contain />
        </>
      ) : (
        <div
          style={{
            flex: 1,
            display: 'grid',
            placeItems: 'center',
            // Smaller padding and title on phones so a long meeting name wraps inside the stage.
            padding: 'clamp(16px, 4vw, 40px)',
            textAlign: 'center',
          }}
        >
          <div style={{ minWidth: 0, maxWidth: '100%' }}>
            <div className="label">Shared screen</div>
            <div className="disp" style={{ fontSize: 'clamp(1.25rem, 5vw, 2rem)', fontWeight: 600, marginTop: 8, overflowWrap: 'anywhere' }}>
              {title}
            </div>
            <p className="muted" style={{ marginTop: 8 }}>
              {isHost
                ? 'Share your screen to show slides here.'
                : `${host} is not sharing a screen right now.`}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function PeoplePanel({
  meetingId,
  live,
  hands,
  micLocked,
}: {
  meetingId: string;
  live: ParticipantView[];
  hands: Hands;
  micLocked: boolean;
}) {
  const { toast, confirm } = useOverlay();
  const qc = useQueryClient();
  const people = usePeople(meetingId, true);
  const act = useMutation({
    mutationFn: ({ path }: { path: string }) =>
      api(`/meetings/${meetingId}/${path}`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['meeting-people', meetingId] }),
    onError: (e) => toast((e as Error).message, 'bad'),
  });
  const onlineIds = new Set(live.map((p) => p.identity));
  const liveById = new Map(live.map((p) => [p.identity, p]));
  const rows: MeetingPerson[] = (people.data ?? []).filter(
    (p) => !p.isHost && (onlineIds.has(p.userId) || p.online),
  );
  // People LiveKit shows before the presence webhook lands (or when webhooks are delayed).
  for (const p of live)
    if (!p.isLocal && !rows.some((r) => r.userId === p.identity) && p.role !== 'host')
      rows.push({
        userId: p.identity,
        name: p.name,
        inRoster: p.role === 'participant',
        meta: null,
        firstJoinAt: null,
        reconnected: false,
        online: true,
        handUp: false,
        micAllowed: !micLocked,
        isHost: false,
      });
  const roster = rows.filter((r) => r.inRoster);
  const guests = rows.filter((r) => !r.inRoster);
  // After a (re)join the socket knows who has a hand up but not their names: take them from the
  // roster query or from the call itself.
  const handList = [...hands.entries()].map(
    ([id, name]) =>
      [
        id,
        name ||
          people.data?.find((p) => p.userId === id)?.name ||
          liveById.get(id)?.name ||
          'Someone',
      ] as const,
  );
  const metaOf = (p: MeetingPerson) => {
    const lp = liveById.get(p.userId);
    const parts = [
      p.firstJoinAt ? `joined ${hhmm(p.firstJoinAt)}` : 'joined now',
      p.reconnected ? 'reconnected' : null,
      lp && !lp.micOn ? 'mic off' : null,
      !p.micAllowed ? 'mic locked' : null,
    ];
    return parts.filter(Boolean).join(' · ');
  };
  const row = (p: MeetingPerson, guest = false) => (
    <div
      key={p.userId}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 0',
        borderBottom: '1px solid rgba(21,22,28,.08)',
        fontSize: '0.875rem',
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontWeight: 600,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {p.name}
        </div>
        <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
          {guest ? `${p.meta ? `${p.meta} · ` : ''}guest` : metaOf(p)}
        </div>
      </div>
      {liveById.get(p.userId)?.micOn ? (
        <button
          type="button"
          className="btn btn-g btn-sm"
          disabled={act.isPending}
          onClick={() => act.mutate({ path: `participants/${p.userId}/mute` })}
        >
          Mute
        </button>
      ) : !p.micAllowed ? (
        <button
          type="button"
          className="btn btn-g btn-sm"
          disabled={act.isPending}
          onClick={() => act.mutate({ path: `participants/${p.userId}/allow-mic` })}
        >
          Allow mic
        </button>
      ) : null}
      <button
        type="button"
        className="btn btn-g btn-sm"
        aria-label={`Remove ${p.name}`}
        onClick={async () => {
          if (
            await confirm({
              title: `Remove ${p.name} from the class?`,
              body: 'They cannot rejoin this meeting. This is logged.',
              confirmLabel: 'Remove',
              danger: true,
            })
          )
            act.mutate({ path: `participants/${p.userId}/remove` });
        }}
      >
        Remove
      </button>
    </div>
  );
  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '8px 14px' }}>
      <div
        style={{
          borderRadius: 12,
          border: '1px solid var(--line)',
          background: '#f4f2ea',
          padding: '8px 12px',
          fontSize: 'var(--fs-xs)',
          marginBottom: 8,
        }}
      >
        Everyone here signed in with GEHU. Names come from the roster, not the screen.
      </div>
      {handList.length > 0 && (
        <>
          <div className="label" style={{ margin: '8px 0' }}>
            Hands up · {handList.length}
          </div>
          {handList.map(([id, name]) => (
            <div
              key={id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 0',
                fontSize: '0.875rem',
              }}
            >
              <span style={{ fontWeight: 600, flex: 1 }}>{name} ✋</span>
              <button
                type="button"
                className="btn btn-g btn-sm"
                disabled={act.isPending}
                onClick={() => act.mutate({ path: `participants/${id}/allow-mic` })}
              >
                Allow mic
              </button>
            </div>
          ))}
        </>
      )}
      <div className="label" style={{ margin: '12px 0 8px' }}>
        In the class
      </div>
      {roster.length === 0 ? (
        <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
          Nobody from the roster has joined yet.
        </p>
      ) : (
        roster.map((p) => row(p))
      )}
      {guests.length > 0 && (
        <>
          <div className="label" style={{ margin: '14px 0 8px' }}>
            Not in roster · not counted
          </div>
          {guests.map((p) => row(p, true))}
        </>
      )}
    </div>
  );
}

function useMeetingSocket(
  meetingId: string,
  enabled: boolean,
  onEnded: (reason: string) => void,
  initialMode: CanvasMode,
) {
  const [hands, setHands] = useState<Hands>(new Map());
  const [canvasMode, setCanvasMode] = useState<CanvasMode>(initialMode);
  const [micLocked, setMicLocked] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [presence, setPresence] = useState<PresencePrompt | null>(null);
  // The host is on the shared canvas: students in the video view are asked to open it
  // (null = no prompt; the string is the host's name, '' when only "on/off" is known).
  const [canvasInvite, setCanvasInvite] = useState<string | null>(null);
  // The join kept failing: chat, hands and "class ended" are not arriving. Shown to the person.
  const [joinFailed, setJoinFailed] = useState(false);
  const retryJoin = useRef<() => void>(() => undefined);
  // The "open the canvas" prompt: whether this person closed it, and when the host last left the
  // board (see onHostCanvas).
  const invite = useRef({ dismissed: false, closedAt: 0 });
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const dismissCanvasInvite = useCallback(() => {
    invite.current.dismissed = true;
    setCanvasInvite(null);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const s = getSocket();
    let alive = true;
    let tries = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const join = () => {
      clearTimeout(retry);
      void emitAck<{
        chatId: string | null;
        hands: string[];
        micLocked: boolean;
        presence?: PresencePrompt | null;
        hostOnCanvas?: boolean;
      }>(Ev.meetingJoin, { meetingId })
        .then((st) => {
          if (!alive) return;
          tries = 0;
          setJoinFailed(false);
          setChatId(st.chatId);
          // Joined (or reconnected) while the host is already on the board.
          // A re-join after a network blip does not ask again someone who already said no.
          setCanvasInvite((cur) =>
            st.hostOnCanvas ? (cur ?? (invite.current.dismissed ? null : '')) : null,
          );
          // A check that started while we were away (reload, reconnect) still waits for us.
          if (st.presence && !st.presence.answered) setPresence(st.presence);
          setMicLocked(st.micLocked);
          // The ack has ids only; '' = name not known yet, the people panel looks it up.
          setHands((prev) => new Map(st.hands.map((id) => [id, prev.get(id) ?? ''])));
          void qc.invalidateQueries({ queryKey: ['meeting-people', meetingId] });
        })
        .catch(() => {
          // One lost ack used to leave the room without chat, hands or the "ended" event for
          // good. While the socket is down the 'connect' handler joins again by itself.
          if (!alive || !s.connected) return;
          tries++;
          if (tries === JOIN_TRIES_BEFORE_ERROR) {
            setJoinFailed(true);
            toast('Chat and raised hands are not connecting. Still trying…', 'bad');
          }
          if (tries < JOIN_MAX_TRIES)
            retry = setTimeout(join, Math.min(JOIN_RETRY_MS * 2 ** (tries - 1), JOIN_RETRY_MAX_MS));
        });
    };
    retryJoin.current = () => {
      tries = 0;
      setJoinFailed(false);
      join();
    };
    const onConnect = () => {
      tries = 0;
      join();
    };
    const onHand = (p: { meetingId: string; userId: string; name: string; up: boolean }) => {
      if (p.meetingId !== meetingId) return;
      setHands((prev) => {
        const n = new Map(prev);
        if (p.up) n.set(p.userId, p.name);
        else n.delete(p.userId);
        return n;
      });
    };
    const onState = (p: { meetingId: string; micLocked?: boolean; people?: boolean }) => {
      if (p.meetingId !== meetingId) return;
      if (p.micLocked !== undefined) setMicLocked(p.micLocked);
      if (p.people) void qc.invalidateQueries({ queryKey: ['meeting-people', meetingId] });
    };
    const onEnd = (p: { meetingId: string; reason: string }) =>
      p.meetingId === meetingId && onEnded(p.reason);
    const onMode = (p: { meetingId: string; mode: CanvasMode }) =>
      p.meetingId === meetingId && setCanvasMode(p.mode);
    const onPrompt = (p: PresencePrompt) => p.meetingId === meetingId && setPresence(p);
    const onHostCanvas = (p: CanvasHostOpen) => {
      if (p.meetingId !== meetingId) return;
      const inv = invite.current;
      if (!p.open) {
        inv.closedAt = Date.now();
        return setCanvasInvite(null);
      }
      // The host moving between the canvas and its activity page leaves and re-joins the board
      // within a moment. That is not a new invitation: do not ask again someone who said no.
      if (inv.dismissed && Date.now() - inv.closedAt < HOST_VIEW_SWITCH_MS) return;
      inv.dismissed = false;
      setCanvasInvite(p.hostName ?? '');
    };
    join();
    s.on('connect', onConnect);
    s.on(Ev.canvasHostOpen, onHostCanvas);
    s.on(Ev.meetingPresenceCheck, onPrompt);
    s.on(Ev.canvasMode, onMode);
    s.on(Ev.meetingHand, onHand);
    s.on(Ev.meetingState, onState);
    s.on(Ev.meetingEnded, onEnd);
    return () => {
      alive = false;
      clearTimeout(retry);
      retryJoin.current = () => undefined;
      s.off('connect', onConnect);
      s.off(Ev.canvasHostOpen, onHostCanvas);
      s.off(Ev.meetingPresenceCheck, onPrompt);
      s.off(Ev.canvasMode, onMode);
      s.off(Ev.meetingHand, onHand);
      s.off(Ev.meetingState, onState);
      s.off(Ev.meetingEnded, onEnd);
      void emitAck(Ev.meetingLeave, { meetingId }).catch(() => undefined);
    };
  }, [meetingId, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    hands,
    micLocked,
    chatId,
    canvasMode,
    presence,
    dismissPresence: () => setPresence(null),
    canvasInvite,
    dismissCanvasInvite,
    joinFailed,
    retryJoin: () => retryJoin.current(),
  };
}

/** The chat panel while the meeting socket has not joined yet (or cannot). */
function ChatConnecting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (!failed) return <Spinner />;
  return (
    <div role="alert" style={{ padding: 14, fontSize: 'var(--fs-sm)' }}>
      <p className="muted">
        Chat is not connecting. The call keeps running; raised hands and chat come back when this
        works again.
      </p>
      <button type="button" className="btn btn-g btn-sm" style={{ marginTop: 10 }} onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

function RoomHeader({
  m,
  meta,
  right,
  back,
}: {
  m: MeetingSummary;
  meta: string;
  right: ReactNode;
  back: string | null;
}) {
  return (
    <header
      className="room-head"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 12,
        padding: '12px 20px',
        background: 'var(--surface)',
        borderBottom: '2px solid var(--ink)',
      }}
    >
      {back ? (
        <Link to={back} aria-label="Back to meetings (the class keeps going)">
          <WaveMark size={30} />
        </Link>
      ) : (
        <WaveMark size={30} />
      )}
      {/* flex-basis keeps the title beside the logo; the actions wrap below it on phones */}
      <div style={{ flex: '1 1 200px', minWidth: 0 }}>
        <div
          style={{
            fontWeight: 700,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={m.title}
        >
          {m.title}
        </div>
        <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
          {meta}
        </div>
      </div>
      {/* One flex item for all actions: they wrap as a group and stay right-aligned. Passed loose
          (a fragment), each action was its own item and a lone wrapped one landed on the left. */}
      <div
        className="room-head-actions"
        style={{
          marginLeft: 'auto',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 8,
          minWidth: 0,
        }}
      >
        {right}
      </div>
    </header>
  );
}

function HostRoom({
  t,
  room,
  view,
  go,
}: {
  t: JoinTokenResponse;
  room: ReturnType<typeof useLiveRoom>;
  view: RoomView;
  go: (v: RoomView) => void;
}) {
  const m = t.meeting;
  const navigate = useNavigate();
  const { toast, confirm } = useOverlay();
  const [tab, setTab] = useState<'people' | 'chat'>('people');
  const [taking, setTaking] = useState(false);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const sheet = useRoomSheet(isPhone);
  const engine = useEngine();
  const sock = useMeetingSocket(
    m.id,
    inRoom(room.status),
    () => navigate('/faculty/meetings'),
    m.canvasMode,
  );
  const clock = useElapsed(m.startedAt);
  const me = room.participants.find((p) => p.isLocal);
  const others = room.participants.filter((p) => !p.isLocal);
  const sharer = room.participants.find((p) => p.screen);
  const visible = [...others]
    .sort(
      (a, b) => Number(!!b.camera) - Number(!!a.camera) || Number(b.speaking) - Number(a.speaking),
    )
    .slice(0, 4);
  const overflow = others.length - visible.length;
  const chatCount = sock.chatId
    ? (engine.threads[sock.chatId]?.messages.filter((x) => x.type !== 'SYSTEM').length ?? 0)
    : 0;
  // useLiveRoom turns media failures into the reason and the fix (blocked, busy, missing…).
  const run = (fn: () => Promise<unknown>) => void fn().catch((e: Error) => toast(e.message, 'bad'));
  const mics = useMutation({
    mutationFn: (lock: boolean) =>
      api(`/meetings/${m.id}/mics`, { method: 'POST', body: { lock } }),
    onError: (e) => toast((e as Error).message, 'bad'),
  });
  const end = useMutation({
    mutationFn: () => api(`/meetings/${m.id}/end`, { method: 'POST' }),
    onSuccess: () => navigate('/faculty/meetings'),
    onError: (e) => toast((e as Error).message, 'bad'),
  });

  return (
    <>
      {view === 'canvas' ? (
        <HostCanvas
          m={{ ...m, canvasMode: sock.canvasMode }}
          onVideo={() => go('room')}
          onActivity={() => go('activity')}
        />
      ) : view === 'activity' ? (
        <CanvasActivityPage m={m} onBack={() => go('canvas')} />
      ) : view === 'attendance' ? (
        <MeetingAttendancePage
          meetingId={m.id}
          onBack={() => go('room')}
          backLabel="Back to meeting"
        />
      ) : (
        <div
          style={{
            height: '100vh',
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--paper)',
          }}
        >
          <RoomHeader
            m={m}
            back="/faculty/meetings"
            meta={`${m.accessLabel}${m.access === 'SECTION' ? ' only' : ''} · you are host`}
            right={
              <>
                <span
                  className="mono"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 'var(--fs-xs)',
                    fontWeight: 700,
                    border: '2px solid var(--ink)',
                    borderRadius: 10,
                    padding: '4px 10px',
                  }}
                >
                  <span className="dot red" />
                  {clock}
                </span>
                <div
                  style={{
                    display: 'inline-flex',
                    border: '2px solid var(--ink)',
                    borderRadius: 12,
                    background: '#fff',
                    padding: 2,
                  }}
                >
                  <span
                    className="mono"
                    style={{
                      height: 32,
                      display: 'inline-flex',
                      alignItems: 'center',
                      borderRadius: 8,
                      padding: '0 14px',
                      fontSize: 'var(--fs-xs)',
                      fontWeight: 700,
                      background: 'var(--ink)',
                      color: 'var(--lime)',
                    }}
                  >
                    Video
                  </span>
                  <button
                    type="button"
                    className="mono"
                    onClick={() => go('canvas')}
                    style={{
                      height: 32,
                      display: 'inline-flex',
                      alignItems: 'center',
                      borderRadius: 8,
                      padding: '0 14px',
                      fontSize: 'var(--fs-xs)',
                      fontWeight: 700,
                      border: 0,
                      background: 'transparent',
                      color: 'var(--ink)',
                      cursor: 'pointer',
                    }}
                  >
                    Canvas
                  </button>
                </div>
                {isPhone && (
                  <SheetButton
                    sheet={sheet}
                    icon="people"
                    label={`People and chat · ${others.length} in the class`}
                    badge={sock.hands.size}
                  />
                )}
              </>
            }
          />
          {room.status === 'reconnecting' && (
            <div
              role="status"
              style={{
                background: '#fff5dc',
                color: 'var(--warn)',
                padding: '6px 20px',
                fontSize: 'var(--fs-sm)',
                fontWeight: 600,
              }}
            >
              Reconnecting to the class…
            </div>
          )}
          {!room.canPlayAudio && (
            <button
              type="button"
              className="btn btn-m"
              style={{ margin: '8px auto 0' }}
              onClick={() => void room.startAudio()}
            >
              Click to turn on class audio
            </button>
          )}
          <div className="room-body" style={{ flex: 1, minHeight: 0, display: 'flex' }}>
            <section
              style={{
                flex: 1,
                minWidth: 0,
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
              }}
            >
              <Stage sharer={sharer} host={m.host.name} title={m.title} isHost />
              <div
                className="room-tiles"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
                  gap: 10,
                }}
              >
                {me && <Tile p={me} label="You · host" self />}
                {visible.map((p) => (
                  <Tile
                    key={p.identity}
                    p={p}
                    label={
                      p.name.length > 14
                        ? `${p.name.split(' ')[0]} ${p.name.split(' ').at(-1)?.[0] ?? ''}.`
                        : p.name
                    }
                  />
                ))}
                {overflow > 0 && (
                  <div className="tile" style={{ background: '#3f3e39' }}>
                    <span
                      className="mono"
                      style={{ fontSize: '1.125rem', fontWeight: 700, color: 'var(--lime)' }}
                    >
                      +{overflow}
                    </span>
                    <span className="nm">cameras off</span>
                  </div>
                )}
              </div>
            </section>
            <aside
              className="room-side room-sheet"
              aria-label="People and chat"
              {...sheet.sheetProps}
              style={{
                width: 320,
                flex: 'none',
                borderLeft: '2px solid var(--ink)',
                background: 'var(--surface)',
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
              }}
            >
              <div
                className="room-sheet-head"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '12px 14px',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                <div role="tablist" style={{ display: 'flex', gap: 6 }}>
                <button
                  ref={tab === 'people' ? sheet.firstRef : undefined}
                  type="button"
                  role="tab"
                  aria-selected={tab === 'people'}
                  style={tabStyle(tab === 'people')}
                  onClick={() => setTab('people')}
                >
                  People · {others.length}
                </button>
                <button
                  type="button"
                  role="tab"
                  ref={tab === 'chat' ? sheet.firstRef : undefined}
                  aria-selected={tab === 'chat'}
                  style={tabStyle(tab === 'chat')}
                  onClick={() => setTab('chat')}
                >
                  Chat · {chatCount}
                </button>
                </div>
                {isPhone && <SheetClose onClose={sheet.close} />}
              </div>
              {tab === 'people' ? (
                <PeoplePanel
                  meetingId={m.id}
                  live={room.participants}
                  hands={sock.hands}
                  micLocked={sock.micLocked}
                />
              ) : sock.chatId ? (
                <MeetingChat chatId={sock.chatId} />
              ) : (
                <ChatConnecting failed={sock.joinFailed} onRetry={sock.retryJoin} />
              )}
            </aside>
          </div>
          <footer
            className="room-controls"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              padding: '12px 20px',
              background: 'var(--surface)',
              borderTop: '2px solid var(--ink)',
            }}
          >
            <button
              type="button"
              className="btn btn-g"
              style={me?.micOn ? undefined : offStyle}
              title={me?.micOn ? 'Mic on' : 'Mic off'}
              onClick={() => run(() => room.setMic(!me?.micOn))}
            >
              <Ctl icon={me?.micOn ? 'mic' : 'micOff'} label={me?.micOn ? 'Mic on' : 'Mic off'} />
            </button>
            <button
              type="button"
              className="btn btn-g"
              style={me?.camOn ? undefined : offStyle}
              title={me?.camOn ? 'Camera on' : 'Camera off'}
              onClick={() => run(() => room.setCamera(!me?.camOn))}
            >
              <Ctl
                icon={me?.camOn ? 'cam' : 'camOff'}
                label={me?.camOn ? 'Camera on' : 'Camera off'}
              />
            </button>
            <button
              type="button"
              className="btn btn-g"
              style={me?.screen ? offStyle : undefined}
              title={me?.screen ? 'Stop sharing' : 'Share screen'}
              onClick={() => run(() => room.setScreen(!me?.screen))}
            >
              <Ctl
                icon={me?.screen ? 'screenOff' : 'screen'}
                label={me?.screen ? 'Stop sharing' : 'Share screen'}
              />
            </button>
            <button
              type="button"
              className="btn btn-g"
              title="Open canvas"
              onClick={() => go('canvas')}
            >
              <Ctl icon="canvas" label="Open canvas" />
            </button>
            <button
              type="button"
              className="btn btn-g"
              disabled={mics.isPending}
              title={sock.micLocked ? 'Unlock mics' : 'Mute all'}
              onClick={() => mics.mutate(!sock.micLocked)}
            >
              <Ctl
                icon={sock.micLocked ? 'unmuteAll' : 'muteAll'}
                label={sock.micLocked ? 'Unlock mics' : 'Mute all'}
              />
            </button>
            <button
              type="button"
              className="btn btn-m"
              disabled={m.access !== 'SECTION'}
              title={
                m.access !== 'SECTION'
                  ? 'Attendance works for classes for one section.'
                  : 'Take attendance'
              }
              onClick={() => setTaking(true)}
            >
              <Ctl icon="attendance" label="Take attendance" />
            </button>
            <button
              type="button"
              className="btn btn-d"
              disabled={end.isPending}
              title="End for all"
              onClick={async () => {
                if (
                  await confirm({
                    title: 'End the class for everyone?',
                    body: 'Everyone leaves the call. The meeting moves to “Ended”.',
                    confirmLabel: 'End for all',
                    danger: true,
                  })
                )
                  end.mutate();
              }}
            >
              <Ctl icon="endCall" label="End for all" />
            </button>
          </footer>
        </div>
      )}
      {view !== 'room' && !room.canPlayAudio && (
        <AudioPrompt onClick={() => void room.startAudio()} />
      )}
      <TakeAttendanceDialog
        m={m}
        open={taking}
        onClose={() => setTaking(false)}
        onReview={() => {
          setTaking(false);
          go('attendance');
        }}
      />
    </>
  );
}

function StudentRoom({
  t,
  room,
  onEnded,
  view,
  go,
}: {
  t: JoinTokenResponse;
  room: ReturnType<typeof useLiveRoom>;
  onEnded: (r: string) => void;
  view: RoomView;
  go: (v: RoomView) => void;
}) {
  const m = t.meeting;
  const me = useMe();
  const navigate = useNavigate();
  const { toast } = useOverlay();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const sheet = useRoomSheet(isPhone);
  const { open: chatOpen, setOpen: setChatOpen } = sheet;
  const sock = useMeetingSocket(m.id, inRoom(room.status), onEnded, m.canvasMode);
  const [joinedAt] = useState(() => new Date().toISOString());
  const self = room.participants.find((p) => p.isLocal);
  const sharer = room.participants.find((p) => p.screen);
  const others = room.participants
    .filter((p) => !p.isLocal)
    .sort(
      (a, b) =>
        Number(b.role === 'host') - Number(a.role === 'host') ||
        Number(!!b.camera) - Number(!!a.camera),
    );
  const handUp = sock.hands.has(me.id);
  const { dismissCanvasInvite } = sock;
  // Already on the canvas: the prompt has done its job (it must not pop up on the way back).
  useEffect(() => {
    if (view !== 'room') dismissCanvasInvite();
  }, [view, dismissCanvasInvite]);
  // useLiveRoom turns media failures into the reason and the fix (blocked, busy, missing…).
  const run = (fn: () => Promise<unknown>) => void fn().catch((e: Error) => toast(e.message, 'bad'));
  const hand = () =>
    void emitAck(Ev.meetingHand, { meetingId: m.id, up: !handUp }).catch((e: Error) =>
      toast(e.message, 'bad'),
    );

  return (
    <>
      {sock.presence && (
        <PresenceCheckModal
          key={sock.presence.checkId}
          prompt={sock.presence}
          onClose={sock.dismissPresence}
        />
      )}
      <Dialog
        open={view === 'room' && sock.canvasInvite !== null && !sock.presence}
        onClose={sock.dismissCanvasInvite}
        title="The shared canvas is open"
        width={420}
      >
        <p style={{ fontSize: '0.9375rem', marginBottom: 18 }}>
          {sock.canvasInvite || m.host.name} opened the canvas. Open it to follow along — the
          call keeps running and you can switch back to video at any time.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-g" onClick={sock.dismissCanvasInvite}>
            Stay on video
          </button>
          <button
            type="button"
            className="btn btn-p"
            onClick={() => {
              sock.dismissCanvasInvite();
              go('canvas');
            }}
          >
            Open canvas
          </button>
        </div>
      </Dialog>
      {view !== 'room' ? (
        <StudentCanvas m={{ ...m, canvasMode: sock.canvasMode }} onVideo={() => go('room')} />
      ) : (
        <div
          style={{
            height: '100vh',
            display: 'flex',
            flexDirection: 'column',
            background: 'var(--paper)',
          }}
        >
          <RoomHeader
            m={m}
            back={null}
            meta={`${m.host.name} · ${m.accessLabel} · you joined ${hhmm(joinedAt)}`}
            right={
              <>
                <span
                  className="mono"
                  style={{
                    fontSize: 'var(--fs-xs)',
                    fontWeight: 700,
                    border: '2px solid var(--ink)',
                    borderRadius: 10,
                    padding: '4px 10px',
                  }}
                >
                  canvas: {CANVAS_MODE_LABEL[sock.canvasMode]}
                </span>
                {isPhone && <SheetButton sheet={sheet} icon="chat" label="Class chat" />}
              </>
            }
          />
          {room.status === 'reconnecting' && (
            <div
              role="status"
              style={{
                background: '#fff5dc',
                color: 'var(--warn)',
                padding: '6px 20px',
                fontSize: 'var(--fs-sm)',
                fontWeight: 600,
              }}
            >
              Reconnecting to the class…
            </div>
          )}
          {!room.canPlayAudio && (
            <button
              type="button"
              className="btn btn-m"
              style={{ margin: '8px auto 0' }}
              onClick={() => void room.startAudio()}
            >
              Click to turn on class audio
            </button>
          )}
          <div className="room-body" style={{ flex: 1, minHeight: 0, display: 'flex' }}>
            <div
              className="room-split"
              style={{
                flex: 1,
                minWidth: 0,
                padding: 16,
                display: 'grid',
                gridTemplateColumns: '3fr 1fr',
                gap: 12,
              }}
            >
              <Stage sharer={sharer} host={m.host.name} title={m.title} isHost={false} />
              <div className="room-peers" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                {others.slice(0, 2).map((p) => (
                  <Tile
                    key={p.identity}
                    p={p}
                    label={p.role === 'host' ? `${p.name} · host` : p.name}
                  />
                ))}
                {others.length > 2 && (
                  <div className="mono muted" style={{ fontSize: 'var(--fs-xs)', textAlign: 'center' }}>
                    +{others.length - 2} more in the class
                  </div>
                )}
                {self && <Tile p={self} label="You" self />}
              </div>
            </div>
            {chatOpen && (
              <aside
                className="room-side room-sheet"
                aria-label="Class chat"
                {...sheet.sheetProps}
                style={{
                  width: 300,
                  flex: 'none',
                  borderLeft: '2px solid var(--ink)',
                  background: 'var(--surface)',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                {isPhone && (
                  <div
                    className="room-sheet-head"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '12px 14px',
                      borderBottom: '1px solid var(--line)',
                    }}
                  >
                    <h2 style={{ fontSize: 'var(--fs-card-title)', margin: 0 }}>Class chat</h2>
                    <SheetClose btnRef={sheet.firstRef} onClose={sheet.close} />
                  </div>
                )}
                {sock.chatId ? (
                  <MeetingChat chatId={sock.chatId} />
                ) : (
                  <ChatConnecting failed={sock.joinFailed} onRetry={sock.retryJoin} />
                )}
              </aside>
            )}
          </div>
          <footer
            className="room-controls"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: 10,
              padding: 12,
              background: 'var(--surface)',
              borderTop: '2px solid var(--ink)',
            }}
          >
            {room.micPermitted ? (
              <button
                type="button"
                className="btn"
                title={self?.micOn ? 'Mic on' : 'Mic off'}
                onClick={() => run(() => room.setMic(!self?.micOn))}
              >
                <Ctl
                  icon={self?.micOn ? 'mic' : 'micOff'}
                  label={self?.micOn ? 'Mic on' : 'Mic off'}
                />
              </button>
            ) : (
              <button
                type="button"
                className="btn"
                disabled
                title="The teacher muted everyone. Raise your hand to speak."
              >
                <Ctl icon="micOff" label="Mic locked" />
              </button>
            )}
            <button
              type="button"
              className="btn"
              title={self?.camOn ? 'Camera on' : 'Camera off'}
              onClick={() => run(() => room.setCamera(!self?.camOn))}
            >
              <Ctl
                icon={self?.camOn ? 'cam' : 'camOff'}
                label={self?.camOn ? 'Camera on' : 'Camera off'}
              />
            </button>
            <button
              type="button"
              className="btn"
              aria-pressed={handUp}
              style={handUp ? { background: 'var(--lime)' } : undefined}
              title={handUp ? 'Lower hand' : 'Raise hand'}
              onClick={hand}
            >
              <Ctl icon="hand" label={handUp ? 'Lower hand' : 'Raise hand'} />
            </button>
            {/* Phones open the chat from the header button instead. */}
            {!isPhone && (
              <button
                type="button"
                className="btn"
                aria-pressed={chatOpen}
                title="Chat"
                onClick={() => setChatOpen((o) => !o)}
              >
                <Ctl icon="chat" label="Chat" />
              </button>
            )}
            <button type="button" className="btn" title="Canvas" onClick={() => go('canvas')}>
              <Ctl icon="canvas" label="Canvas" />
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                room.leave();
                navigate('/meetings');
              }}
              title="Leave"
            >
              <Ctl icon="leave" label="Leave" />
            </button>
          </footer>
        </div>
      )}
      {view !== 'room' && !room.canPlayAudio && (
        <AudioPrompt onClick={() => void room.startAudio()} />
      )}
    </>
  );
}

function AudioPrompt({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="btn btn-m"
      style={{ position: 'fixed', left: 16, bottom: 16, zIndex: 50 }}
      onClick={onClick}
    >
      Click to turn on class audio
    </button>
  );
}

const VIEW_PATH: Record<RoomView, string> = {
  room: 'room',
  canvas: 'canvas',
  activity: 'canvas/activity',
  attendance: 'attendance',
};

/**
 * `/meetings/:id/room` · `/meetings/:id/canvas` · `/meetings/:id/canvas/activity` — full screen,
 * every role; the server decides host vs participant. One route (`/meetings/:id/*`) so switching
 * between video and canvas never remounts the page or drops the call.
 */
export function MeetingRoomPage() {
  const { id, '*': rest = 'room' } = useParams<{ id: string; '*': string }>();
  const view =
    (Object.keys(VIEW_PATH) as RoomView[]).find((v) => VIEW_PATH[v] === rest.replace(/\/+$/, '')) ??
    null;
  const navigate = useNavigate();
  const go = (v: RoomView) => navigate(`/meetings/${id}/${VIEW_PATH[v]}`);
  const me = useMe();
  // The room is a full-screen page outside AppShell, which is where the chat engine normally
  // starts. Opened straight from a link or a reload, the engine was never started and every
  // meeting chat message was dropped. Starting it here is idempotent when the shell already did.
  useChatEngineLifecycle(me.id);
  const [ended, setEnded] = useState<string | null>(null);
  // Attendance opened straight from a link reviews without joining the call; coming from the
  // room keeps the call running underneath.
  const inCall = useRef(false);
  const wantCall = view !== 'attendance' || inCall.current;
  const token = useQuery({
    queryKey: ['join', id],
    queryFn: () => fetchJoinToken(id!),
    enabled: !!id && wantCall,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const err = token.error as ApiError | null;
  const waiting = err?.code === 'MEETING_NOT_STARTED';
  // Wait for the host: retry when the meeting goes live (socket) or every 15 s.
  useEffect(() => {
    if (!waiting) return;
    const s = getSocket();
    const onState = (p: { meetingId: string; status?: string }) =>
      p.meetingId === id && p.status === 'LIVE' && void token.refetch();
    s.on(Ev.meetingState, onState);
    const t = setInterval(() => void token.refetch(), 15_000);
    return () => {
      s.off(Ev.meetingState, onState);
      clearInterval(t);
    };
  }, [waiting, id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Bumped by "Rejoin" only when the server hands back the very same token (see rejoin below).
  const [attempt, setAttempt] = useState(0);
  const [rejoining, setRejoining] = useState(false);
  const conn =
    token.data && !ended && wantCall
      ? { url: token.data.url, token: token.data.token, attempt }
      : null;
  const room = useLiveRoom(conn);
  if (room.status === 'connected') inCall.current = true;
  const camerasOff = token.data?.meeting.camerasOffAtJoin;
  const role = token.data?.role;

  // Start media once connected: hosts with mic + camera; students silent, camera per policy.
  // A failure here used to be silent ("Camera off" with no reason); say what is wrong instead.
  const { toast } = useOverlay();
  const started = useRef(false);
  useEffect(() => {
    if (room.status !== 'connected' || started.current || !token.data) return;
    started.current = true;
    const report = (e: Error) => toast(e.message, 'bad');
    if (role === 'host') {
      void room.setMic(true).catch(report);
      void room.setCamera(true).catch(report);
    } else if (!camerasOff) void room.setCamera(true).catch(report);
  }, [room.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Removed by the host or the room was closed by LiveKit.
  useEffect(() => {
    if (
      room.status === 'disconnected' &&
      room.reason &&
      /REMOVED|DELETED|ROOM_CLOSED/i.test(room.reason)
    )
      setEnded(/REMOVED/i.test(room.reason) ? 'removed' : 'ended');
  }, [room.status, room.reason]);

  // The call dropped for another reason (reconnecting gave up, a second tab took over, the video
  // server restarted). The old token may have expired, so Rejoin asks for a fresh one; a new
  // token makes useLiveRoom open a new connection. The server answers "ended" / "removed" here
  // when that is what really happened, and the notices below show it.
  const dropped = room.status === 'disconnected' && !isExpectedDisconnect(room.reason);
  const rejoin = async () => {
    setRejoining(true);
    started.current = false; // mic / camera start again as on the first join
    const before = token.data?.token;
    try {
      const r = await token.refetch();
      if (r.data && r.data.token === before) setAttempt((n) => n + 1);
    } finally {
      setRejoining(false);
    }
  };

  const back = me.role === 'STUDENT' ? '/meetings' : '/faculty/meetings';
  if (!view) return <Navigate to={`/meetings/${id}/room`} replace />;
  if (!wantCall) return <MeetingAttendancePage meetingId={id!} backLabel="Meetings" />;
  if (token.isLoading) return <Spinner label="Checking you can join…" />;
  if (err?.code === 'SECTION_RESTRICTED')
    return (
      <Navigate
        to="/access/restricted"
        replace
        state={{
          title: (err.details as { title?: string } | undefined)?.title ?? 'This class',
          audience: (err.details as { audience?: string | null } | undefined)?.audience ?? 'another section',
        }}
      />
    );
  if (ended || err?.code === 'MEETING_ENDED' || err?.code === 'REMOVED_FROM_MEETING') {
    const removed = ended === 'removed' || err?.code === 'REMOVED_FROM_MEETING';
    return (
      <Notice
        title={removed ? 'You were removed.' : 'This class has ended.'}
        action={
          <Link to={back} className="btn btn-p">
            Back to meetings
          </Link>
        }
      >
        {removed
          ? 'The host removed you from this meeting, so you cannot rejoin it.'
          : 'Thanks for joining. Notes and the recap show up under past classes.'}
      </Notice>
    );
  }
  if (waiting)
    return (
      <Notice
        title="Waiting for the host…"
        action={
          <Link to={back} className="btn">
            Back to meetings
          </Link>
        }
      >
        The class has not started yet. This page joins by itself when the teacher starts it.
      </Notice>
    );
  if (err?.code === 'NOT_INVITED' || err?.status === 404)
    return (
      <Notice
        title="You cannot join this meeting."
        action={
          <Link to={roleHome(me.role)} className="btn">
            Back to home
          </Link>
        }
      >
        {err.message}
      </Notice>
    );
  if (token.error || !token.data)
    return <ErrorBox error={token.error} onRetry={() => void token.refetch()} />;
  if (room.status === 'failed')
    return (
      <Notice
        title="Cannot reach the video service."
        action={
          <button type="button" className="btn btn-p" onClick={() => window.location.reload()}>
            Try again
          </button>
        }
      >
        {room.error}
      </Notice>
    );
  if (dropped)
    return (
      <Notice
        title="You were disconnected."
        action={
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-p"
              disabled={rejoining}
              onClick={() => void rejoin()}
            >
              {rejoining ? 'Rejoining…' : 'Rejoin'}
            </button>
            <Link to={back} className="btn">
              Leave
            </Link>
          </div>
        }
      >
        {disconnectMessage(room.reason)}
      </Notice>
    );
  if (room.status === 'connecting' || room.status === 'idle')
    return <Spinner label="Joining the class…" />;
  // The activity page is host only; anyone else lands on the canvas.
  if (view === 'activity' && role !== 'host')
    return <Navigate to={`/meetings/${id}/canvas`} replace />;
  if (view === 'attendance' && role !== 'host')
    return <Navigate to={`/meetings/${id}/room`} replace />;
  return role === 'host' ? (
    <HostRoom t={token.data} room={room} view={view} go={go} />
  ) : (
    <StudentRoom t={token.data} room={room} onEnded={setEnded} view={view} go={go} />
  );
}

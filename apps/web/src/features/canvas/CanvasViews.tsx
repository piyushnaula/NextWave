import type { CanvasElementInfo, CanvasMode, MeetingSummary } from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useQuery } from '@tanstack/react-query';
import { lazy, ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../app/auth';
import { WaveMark } from '../../components/Logo';
import { useOverlay } from '../../components/overlay';
import { api, ApiError } from '../../lib/api';
import { emitAck } from '../../lib/socket';
import type { BoardHandle, BoardInfo, BoardToast, Selected } from './CanvasBoard';
import { colorFor, firstName, revertMessage } from './canvasSync';
import { PHONE_QUERY, useMediaQuery } from '../../lib/useMediaQuery';
import { SheetButton, SheetClose, useRoomSheet } from '../meetings/roomSheet';

// Excalidraw is large: it downloads only when someone opens the canvas.
const CanvasBoard = lazy(() => import('./CanvasBoard'));

const TOAST_MS = 4500;
/** A refused try this recent makes "Stop X from drawing" point at that person. */
const RECENT_TRY_MS = 60_000;
/** "Who made this?" looks a drawing up once the selection has been still this long. */
const SELECT_SETTLE_MS = 300;

const MODES: [CanvasMode, string][] = [
  ['HOST_ONLY', 'Host only'],
  ['DRAW_ALL_EDIT_OWN', 'Edit own'],
  ['ALL_FULL', 'Everyone full'],
];

const STUDENT_MODE: Record<CanvasMode, string> = {
  HOST_ONLY: 'host only',
  DRAW_ALL_EDIT_OWN: 'everyone draws, edit own',
  ALL_FULL: 'everyone edits everything',
};

const RULES: Record<'own' | 'full' | 'host' | 'blocked', string[]> = {
  own: [
    'Draw shapes, arrows, text',
    'Move or erase only your own work',
    'Undo or redo your own steps',
    'See who made every element',
  ],
  full: [
    'Draw shapes, arrows, text',
    'Move or erase anything on the board',
    'See who made every element',
  ],
  host: [
    'Watch the board live',
    'Draw nothing for now — host only',
    'Ask in chat or raise your hand',
  ],
  blocked: ['Watch the board live', 'Your new changes are undone', 'Talk to the host in chat'],
};

const hms = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

// ── shared pieces ──

const I = {
  selection: <path d="M5 3l14 8-6 2-2 6z" strokeLinejoin="round" />,
  freedraw: <path d="M4 20l4-1 11-11-3-3L5 16z" strokeLinecap="round" />,
  rectangle: <rect x="4" y="6" width="16" height="12" rx="1" />,
  ellipse: <ellipse cx="12" cy="12" rx="8" ry="6" />,
  arrow: <path d="M4 20L20 4M11 4h9v9" strokeLinecap="round" />,
  line: <path d="M4 20L20 4" strokeLinecap="round" />,
  text: <path d="M5 6h14M12 6v13" strokeLinecap="round" />,
  eraser: <path d="M8 20h12M4 15l9-9 6 6-7 7H8z" strokeLinejoin="round" />,
  image: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="M20 16l-5-5-8 8" />
    </>
  ),
  undo: (
    <>
      <path d="M9 14L4 9l5-5" strokeLinecap="round" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" strokeLinecap="round" />
    </>
  ),
  redo: (
    <>
      <path d="M15 14l5-5-5-5" strokeLinecap="round" />
      <path d="M20 9H10a6 6 0 0 0 0 12h3" strokeLinecap="round" />
    </>
  ),
};
const Icon = ({ k }: { k: keyof typeof I }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    aria-hidden="true"
  >
    {I[k]}
  </svg>
);

type ToolKey =
  'selection' | 'freedraw' | 'rectangle' | 'ellipse' | 'arrow' | 'line' | 'text' | 'eraser';
/** Host and students draw with the same tools; the server still judges every change. */
const DRAW_TOOLS: ToolKey[] = [
  'selection',
  'freedraw',
  'rectangle',
  'ellipse',
  'arrow',
  'line',
  'text',
  'eraser',
];
const TOOL_LABEL: Record<ToolKey, string> = {
  selection: 'Select',
  freedraw: 'Pen',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  arrow: 'Arrow',
  line: 'Line',
  text: 'Text',
  eraser: 'Eraser',
};

/** Excalidraw has no public undo API; its own shortcut handler is the supported path. */
function pressUndo(redo: boolean) {
  const target = document.querySelector('.cv-board .excalidraw');
  target?.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: redo ? 'Z' : 'z',
      code: 'KeyZ',
      ctrlKey: true,
      metaKey: true,
      shiftKey: redo,
      bubbles: true,
    }),
  );
}

function ToolRail({
  handle,
  tool,
  tools,
  disabled,
  history,
  imageSoon,
  eraserLabel,
}: {
  handle: BoardHandle | null;
  tool: string;
  tools: ToolKey[];
  disabled: boolean;
  /** Undo / redo buttons. */
  history?: boolean;
  /** The disabled "Images come later" placeholder (host design). */
  imageSoon?: boolean;
  eraserLabel?: string;
}) {
  const isPhone = useMediaQuery(PHONE_QUERY);
  return (
    // Layout lives in `.cv-rail` (nw.css): a column on the left, a row across the top on phones.
    <div
      className="card cv-rail"
      role="toolbar"
      aria-label="Drawing tools"
      aria-orientation={isPhone ? 'horizontal' : 'vertical'}
    >
      {tools.map((k) => (
        <button
          key={k}
          type="button"
          className={`tool${tool === k ? ' on' : ''}`}
          disabled={disabled || !handle}
          aria-label={k === 'eraser' && eraserLabel ? eraserLabel : TOOL_LABEL[k]}
          aria-pressed={tool === k}
          title={TOOL_LABEL[k]}
          onClick={() => handle?.api.setActiveTool({ type: k })}
        >
          <Icon k={k} />
        </button>
      ))}
      {imageSoon && (
        <button
          type="button"
          className="tool"
          disabled
          aria-label="Image (later)"
          title="Images come later"
        >
          <Icon k="image" />
        </button>
      )}
      {history && (
        <>
          <div className="cv-rail-sep" aria-hidden="true" />
          <button
            type="button"
            className="tool"
            disabled={disabled || !handle}
            aria-label="Undo"
            title="Undo"
            onClick={() => pressUndo(false)}
          >
            <Icon k="undo" />
          </button>
          <button
            type="button"
            className="tool"
            disabled={disabled || !handle}
            aria-label="Redo"
            title="Redo"
            onClick={() => pressUndo(true)}
          >
            <Icon k="redo" />
          </button>
        </>
      )}
    </div>
  );
}

function Toast({ label, text }: { label: string; text: string }) {
  return (
    <div
      className="toast"
      role="status"
      style={{
        position: 'absolute',
        left: '50%',
        bottom: 18,
        transform: 'translateX(-50%)',
        zIndex: 6,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        border: '2px solid var(--ink)',
        borderRadius: 14,
        background: 'var(--danger-bg)',
        color: 'var(--danger)',
        padding: '10px 16px',
        fontSize: '0.875rem',
        fontWeight: 600,
        boxShadow: '4px 4px 0 var(--ink)',
        maxWidth: '92%',
      }}
    >
      <span
        className="mono"
        style={{
          fontSize: 'var(--fs-2xs)',
          background: 'var(--danger)',
          color: '#fff',
          borderRadius: 6,
          padding: '2px 6px',
        }}
      >
        {label}
      </span>
      {text}
    </div>
  );
}

/** `value`, once it has stopped changing for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const show = useCallback((text: string) => {
    setToast(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [toast, show] as const;
}

function ViewSwitch({ onVideo }: { onVideo: () => void }) {
  const seg = {
    height: 32,
    display: 'inline-flex',
    alignItems: 'center',
    borderRadius: 8,
    padding: '0 14px',
    fontSize: 'var(--fs-xs)',
    fontWeight: 700,
    border: 0,
    cursor: 'pointer',
  } as const;
  return (
    <div
      className="cv-view"
      style={{
        marginLeft: 'auto',
        display: 'inline-flex',
        border: '2px solid var(--ink)',
        borderRadius: 12,
        background: '#fff',
        padding: 2,
      }}
    >
      <button
        type="button"
        className="mono"
        style={{ ...seg, background: 'transparent', color: 'var(--ink)' }}
        onClick={onVideo}
      >
        Video
      </button>
      <span
        className="mono"
        aria-current="page"
        style={{ ...seg, background: 'var(--ink)', color: 'var(--lime)' }}
      >
        Canvas
      </span>
    </div>
  );
}

function Header({
  title,
  meta,
  back,
  corner,
  children,
}: {
  title: string;
  meta: string;
  back: string;
  /** Shown at the top right, on the title row (phones: the host tools button). */
  corner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <header
      className="room-head cv-head"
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
      <Link to={back} aria-label="Back to meetings (the class keeps going)">
        <WaveMark size={30} />
      </Link>
      {/* With a corner action the title grows so the action sits at the far right of row one and
          the mode / view switches wrap to the next row as one line. */}
      <div style={{ minWidth: 0, ...(corner ? { flex: '1 1 160px' } : null) }}>
        <div style={{ fontWeight: 700 }}>{title}</div>
        <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
          {meta}
        </div>
      </div>
      {corner}
      {children}
    </header>
  );
}

function BoardError({ message, onVideo }: { message: string; onVideo: () => void }) {
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        zIndex: 7,
        background: 'rgba(255,254,251,.9)',
      }}
    >
      <div className="dlg" style={{ padding: 24, maxWidth: 420, textAlign: 'center' }}>
        <h2 style={{ fontSize: 'var(--fs-section-title)', fontWeight: 600 }}>The canvas is not available.</h2>
        <p className="muted" style={{ marginTop: 6 }}>
          {message}
        </p>
        <button type="button" className="btn btn-p" style={{ marginTop: 14 }} onClick={onVideo}>
          Back to video
        </button>
      </div>
    </div>
  );
}

const total = (info: BoardInfo | null) =>
  Object.values(info?.counts ?? {}).reduce((a, b) => a + b, 0);

// ── host ──

/** MeetingCanvas design: board + "Who made this?", author view and host controls. */
export function HostCanvas({
  m,
  onVideo,
  onActivity,
}: {
  m: MeetingSummary;
  onVideo: () => void;
  onActivity: () => void;
}) {
  const me = useMe();
  const { toast: notify, confirm } = useOverlay();
  const [info, setInfo] = useState<BoardInfo | null>(null);
  const [sel, setSel] = useState<Selected | null>(null);
  const [handle, setHandle] = useState<BoardHandle | null>(null);
  const [tool, setTool] = useState('selection');
  const [focus, setFocus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const [lastTry, setLastTry] = useState<{ userId: string; at: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const tools = useRoomSheet(isPhone);
  const people = info?.people ?? {};
  const nameOf = (id: string | null | undefined) =>
    id ? (id === me.id ? 'You' : (people[id] ?? 'Someone')) : 'Someone';

  const onToast = useCallback(
    (t: BoardToast) => {
      const p = info?.people ?? {};
      showToast(
        revertMessage(t.reason, t.ownerId ? (p[t.ownerId] ?? null) : null, t.type, {
          isHostView: !!t.actorId,
          actorName: t.actorId ? p[t.actorId] : undefined,
        }),
      );
      if (t.actorId) setLastTry({ userId: t.actorId, at: Date.now() });
    },
    [info?.people, showToast],
  );

  // Dragging the selected drawing bumps its version on every frame. Keyed by version, that was
  // one request per frame; now the lookup waits until the selection has been still for a moment,
  // is keyed by the element only, and an overtaken request is aborted.
  const selId = useSettled(sel?.id ?? null, SELECT_SETTLE_MS);
  const selVersion = useSettled(sel?.version ?? null, SELECT_SETTLE_MS);
  const elInfo = useQuery({
    queryKey: ['canvas-el', m.id, selId],
    queryFn: ({ signal }) =>
      api<CanvasElementInfo>(`/meetings/${m.id}/canvas/elements/${encodeURIComponent(selId!)}`, {
        signal,
      }),
    enabled: !!selId,
    retry: false,
    staleTime: 2000,
  });
  // The same drawing was edited and has come to rest: refresh its "last change" once.
  const looked = useRef<{ id: string | null; version: number | null }>({ id: null, version: null });
  const refetchEl = elInfo.refetch;
  useEffect(() => {
    const prev = looked.current;
    looked.current = { id: selId, version: selVersion };
    if (selId && prev.id === selId && prev.version !== selVersion) void refetchEl();
  }, [selId, selVersion, refetchEl]);
  // Selection changed a moment ago: the panel still holds the previous drawing's answer.
  const elSettling = !!sel && sel.id !== selId;

  const run = async (ev: string, body: object, what: string) => {
    setBusy(true);
    try {
      await emitAck(ev, { meetingId: m.id, ...body });
    } catch (e) {
      notify(`Could not ${what}: ${(e as Error).message}`, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const doExport = async (kind: 'png' | 'svg' | 'pdf') => {
    if (!handle) return;
    const { exportBoard } = await import('./canvasExport');
    if (!(await exportBoard(handle.api, kind, m.title)))
      notify('The board is empty. Nothing to export.', 'bad');
  };

  // "Stop X": the person whose change was just refused, else the owner of the selected drawing.
  const recentTry = lastTry && Date.now() - lastTry.at < RECENT_TRY_MS ? lastTry.userId : null;
  const target = recentTry ?? (sel && sel.ownerId !== me.id ? sel.ownerId : null);
  const targetBlocked = !!target && !!info?.blocked.includes(target);
  const authors = info
    ? [
        me.id,
        ...Object.keys(people)
          .filter((id) => id !== me.id)
          .sort(
            (a, b) =>
              (info.counts[b] ?? 0) - (info.counts[a] ?? 0) ||
              (people[a] ?? '').localeCompare(people[b] ?? ''),
          ),
      ]
    : [];
  const cleared = !!info?.lastClear && total(info) === 0;
  const pick = (id: string | null) => {
    setFocus(id);
    handle?.selectOwner(id);
    // Phones: the sheet covers the board, so close it to show the selection.
    if (isPhone) tools.close();
  };

  return (
    <div
      style={{
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--paper)',
      }}
    >
      <Header
        title={m.title}
        back="/faculty/meetings"
        meta={
          info
            ? `shared canvas · seq ${info.seq.toLocaleString('en-IN')} · ${info.status}`
            : 'shared canvas · connecting…'
        }
        corner={
          isPhone ? (
            <SheetButton
              sheet={tools}
              icon="activity"
              text="Activity"
              label="Activity and host tools"
            />
          ) : undefined
        }
      >
        <div
          role="radiogroup"
          aria-label="Canvas mode"
          className="cv-mode"
          style={{
            display: 'inline-flex',
            border: '2px solid var(--ink)',
            borderRadius: 12,
            background: '#fff',
            padding: 2,
            marginLeft: 12,
          }}
        >
          {MODES.map(([k, label]) => {
            const on = info?.mode === k;
            return (
              <button
                key={k}
                type="button"
                className="mono"
                role="radio"
                aria-checked={on}
                disabled={!info || busy}
                onClick={() => !on && void run(Ev.canvasMode, { mode: k }, 'change the mode')}
                style={{
                  height: 30,
                  border: 0,
                  borderRadius: 8,
                  padding: '0 12px',
                  fontSize: 'var(--fs-2xs)',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: on ? 'var(--ink)' : 'transparent',
                  color: on ? 'var(--lime)' : 'var(--ink)',
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
        <ViewSwitch onVideo={onVideo} />
      </Header>
      <div className="cv-host">
        <section
          className="cv-stage"
          style={{ flex: 1, minWidth: 0, position: 'relative', overflow: 'hidden' }}
        >
          <ToolRail
            handle={handle}
            tool={tool}
            tools={DRAW_TOOLS}
            disabled={false}
            history
            imageSoon
          />
          <Suspense
            fallback={
              <div
                className="mono muted"
                style={{ height: '100%', display: 'grid', placeItems: 'center' }}
              >
                Loading the canvas…
              </div>
            }
          >
            <CanvasBoard
              meetingId={m.id}
              me={me.id}
              onInfo={setInfo}
              onSelect={setSel}
              onToast={onToast}
              onHandle={setHandle}
              onError={setError}
              onTool={setTool}
            />
          </Suspense>
          {cleared && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'grid',
                placeItems: 'center',
                pointerEvents: 'none',
                zIndex: 4,
              }}
            >
              <div style={{ textAlign: 'center', pointerEvents: 'auto' }}>
                <div className="disp" style={{ fontSize: '2.125rem', fontStyle: 'italic' }}>
                  Board cleared by you
                </div>
                <p className="muted" style={{ marginTop: 6 }}>
                  {info!.lastClear!.count} {info!.lastClear!.count === 1 ? 'element' : 'elements'}{' '}
                  hidden · a snapshot was saved
                </p>
                <button
                  type="button"
                  className="btn btn-m"
                  style={{ marginTop: 14 }}
                  disabled={busy}
                  onClick={() => void run(Ev.canvasUndoClear, {}, 'undo the clear')}
                >
                  Undo clear
                </button>
              </div>
            </div>
          )}
          {toast && <Toast label="reverted" text={toast} />}
          {error && <BoardError message={error} onVideo={onVideo} />}
        </section>
        <aside
          className="cv-aside room-sheet"
          aria-label="Activity and host tools"
          {...tools.sheetProps}
        >
          {isPhone && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 style={{ fontSize: 'var(--fs-card-title)', margin: 0 }}>Activity and tools</h2>
              <SheetClose btnRef={tools.firstRef} onClose={tools.close} />
            </div>
          )}
          <section
            style={{
              border: '2px solid var(--ink)',
              borderRadius: 14,
              padding: 14,
              background: 'var(--paper)',
            }}
            aria-live="polite"
          >
            <div className="label" style={{ marginBottom: 8 }}>
              Who made this?
            </div>
            {!sel ? (
              <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
                Select one drawing on the board to see its owner and history.
              </p>
            ) : elInfo.isLoading || elSettling ? (
              <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
                Looking it up…
              </p>
            ) : elInfo.error ? (
              <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
                {(elInfo.error as ApiError).status === 404
                  ? 'Not saved yet — it was just drawn.'
                  : (elInfo.error as Error).message}
              </p>
            ) : elInfo.data ? (
              <div
                style={{ display: 'grid', gridTemplateColumns: '96px 1fr', gap: 6, fontSize: 'var(--fs-sm)' }}
              >
                <span className="muted">Element</span>
                <span className="mono" style={{ fontWeight: 700 }}>
                  {elInfo.data.type} · v{elInfo.data.version}
                </span>
                <span className="muted">Owner</span>
                <span style={{ fontWeight: 700 }}>
                  {elInfo.data.owner.id === me.id ? 'You' : elInfo.data.owner.name}
                </span>
                <span className="muted">Last change</span>
                <span>
                  {elInfo.data.lastEditor.id === me.id
                    ? 'You'
                    : firstName(elInfo.data.lastEditor.name)}{' '}
                  · {hms(elInfo.data.lastEditor.at)}
                </span>
                <span className="muted">Blocked tries</span>
                {elInfo.data.blockedTries.count ? (
                  <span style={{ color: 'var(--danger)', fontWeight: 600 }}>
                    {elInfo.data.blockedTries.count} (
                    {elInfo.data.blockedTries.names.map(firstName).join(', ')})
                  </span>
                ) : (
                  <span>none</span>
                )}
              </div>
            ) : null}
          </section>

          <section>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <span className="label">Author view</span>
              <button
                type="button"
                className="mono"
                onClick={() => pick(null)}
                style={{
                  border: 0,
                  background: 'none',
                  fontSize: 'var(--fs-2xs)',
                  fontWeight: 700,
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  color: 'var(--ink)',
                }}
              >
                show all
              </button>
            </div>
            <ul
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                maxHeight: 260,
                overflowY: 'auto',
              }}
            >
              {authors.map((id) => (
                <li key={id}>
                  <button
                    type="button"
                    aria-pressed={focus === id}
                    onClick={() => pick(focus === id ? null : id)}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      cursor: 'pointer',
                      borderRadius: 10,
                      padding: '8px 10px',
                      font: '600 0.875rem Inter, sans-serif',
                      color: 'var(--ink)',
                      border:
                        focus === id ? '2px solid var(--ink)' : '2px solid rgba(21,22,28,.12)',
                      background: focus === id ? 'var(--lime)' : '#fff',
                    }}
                  >
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: 4,
                        background: colorFor(id, me.id),
                        flex: 'none',
                      }}
                    />
                    <span
                      style={{
                        flex: 1,
                        textAlign: 'left',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {id === me.id ? 'You (host)' : people[id]}
                      {info?.blocked.includes(id) && (
                        <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                          {' '}
                          · blocked
                        </span>
                      )}
                    </span>
                    <span className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
                      {info?.counts[id] ?? 0}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 6 }}>
              Tap a name to select only their drawings.
            </p>
          </section>

          <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="label">Host controls</div>
            <button type="button" className="btn" onClick={onActivity}>
              Activity · erased · blocked
            </button>
            <button
              type="button"
              className="btn"
              disabled={!target || busy}
              title={target ? undefined : 'Select someone’s drawing first'}
              onClick={() =>
                target &&
                void run(
                  targetBlocked ? Ev.canvasUnblock : Ev.canvasBlock,
                  { userId: target },
                  targetBlocked ? 'allow drawing' : 'stop drawing',
                )
              }
            >
              {!target
                ? 'Stop someone from drawing'
                : targetBlocked
                  ? `Let ${firstName(nameOf(target))} draw again`
                  : `Stop ${firstName(nameOf(target))} from drawing`}
            </button>
            {info?.lastClear ? (
              <button
                type="button"
                className="btn btn-m"
                disabled={busy}
                onClick={() => void run(Ev.canvasUndoClear, {}, 'undo the clear')}
              >
                Undo clear ({info.lastClear.count})
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-d"
                disabled={!info || busy || total(info) === 0}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Clear the board for everyone?',
                      body: 'Everything is hidden and a snapshot is saved. You can undo it.',
                      confirmLabel: 'Clear board',
                      danger: true,
                    })
                  )
                    void run(Ev.canvasClear, {}, 'clear the board');
                }}
              >
                Clear board
              </button>
            )}
            <div
              style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}
            >
              {(['png', 'svg', 'pdf'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className="btn"
                  disabled={!handle}
                  onClick={() =>
                    void doExport(k).catch(() => notify('Export failed. Try again.', 'bad'))
                  }
                >
                  {k.toUpperCase()}
                </button>
              ))}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

// ── student ──

/** StudentCanvas design: the board, the mode, what you can do, and why a change was undone. */
export function StudentCanvas({ m, onVideo }: { m: MeetingSummary; onVideo: () => void }) {
  const me = useMe();
  const [info, setInfo] = useState<BoardInfo | null>(null);
  const [handle, setHandle] = useState<BoardHandle | null>(null);
  const [tool, setTool] = useState('selection');
  const [error, setError] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const noop = useCallback(() => undefined, []);
  const onToast = useCallback(
    (t: BoardToast) =>
      showToast(
        revertMessage(t.reason, t.ownerId ? (info?.people[t.ownerId] ?? null) : null, t.type, {
          isHostView: false,
        }),
      ),
    [info?.people, showToast],
  );
  const mode = info?.mode ?? m.canvasMode;
  const blocked = !!info?.blocked.includes(me.id);
  const view = blocked
    ? 'blocked'
    : mode === 'HOST_ONLY'
      ? 'host'
      : mode === 'ALL_FULL'
        ? 'full'
        : 'own';
  const cleared = !!info?.lastClear && total(info) === 0;

  return (
    <div
      style={{
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--paper)',
      }}
    >
      <Header
        title={`${m.title} · shared canvas`}
        back="/meetings"
        meta={`host: ${info?.hostName ?? m.host.name} · you: ${me.name}`}
      >
        <span
          className="mono"
          style={{
            fontSize: 'var(--fs-xs)',
            fontWeight: 700,
            border: '2px solid var(--ink)',
            borderRadius: 10,
            padding: '4px 10px',
            background: 'var(--lime)',
          }}
        >
          mode: {STUDENT_MODE[mode]}
        </span>
        <ViewSwitch onVideo={onVideo} />
      </Header>
      {(view === 'host' || view === 'blocked') && (
        <div
          role="status"
          style={{
            padding: '10px 20px',
            fontSize: '0.875rem',
            fontWeight: 600,
            borderBottom: '2px solid var(--ink)',
            ...(view === 'host'
              ? { background: '#eef0ff', color: '#2b31b8' }
              : { background: 'var(--danger-bg)', color: 'var(--danger)' }),
          }}
        >
          {view === 'host'
            ? 'View only — the host has the pen right now.'
            : 'The host stopped you from drawing. You can still watch.'}
        </div>
      )}
      <section
        className="cv-stage"
        style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden' }}
      >
        <ToolRail
          handle={handle}
          tool={tool}
          tools={DRAW_TOOLS}
          disabled={view === 'host' || view === 'blocked'}
          history
          eraserLabel={view === 'full' ? 'Eraser' : 'Eraser (own only)'}
        />
        <Suspense
          fallback={
            <div
              className="mono muted"
              style={{ height: '100%', display: 'grid', placeItems: 'center' }}
            >
              Loading the canvas…
            </div>
          }
        >
          <CanvasBoard
            meetingId={m.id}
            me={me.id}
            onInfo={setInfo}
            onSelect={noop}
            onToast={onToast}
            onHandle={setHandle}
            onError={setError}
            onTool={setTool}
          />
        </Suspense>
        <aside
          className="card cv-rules"
          style={{ position: 'absolute', right: 16, top: 16, width: 240, padding: 14, zIndex: 5 }}
        >
          <div className="label" style={{ marginBottom: 8 }}>
            You can
          </div>
          <ul
            style={{
              margin: 0,
              paddingLeft: 18,
              fontSize: 'var(--fs-sm)',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              listStyle: 'disc',
            }}
          >
            {RULES[view].map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </aside>
        {cleared && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'grid',
              placeItems: 'center',
              pointerEvents: 'none',
              zIndex: 4,
            }}
          >
            <div className="disp" style={{ fontSize: '1.875rem', fontStyle: 'italic' }}>
              The host cleared the board
            </div>
          </div>
        )}
        {info?.status === 'offline' && !error && (
          // Drawing keeps working offline; the board sends it when the connection is back.
          <div
            role="status"
            className="mono"
            style={{
              position: 'absolute',
              left: '50%',
              top: 12,
              transform: 'translateX(-50%)',
              zIndex: 5,
              border: '2px solid var(--ink)',
              borderRadius: 10,
              background: '#fff5dc',
              color: 'var(--warn)',
              padding: '4px 10px',
              fontSize: 'var(--fs-xs)',
              fontWeight: 700,
              maxWidth: '92%',
              textAlign: 'center',
            }}
          >
            Offline — changes not saved yet
          </div>
        )}
        {toast && <Toast label="undone" text={toast} />}
        {error && <BoardError message={error} onVideo={onVideo} />}
      </section>
    </div>
  );
}

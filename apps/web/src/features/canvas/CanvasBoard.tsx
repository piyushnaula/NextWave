import { CaptureUpdateAction, Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type {
  AppState,
  Collaborator,
  ExcalidrawImperativeAPI,
  SocketId,
} from '@excalidraw/excalidraw/types';
import { changedSince, mergeRemote } from '@nextwave/canvas-core';
import type { CanvasElement, CanvasMode, CanvasState, CanvasUpdateAck } from '@nextwave/shared';
import { Ev, withUsableIndex } from '@nextwave/shared';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { emitAck, getSocket } from '../../lib/socket';
import {
  absorbAsBaseline,
  colorFor,
  firstName,
  isUserAction,
  LocalElement,
  prepareChanges,
  splitSupported,
} from './canvasSync';

const SEND_EVERY_MS = 50;
const POINTER_EVERY_MS = 50;
/** A cursor that has not moved for this long disappears. */
const CURSOR_IDLE_MS = 5000;
/** After the server drops a burst (rate limit), try again this much later. */
const RETRY_AFTER_MS = 1000;
/** A background change reverted this often to the same server version is left alone (no loop). */
const QUARANTINE_AFTER = 3;
const QUARANTINE_WINDOW_MS = 5000;

/**
 * Excalidraw mutates element objects in place (mutateElement bumps `version`). Anything we keep as
 * "the server's copy" or hand to the scene must therefore be its own object, or a local edit would
 * silently rewrite what we believe the server has.
 */
const own = <T,>(e: T): T => structuredClone(e);

export interface BoardInfo {
  mode: CanvasMode;
  blocked: string[];
  people: Record<string, string>;
  seq: number;
  hostId: string;
  hostName: string;
  title: string;
  lastClear: CanvasState['lastClear'];
  status: 'synced' | 'syncing' | 'offline';
  /** Live (non-deleted) element count per owner. */
  counts: Record<string, number>;
}

export interface Selected {
  id: string;
  type: string;
  version: number;
  ownerId: string;
}

export interface BoardHandle {
  api: ExcalidrawImperativeAPI;
  /** Selects every live element of one person (null clears the selection). */
  selectOwner: (ownerId: string | null) => void;
}

export interface BoardToast {
  reason: string;
  ownerId: string | null;
  type: string;
  /** Set when the host hears about someone else's refused change. */
  actorId?: string;
}

interface Props {
  meetingId: string;
  me: string;
  onInfo: (i: BoardInfo) => void;
  onSelect: (s: Selected | null) => void;
  onToast: (t: BoardToast) => void;
  onHandle?: (h: BoardHandle) => void;
  onError: (message: string) => void;
  /** Active Excalidraw tool (for our own tool rail). */
  onTool?: (tool: string) => void;
}

type Scene = readonly LocalElement[];
type Cursor = { at: number; c: Collaborator };

/**
 * Excalidraw + our server-authoritative sync (ADR-0002). Lazy-loaded so the drawing library only
 * downloads when someone opens the canvas. The server is the judge: the client sends what changed,
 * takes back whatever the server reverts, and merges everyone else's changes without echoing them.
 */
export default function CanvasBoard({
  meetingId,
  me,
  onInfo,
  onSelect,
  onToast,
  onHandle,
  onError,
  onTool,
}: Props) {
  const [initial, setInitial] = useState<CanvasState | null>(null);
  const [tag, setTag] = useState<{ x: number; y: number; text: string; color: string } | null>(
    null,
  );
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const info = useRef<BoardInfo | null>(null);
  /** Highest version per element we have sent or received (echo guard for changedSince). */
  const known = useRef(new Map<string, number>());
  /** The server's copy of each element (what the judge sees) and its owner. */
  const server = useRef(new Map<string, CanvasElement>());
  const owners = useRef(new Map<string, string>());
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointer = useRef(0);
  const cursors = useRef(new Map<string, Cursor>());
  const inFlight = useRef(0);
  const lastSel = useRef('');
  // Callbacks from the parent change identity on every render; keep the latest in refs.
  const cb = useRef({ onInfo, onSelect, onToast, onError, onTool });
  cb.current = { onInfo, onSelect, onToast, onError, onTool };
  const lastTool = useRef('');
  const revertHits = useRef(new Map<string, { version: number; n: number; at: number }>());
  /** When the last full state arrived, and the user's last pointer/key input on the board. */
  const loadedAt = useRef(0);
  const lastInputAt = useRef(0);

  const publish = useCallback((patch: Partial<BoardInfo>) => {
    if (!info.current) return;
    info.current = { ...info.current, ...patch };
    cb.current.onInfo(info.current);
    rerender();
  }, []);

  const recount = useCallback(() => {
    const counts: Record<string, number> = {};
    for (const [id, el] of server.current) {
      if (el.isDeleted) continue;
      const o = owners.current.get(id) ?? '?';
      counts[o] = (counts[o] ?? 0) + 1;
    }
    publish({ counts });
  }, [publish]);

  /** Records server copies. `exact` resets the echo guard to this version (used after a revert). */
  const remember = useCallback((els: readonly CanvasElement[], exact = false) => {
    for (const e of els) {
      server.current.set(e.id, Object.freeze(own(e)));
      const owner = (e.customData as { authorId?: unknown } | null | undefined)?.authorId;
      if (typeof owner === 'string') owners.current.set(e.id, owner);
      known.current.set(
        e.id,
        exact ? e.version : Math.max(known.current.get(e.id) ?? -1, e.version),
      );
    }
  }, []);

  /**
   * Applies server elements to the scene without echoing them back or touching what I am editing.
   * A malformed z-order key is nulled first (Excalidraw regenerates it): handed over as is, one
   * bad element makes Excalidraw throw and the whole board stops updating.
   */
  const applyRemote = useCallback(
    (incoming: readonly CanvasElement[], force = false) => {
      const els = incoming.map(withUsableIndex);
      remember(els, force);
      const api = apiRef.current;
      if (api) {
        const st = api.getAppState();
        const dragged = st.selectedElementsAreBeingDragged
          ? (Object.keys(st.selectedElementIds)[0] ?? null)
          : null;
        const editingId =
          st.editingTextElement?.id ?? st.newElement?.id ?? st.resizingElement?.id ?? dragged;
        const local = api.getSceneElementsIncludingDeleted() as unknown as Scene;
        const fresh = els.map(own) as unknown as Scene;
        const { elements } = mergeRemote(local, fresh, { editingId, force });
        api.updateScene({ elements: elements as never, captureUpdate: CaptureUpdateAction.NEVER });
      }
      recount();
    },
    [remember, recount],
  );

  // Join (and re-join after every reconnect): the full state from the server replaces ours.
  useEffect(() => {
    const s = getSocket();
    let alive = true;
    const join = () =>
      void emitAck<CanvasState>(Ev.canvasJoin, { meetingId })
        .then((raw) => {
          if (!alive) return;
          // One malformed z-order key would keep Excalidraw on "Loading scene…" for good.
          const st: CanvasState = { ...raw, elements: raw.elements.map(withUsableIndex) };
          known.current = new Map();
          server.current = new Map();
          owners.current = new Map();
          remember(st.elements, true);
          info.current = {
            mode: st.mode,
            blocked: st.blocked,
            people: st.people,
            seq: st.seq,
            hostId: st.hostId,
            hostName: st.hostName,
            title: st.title,
            lastClear: st.lastClear,
            status: 'synced',
            counts: {},
          };
          loadedAt.current = Date.now();
          setInitial((prev) => prev ?? st);
          apiRef.current?.updateScene({
            elements: st.elements.map(own) as never,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          recount();
        })
        .catch((e: Error) => alive && cb.current.onError(e.message));
    if (s.connected) join();
    const onDisconnect = () => publish({ status: 'offline' });
    s.on('connect', join);
    s.on('disconnect', onDisconnect);
    return () => {
      alive = false;
      s.off('connect', join);
      s.off('disconnect', onDisconnect);
      // Off the canvas view: stop receiving board traffic (the next join brings the full state).
      emitAck(Ev.canvasLeave, { meetingId }).catch(() => undefined);
    };
  }, [meetingId, remember, recount, publish]);

  // Live events from the board room.
  useEffect(() => {
    const s = getSocket();
    const onUpdate = (p: {
      meetingId: string;
      seq: number;
      elements: CanvasElement[];
      action?: string;
    }) => {
      if (p.meetingId !== meetingId) return;
      // Clear / undo clear / restore are host actions on the whole board: they win over local edits.
      applyRemote(
        p.elements,
        p.action === 'CLEAR' || p.action === 'UNDO_CLEAR' || p.action === 'RESTORE',
      );
      publish({ seq: Math.max(info.current?.seq ?? 0, p.seq) });
    };
    const onMode = (p: { meetingId: string; mode: CanvasMode; seq: number }) => {
      if (p.meetingId === meetingId) publish({ mode: p.mode, seq: p.seq });
    };
    const onBlocked = (p: { meetingId: string; userId: string; blocked: boolean }) => {
      if (p.meetingId !== meetingId || !info.current) return;
      const set = new Set(info.current.blocked);
      if (p.blocked) set.add(p.userId);
      else set.delete(p.userId);
      publish({ blocked: [...set] });
    };
    const onClear = (p: { meetingId: string; seq: number; count: number }) => {
      if (p.meetingId === meetingId) publish({ lastClear: { seq: p.seq, count: p.count } });
    };
    const onUndo = (p: { meetingId: string }) => {
      if (p.meetingId === meetingId) publish({ lastClear: null });
    };
    const onPointer = (p: {
      meetingId: string;
      userId: string;
      name: string;
      x: number;
      y: number;
    }) => {
      const api = apiRef.current;
      if (p.meetingId !== meetingId || !api || !info.current) return;
      if (!info.current.people[p.userId])
        publish({ people: { ...info.current.people, [p.userId]: p.name } });
      const color = colorFor(p.userId, info.current.hostId);
      cursors.current.set(p.userId, {
        at: Date.now(),
        c: {
          pointer: { x: p.x, y: p.y, tool: 'pointer' },
          username: firstName(p.name),
          color: { background: color, stroke: color },
          id: p.userId,
        },
      });
      pushCursors(api);
    };
    const onRejected = (p: {
      meetingId: string;
      actorId: string;
      rejections: { elementId: string; ownerId: string | null; reason: string; type: string }[];
    }) => {
      const r = p.rejections[0];
      if (p.meetingId === meetingId && r)
        cb.current.onToast({
          reason: r.reason,
          ownerId: r.ownerId,
          type: r.type,
          actorId: p.actorId,
        });
    };
    s.on(Ev.canvasUpdate, onUpdate);
    s.on(Ev.canvasMode, onMode);
    s.on(Ev.canvasBlocked, onBlocked);
    s.on(Ev.canvasClear, onClear);
    s.on(Ev.canvasUndoClear, onUndo);
    s.on(Ev.canvasPointer, onPointer);
    s.on(Ev.canvasRejected, onRejected);
    const sweep = setInterval(() => {
      const now = Date.now();
      let gone = false;
      for (const [id, c] of cursors.current)
        if (now - c.at > CURSOR_IDLE_MS) gone = cursors.current.delete(id) || gone;
      if (gone && apiRef.current) pushCursors(apiRef.current);
    }, 1000);
    return () => {
      clearInterval(sweep);
      s.off(Ev.canvasUpdate, onUpdate);
      s.off(Ev.canvasMode, onMode);
      s.off(Ev.canvasBlocked, onBlocked);
      s.off(Ev.canvasClear, onClear);
      s.off(Ev.canvasUndoClear, onUndo);
      s.off(Ev.canvasPointer, onPointer);
      s.off(Ev.canvasRejected, onRejected);
    };
  }, [meetingId, applyRemote, publish]);

  const pushCursors = (api: ExcalidrawImperativeAPI) => {
    const map = new Map<SocketId, Collaborator>();
    for (const [id, c] of cursors.current) map.set(id as SocketId, c.c);
    api.updateScene({ collaborators: map, captureUpdate: CaptureUpdateAction.NEVER });
  };

  const scheduleFlush = useCallback((ms: number) => {
    if (!sendTimer.current) sendTimer.current = setTimeout(() => flushRef.current(), ms);
  }, []);

  /** Sends what changed since the last flush (spec §12.5 client steps 3–6). */
  const flush = useCallback(() => {
    sendTimer.current = null;
    const api = apiRef.current;
    const i = info.current;
    if (!api || !i) return;
    const scene = api.getSceneElementsIncludingDeleted() as unknown as Scene;
    const { ok: changed, unsupported } = splitSupported(changedSince(scene, known.current));
    if (unsupported.length) {
      // Never sent: take them off this screen only.
      const drop = new Set(unsupported.map((e) => e.id));
      api.updateScene({
        elements: scene.filter((e) => !drop.has(e.id)) as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      cb.current.onToast({ reason: 'UNSUPPORTED', ownerId: me, type: unsupported[0]!.type });
    }
    if (!changed.length) return;
    if (absorbAsBaseline(loadedAt.current, lastInputAt.current, Date.now())) {
      // Excalidraw tidying the scene it was just given: our baseline, not a change to share.
      for (const e of changed) known.current.set(e.id, e.version);
      return;
    }
    for (const e of changed) known.current.set(e.id, e.version);
    const { send, revert } = prepareChanges(changed, server.current, owners.current, {
      me,
      hostId: i.hostId,
      mode: i.mode,
      blocked: i.blocked.includes(me),
    });
    if (revert.length) {
      const st = api.getAppState();
      const ui = {
        selected: st.selectedElementIds,
        editingId: st.editingTextElement?.id ?? st.newElement?.id ?? null,
      };
      const local = new Map(changed.map((e) => [e.id, e]));
      const now = Date.now();
      // Decide before applying: the revert changes the scene and the selection.
      const byUser = (r: (typeof revert)[number]) =>
        isUserAction(local.get(r.element.id)!, server.current.get(r.element.id) ?? null, ui);
      const felt = revert.find(byUser);
      const apply = revert.filter((r) => {
        if (byUser(r)) return true;
        const h = revertHits.current.get(r.element.id);
        const again = h && h.version === r.element.version && now - h.at < QUARANTINE_WINDOW_MS;
        revertHits.current.set(r.element.id, {
          version: r.element.version,
          n: again ? h.n + 1 : 1,
          at: now,
        });
        // Excalidraw keeps re-applying its own change: keep this screen's copy and send nothing.
        return !(again && h.n >= QUARANTINE_AFTER);
      });
      if (apply.length)
        applyRemote(
          apply.map((r) => r.element),
          true,
        );
      if (felt)
        cb.current.onToast({ reason: felt.reason, ownerId: felt.ownerId, type: felt.element.type });
    }
    if (!send.length) return;
    for (const e of send) if (!server.current.has(e.id)) owners.current.set(e.id, me);
    // Not yet confirmed: if the send fails we fall back to the server version so it goes again.
    const retry = () => {
      for (const e of send) known.current.set(e.id, server.current.get(e.id)?.version ?? -1);
      scheduleFlush(RETRY_AFTER_MS);
    };
    inFlight.current++;
    publish({ status: 'syncing' });
    void emitAck<CanvasUpdateAck>(Ev.canvasUpdate, { meetingId, elements: send })
      .then((ack) => {
        if (ack.dropped) return retry();
        const sent = new Map(send.map((e) => [e.id, e]));
        remember(ack.accepted.map((a) => sent.get(a.id)).filter((e): e is CanvasElement => !!e));
        if (ack.accepted.length)
          publish({ seq: Math.max(info.current?.seq ?? 0, ...ack.accepted.map((a) => a.seq)) });
        if (ack.reverts.length) {
          applyRemote(
            ack.reverts.map((r) => r.element),
            true,
          );
          const r = ack.reverts[0]!;
          cb.current.onToast({ reason: r.reason, ownerId: r.ownerId, type: r.element.type });
        }
        recount();
      })
      .catch((e: Error & { code?: string }) => {
        if (e.code === 'VALIDATION') {
          // The server refused the whole message (too large): take the server copies back.
          applyRemote(
            send.map(
              (s) => server.current.get(s.id) ?? ({ ...s, isDeleted: true } as CanvasElement),
            ),
            true,
          );
          cb.current.onToast({ reason: 'TOO_LARGE', ownerId: me, type: send[0]!.type });
        } else if (e.code === 'FEATURE_DISABLED') {
          // The admin switched the canvas off mid-class: say so instead of retrying forever.
          cb.current.onError(e.message);
        } else retry();
      })
      .finally(() => {
        inFlight.current--;
        if (!inFlight.current) publish({ status: getSocket().connected ? 'synced' : 'offline' });
      });
  }, [me, meetingId, applyRemote, remember, publish, recount, scheduleFlush]);
  const flushRef = useRef(flush);
  flushRef.current = flush;

  const updateTag = useCallback(
    (appState: AppState) => {
      const i = info.current;
      const ids = Object.keys(appState.selectedElementIds).filter(
        (k) => appState.selectedElementIds[k],
      );
      const local =
        ids.length === 1
          ? apiRef.current?.getSceneElementsIncludingDeleted().find((e) => e.id === ids[0])
          : undefined;
      if (!i || !local || local.isDeleted) {
        if (lastSel.current) {
          lastSel.current = '';
          setTag(null);
          cb.current.onSelect(null);
        }
        return;
      }
      const ownerId = owners.current.get(local.id) ?? me;
      const z = appState.zoom.value;
      const x = (local.x + appState.scrollX) * z;
      const y = (local.y + appState.scrollY) * z - 22;
      const key = `${local.id}:${local.version}:${ownerId}:${Math.round(x)}:${Math.round(y)}:${i.mode}`;
      if (key === lastSel.current) return;
      lastSel.current = key;
      const canEdit = me === i.hostId || ownerId === me || i.mode === 'ALL_FULL';
      const text =
        ownerId === i.hostId
          ? me === i.hostId
            ? 'you · host'
            : 'host'
          : ownerId === me
            ? 'you · can edit'
            : `${firstName(i.people[ownerId])} · ${canEdit ? 'can edit' : 'locked'}`;
      setTag({ x, y, text, color: colorFor(ownerId, i.hostId) });
      cb.current.onSelect({ id: local.id, type: local.type, version: local.version, ownerId });
    },
    [me],
  );

  // Stable handlers: the board re-renders on every remote change, Excalidraw should not.
  const onChange = useCallback(
    (_els: unknown, appState: AppState) => {
      scheduleFlush(SEND_EVERY_MS);
      updateTag(appState);
      if (appState.activeTool.type !== lastTool.current) {
        lastTool.current = appState.activeTool.type;
        cb.current.onTool?.(lastTool.current);
      }
    },
    [scheduleFlush, updateTag],
  );
  const onPointerUpdate = useCallback(
    ({ pointer }: { pointer: { x: number; y: number } }) => {
      const now = Date.now();
      if (now - lastPointer.current < POINTER_EVERY_MS) return;
      lastPointer.current = now;
      emitAck(Ev.canvasPointer, { meetingId, x: pointer.x, y: pointer.y }, 2000).catch(
        () => undefined,
      );
    },
    [meetingId],
  );

  const onApi = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      apiRef.current = api;
      onHandle?.({
        api,
        selectOwner: (ownerId) => {
          const ids = ownerId
            ? [...server.current.values()]
                .filter((e) => !e.isDeleted && owners.current.get(e.id) === ownerId)
                .map((e) => e.id)
            : [];
          api.updateScene({
            appState: {
              selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])),
            } as never,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
        },
      });
    },
    [onHandle],
  );

  // Touch screens: Excalidraw opens the text editor on the second tap's touchstart. The browser
  // then sends that tap's compatibility mouse events (mousedown, click) to whatever is under the
  // finger. When the editor opens somewhere else - text inside a box jumps to the box's centre -
  // that mousedown lands on the canvas, focus leaves the editor and Excalidraw closes it (an empty
  // one is deleted). Excalidraw already cancels touchstart on iOS for this reason; do the same on
  // every touch device, for touches that start on the board's canvas only (text boxes and menus
  // keep their default so the keyboard still opens). Drawing, selecting and pinch-zoom use pointer
  // events, which this does not touch.
  const boardRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const onTouchStart = (e: TouchEvent) => {
      if (e.target instanceof HTMLCanvasElement && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchstart', onTouchStart, { passive: false });
  }, []);

  const i = info.current;
  const canDraw = !!i && (me === i.hostId || (i.mode !== 'HOST_ONLY' && !i.blocked.includes(me)));

  if (!initial)
    return (
      <div style={{ height: '100%', display: 'grid', placeItems: 'center' }} className="mono muted">
        Loading the board…
      </div>
    );
  return (
    <div
      ref={boardRef}
      className="cv-board"
      style={{ position: 'relative', height: '100%', width: '100%' }}
      onPointerDownCapture={() => (lastInputAt.current = Date.now())}
      onKeyDownCapture={() => (lastInputAt.current = Date.now())}
    >
      <Excalidraw
        excalidrawAPI={onApi}
        initialData={{
          elements: initial.elements as never,
          appState: { viewBackgroundColor: '#fffefb' },
          scrollToContent: true,
        }}
        onChange={onChange}
        onPointerUpdate={onPointerUpdate}
        viewModeEnabled={!canDraw}
        isCollaborating
        UIOptions={UI_OPTIONS}
        validateEmbeddable={false}
      />
      {tag && (
        <span
          className="mono"
          style={{
            position: 'absolute',
            left: tag.x,
            top: tag.y,
            zIndex: 3,
            pointerEvents: 'none',
            fontSize: 'var(--fs-2xs)',
            fontWeight: 700,
            padding: '2px 6px',
            borderRadius: 6,
            background: tag.color,
            color: tag.color === '#15161c' ? 'var(--lime)' : '#fff',
            whiteSpace: 'nowrap',
          }}
        >
          {tag.text}
        </span>
      )}
    </div>
  );
}

/** Our own toolbar handles export and clearing; images are off (no file uploads on the board). */
const UI_OPTIONS = {
  canvasActions: {
    loadScene: false,
    saveToActiveFile: false,
    export: false as const,
    saveAsImage: false,
    clearCanvas: false,
    changeViewBackgroundColor: false,
    toggleTheme: false,
  },
  tools: { image: false },
};

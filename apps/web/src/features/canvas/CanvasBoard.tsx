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
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { emitAck, getSocket } from '../../lib/socket';
import {
  absorbAsBaseline,
  backoffMs,
  colorFor,
  firstName,
  isUserAction,
  keepOnRejoin,
  LocalElement,
  prepareChanges,
  splitSupported,
} from './canvasSync';

const SEND_EVERY_MS = 50;
const POINTER_EVERY_MS = 50;
/** A cursor that has not moved for this long disappears. */
const CURSOR_IDLE_MS = 5000;
/** After the server drops a burst (rate limit), try again this much later… */
const RETRY_AFTER_MS = 1000;
/** …doubling up to this, and after this many failures in a row wait for the next change. */
const RETRY_MAX_MS = 15_000;
const FLUSH_MAX_RETRIES = 8;
/** canvas:join retries (same backoff); the error screen shows from the second failure. */
const JOIN_TRIES_BEFORE_ERROR = 2;
const JOIN_MAX_TRIES = 6;
/** "Join the canvas first" answered by a re-join at most this often in a row. */
const REJOIN_MAX = 3;
/** Join errors that trying again cannot fix. */
const JOIN_FINAL = new Set(['FEATURE_DISABLED', 'FORBIDDEN', 'VALIDATION']);

/** The element the user has in hand right now (typing, drawing, resizing or dragging it). */
function editingIdOf(st: AppState): string | null {
  const dragged = st.selectedElementsAreBeingDragged
    ? (Object.keys(st.selectedElementIds)[0] ?? null)
    : null;
  return st.editingTextElement?.id ?? st.newElement?.id ?? st.resizingElement?.id ?? dragged;
}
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
  /** null = the board is reachable again (clears an earlier error). */
  onError: (message: string | null) => void;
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
  /** Remote changes held back because I was editing that element; taken when the edit ends. */
  const deferred = useRef(new Set<string>());
  /** Sends that failed in a row (backoff, "not saved" status) and re-joins asked by flush. */
  const failures = useRef(0);
  const rejoins = useRef(0);
  /** Set by the join effect: flush asks for a re-join when the server says we are not on the board. */
  const joinRef = useRef<() => void>(() => undefined);
  /** True once the board is unmounted: late acks must not touch Excalidraw or start timers. */
  const gone = useRef(false);
  const flushRef = useRef<() => void>(() => undefined);

  const scheduleFlush = useCallback((ms: number) => {
    if (gone.current) return;
    if (!sendTimer.current) sendTimer.current = setTimeout(() => flushRef.current(), ms);
  }, []);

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

  /**
   * Records server copies. `exact` resets the echo guard to this version (used after a revert).
   * `onScreen` lists the elements that really went into the scene: the echo guard moves only for
   * those. Raising it for a remote copy the merge skipped (I was editing the element, or mine was
   * not older) told changedSince "nothing to send" for an element whose local content the server
   * never saw, so later edits to it were silently never sent.
   */
  const remember = useCallback(
    (els: readonly CanvasElement[], exact = false, onScreen?: ReadonlySet<string>) => {
      for (const e of els) {
        server.current.set(e.id, Object.freeze(own(e)));
        const owner = (e.customData as { authorId?: unknown } | null | undefined)?.authorId;
        if (typeof owner === 'string') owners.current.set(e.id, owner);
        if (onScreen && !onScreen.has(e.id)) continue;
        known.current.set(
          e.id,
          exact ? e.version : Math.max(known.current.get(e.id) ?? -1, e.version),
        );
      }
    },
    [],
  );

  /**
   * Applies server elements to the scene without echoing them back or touching what I am editing.
   * A malformed z-order key is nulled first (Excalidraw regenerates it): handed over as is, one
   * bad element makes Excalidraw throw and the whole board stops updating.
   */
  const applyRemote = useCallback(
    (incoming: readonly CanvasElement[], force = false) => {
      const els = incoming.map(withUsableIndex);
      const api = gone.current ? null : apiRef.current;
      if (api) {
        const editingId = editingIdOf(api.getAppState());
        const local = api.getSceneElementsIncludingDeleted() as unknown as Scene;
        const fresh = els.map(own) as unknown as Scene;
        const { elements, applied } = mergeRemote(local, fresh, { editingId, force });
        const onScreen = new Set(applied.map((e) => e.id));
        // Echo guard first, scene second (or the scene change would be sent straight back).
        remember(els, force, onScreen);
        // Held back while I edit it: flush takes the server's copy once I let go. Skipped because
        // mine is not older: nothing to do here - mine is above the echo guard and gets sent, the
        // server judges it and answers with a revert if it lost.
        for (const e of els) if (!onScreen.has(e.id) && e.id === editingId) deferred.current.add(e.id);
        api.updateScene({ elements: elements as never, captureUpdate: CaptureUpdateAction.NEVER });
        if (deferred.current.size) scheduleFlush(SEND_EVERY_MS);
      } else remember(els, force);
      recount();
    },
    [remember, recount, scheduleFlush],
  );

  // Join (and re-join after every reconnect). The first full state is the scene; later ones are
  // merged with what was drawn in the meantime (keepOnRejoin).
  useEffect(() => {
    const s = getSocket();
    let alive = true;
    let tries = 0;
    let seq = 0;
    let joining = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const join = () => {
      clearTimeout(retry);
      const mine = ++seq;
      joining = true;
      void emitAck<CanvasState>(Ev.canvasJoin, { meetingId })
        .then((raw) => {
          if (!alive) return;
          if (mine === seq) joining = false;
          tries = 0;
          failures.current = 0;
          // One malformed z-order key would keep Excalidraw on "Loading scene…" for good.
          const st: CanvasState = { ...raw, elements: raw.elements.map(withUsableIndex) };
          const api = apiRef.current;
          // Unsent local work (drawn while offline) is kept and sent by the next flush.
          const kept = api
            ? keepOnRejoin(
                api.getSceneElementsIncludingDeleted() as unknown as Scene,
                new Map(st.elements.map((e) => [e.id, e])),
                server.current,
                me,
              )
            : [];
          known.current = new Map();
          server.current = new Map();
          owners.current = new Map();
          deferred.current = new Set();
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
            status: kept.length ? 'syncing' : 'synced',
            counts: {},
          };
          // With kept work the settle window must not restart: it would absorb that work as
          // "Excalidraw tidying up" (absorbAsBaseline) instead of sending it.
          if (!kept.length) loadedAt.current = Date.now();
          setInitial((prev) => prev ?? st);
          const fresh = st.elements.map(own);
          api?.updateScene({
            elements: (kept.length
              ? mergeRemote(kept, fresh as unknown as Scene).elements
              : fresh) as never,
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          recount();
          // A join that works clears an earlier "canvas not available" (it used to stay for good).
          cb.current.onError(null);
          if (kept.length) scheduleFlush(SEND_EVERY_MS);
        })
        .catch((e: Error & { code?: string }) => {
          if (!alive) return;
          if (mine === seq) joining = false;
          const final = JOIN_FINAL.has(e.code ?? '');
          // Socket down: nothing to retry now, the 'connect' handler joins again.
          if (!final && !s.connected) return;
          tries++;
          if (final || tries >= JOIN_TRIES_BEFORE_ERROR) cb.current.onError(e.message);
          if (!final && tries < JOIN_MAX_TRIES)
            retry = setTimeout(join, backoffMs(tries, RETRY_AFTER_MS, RETRY_MAX_MS));
        });
    };
    const onConnect = () => {
      tries = 0;
      join();
    };
    // For flush ("Join the canvas first"): one join at a time is enough.
    joinRef.current = () => {
      if (!joining) join();
    };
    if (s.connected) join();
    const onDisconnect = () => publish({ status: 'offline' });
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    return () => {
      alive = false;
      clearTimeout(retry);
      joinRef.current = () => undefined;
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      // Off the canvas view: stop receiving board traffic (the next join brings the full state).
      // The last unsent changes were emitted just before this by the layout cleanup below.
      emitAck(Ev.canvasLeave, { meetingId }).catch(() => undefined);
    };
  }, [meetingId, me, remember, recount, publish, scheduleFlush]);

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

  /** Sends what changed since the last flush (spec §12.5 client steps 3–6). */
  const flush = useCallback(() => {
    sendTimer.current = null;
    const api = apiRef.current;
    const i = info.current;
    if (!api || !i) return;
    if (deferred.current.size) {
      // Remote changes that waited for my edit to end: take the server's copy now. If mine is
      // the newer one nothing is applied and it goes out below, for the server to judge.
      const editing = editingIdOf(api.getAppState());
      const due = [...deferred.current].filter((id) => id !== editing);
      for (const id of due) deferred.current.delete(id);
      const copies = due
        .map((id) => server.current.get(id))
        .filter((e): e is CanvasElement => !!e);
      if (copies.length) applyRemote(copies);
    }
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
    const unsend = () => {
      for (const e of send) known.current.set(e.id, server.current.get(e.id)?.version ?? -1);
      failures.current++;
    };
    // Retries back off (1 s, 2 s, 4 s … 15 s) and stop after a while: it used to be once a second
    // for ever. The changes stay pending and go out with the next change or re-join.
    const retry = () => {
      unsend();
      if (failures.current <= FLUSH_MAX_RETRIES)
        scheduleFlush(backoffMs(failures.current, RETRY_AFTER_MS, RETRY_MAX_MS));
    };
    inFlight.current++;
    publish({ status: 'syncing' });
    void emitAck<CanvasUpdateAck>(Ev.canvasUpdate, { meetingId, elements: send })
      .then((ack) => {
        if (gone.current) return;
        if (ack.dropped) return retry();
        failures.current = 0;
        rejoins.current = 0;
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
        if (gone.current) return;
        if (e.code === 'NOT_FOUND') {
          // "Join the canvas first": this socket is no longer in the board room (the server
          // restarted or dropped it). Sending again cannot work; join again instead - the join
          // keeps what is not saved and sends it. Capped so a board that is really gone ends in
          // a message, not a loop of full-board loads.
          unsend();
          if (rejoins.current++ < REJOIN_MAX) joinRef.current();
          else
            cb.current.onError(
              'The board lost its link to the class. Go back to video and open the canvas again.',
            );
        } else if (e.code === 'VALIDATION') {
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
        if (inFlight.current) return;
        // Not "synced" while sends keep failing: the student view shows "not saved yet" then.
        const failing = failures.current;
        publish({
          status:
            !getSocket().connected || failing >= 2 ? 'offline' : failing ? 'syncing' : 'synced',
        });
      });
  }, [me, meetingId, applyRemote, remember, publish, recount, scheduleFlush]);
  flushRef.current = flush;

  // Leaving the board: drop the pending timer and send what it was waiting to send. This must be
  // a layout cleanup - it runs before Excalidraw unmounts and empties its scene, and before the
  // join effect's cleanup emits canvas:leave (the socket keeps that order).
  useLayoutEffect(() => {
    gone.current = false;
    return () => {
      if (sendTimer.current) clearTimeout(sendTimer.current);
      flush();
      gone.current = true;
    };
  }, [flush]);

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

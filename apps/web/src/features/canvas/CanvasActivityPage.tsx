import type {
  CanvasActivityRow,
  CanvasErasedGroup,
  CanvasPerson,
  CanvasStats,
  MeetingSummary,
} from '@nextwave/shared';
import { CANVAS_LIMITS, Ev } from '@nextwave/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useOverlay } from '../../components/overlay';
import { ErrorBox, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { emitAck, getSocket } from '../../lib/socket';

const BADGE_CLASS: Record<string, string> = {
  undone: 'a-rej',
  create: 'a-create',
  erase: 'a-delete',
  update: 'a-update',
  restore: 'a-restore',
  block: 'a-host',
  unblock: 'a-host',
  mode: 'a-host',
  clear: 'a-host',
};
/** Live board events refresh the page at most this often. */
const REFRESH_MS = 1500;

const hms = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

/**
 * `/meetings/:id/canvas/activity` — host only (the API answers 404 to anyone else). Rendered inside
 * the meeting room so the host stays in the call. Restore and block go over the canvas socket,
 * so the page joins the board room while it is open.
 */
export function CanvasActivityPage({ m, onBack }: { m: MeetingSummary; onBack: () => void }) {
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const [filter, setFilter] = useState<'all' | 'undone'>('all');
  const [busy, setBusy] = useState(false);
  const base = `/meetings/${m.id}/canvas`;
  const stats = useQuery({
    queryKey: ['canvas-stats', m.id],
    queryFn: () => api<CanvasStats>(`${base}/stats`),
  });
  const erased = useQuery({
    queryKey: ['canvas-erased', m.id],
    queryFn: () => api<CanvasErasedGroup[]>(`${base}/erased`),
  });
  const people = useQuery({
    queryKey: ['canvas-people', m.id],
    queryFn: () => api<CanvasPerson[]>(`${base}/people`),
  });
  const activity = useInfiniteQuery({
    queryKey: ['canvas-activity', m.id, filter],
    queryFn: ({ pageParam }) =>
      api<{ rows: CanvasActivityRow[]; nextBeforeSeq: number | null }>(
        `${base}/activity?filter=${filter}${pageParam ? `&beforeSeq=${pageParam}` : ''}`,
      ),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextBeforeSeq ?? undefined,
  });

  // Join the board room for restore/block, and refresh when the board changes (writes reach
  // Postgres within a couple of seconds through the flush worker).
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const s = getSocket();
    const refresh = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(
        () =>
          void qc.invalidateQueries({
            predicate: (q) => String(q.queryKey[0]).startsWith('canvas-') && q.queryKey[1] === m.id,
          }),
        REFRESH_MS,
      );
    };
    const join = () => void emitAck(Ev.canvasJoin, { meetingId: m.id }).catch(() => undefined);
    join();
    s.on('connect', join);
    const evs = [
      Ev.canvasUpdate,
      Ev.canvasBlocked,
      Ev.canvasMode,
      Ev.canvasClear,
      Ev.canvasUndoClear,
      Ev.canvasRejected,
    ];
    for (const e of evs) s.on(e, refresh);
    return () => {
      clearTimeout(timer.current);
      s.off('connect', join);
      for (const e of evs) s.off(e, refresh);
      emitAck(Ev.canvasLeave, { meetingId: m.id }).catch(() => undefined);
    };
  }, [m.id, qc]);

  const act = async (ev: string, body: object, what: string) => {
    setBusy(true);
    try {
      return await emitAck<{ restored?: number }>(ev, { meetingId: m.id, ...body });
    } catch (e) {
      toast(`Could not ${what}: ${(e as Error).message}`, 'bad');
      return null;
    } finally {
      setBusy(false);
      void qc.invalidateQueries({
        predicate: (q) => String(q.queryKey[0]).startsWith('canvas-') && q.queryKey[1] === m.id,
      });
    }
  };

  const restore = async (ids: string[]) => {
    let restored = 0;
    // The server takes at most `restoreBatch` ids per call.
    for (let i = 0; i < ids.length; i += CANVAS_LIMITS.restoreBatch) {
      const r = await act(
        Ev.canvasRestore,
        { elementIds: ids.slice(i, i + CANVAS_LIMITS.restoreBatch) },
        'restore',
      );
      if (!r) return;
      restored += r.restored ?? 0;
    }
    toast(
      restored === 1
        ? '1 element is back on the board.'
        : `${restored} elements are back on the board.`,
      'ok',
    );
  };

  const rows = activity.data?.pages.flatMap((p) => p.rows) ?? [];
  const groups = erased.data ?? [];
  const s = stats.data;
  const seg = (on: boolean) => ({
    height: 26,
    border: 0,
    borderRadius: 7,
    padding: '0 10px',
    fontSize: 'var(--fs-2xs)',
    fontWeight: 700,
    cursor: 'pointer',
    background: on ? 'var(--ink)' : 'transparent',
    color: on ? 'var(--lime)' : 'var(--ink)',
  });

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--paper)',
      }}
    >
      <header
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
        <button
          type="button"
          className="mono"
          onClick={onBack}
          style={{
            fontSize: 'var(--fs-xs)',
            fontWeight: 700,
            border: 0,
            background: 'none',
            cursor: 'pointer',
            color: 'var(--ink)',
            // 32px tall tap target without moving the text.
            minHeight: 32,
            padding: '0 6px',
            margin: '-8px -6px',
          }}
        >
          ← Back to canvas
        </button>
        <span style={{ width: 2, height: 20, background: 'rgba(21,22,28,.2)' }} />
        <span style={{ fontWeight: 700 }}>{m.title} · canvas</span>
        <span className="badge a-host" style={{ marginLeft: 'auto' }}>
          host only page
        </span>
      </header>
      <main style={{ padding: '28px 24px', maxWidth: 1280, width: '100%', margin: '0 auto' }}>
        <h1 style={{ fontSize: 'var(--fs-title)', fontWeight: 600 }}>
          Every stroke has an <span className="hl">owner.</span>
        </h1>
        <p
          className="disp"
          style={{ marginTop: 6, fontSize: '1.125rem', fontStyle: 'italic', color: 'var(--ink-2)' }}
        >
          See who did what, bring back erased work, and stop anyone from drawing.
        </p>
        {stats.error ? (
          <ErrorBox error={stats.error} onRetry={() => void stats.refetch()} />
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))',
              gap: 14,
              marginTop: 20,
            }}
          >
            {(
              [
                ['Changes', s?.changes],
                ['Elements', s?.elements],
                ['Erased', s?.erased],
                ['Undone by rules', s?.undone],
                ['Blocked users', s?.blocked],
              ] as const
            ).map(([label, n]) => (
              <div key={label} className="stat">
                <div className="label">{label}</div>
                <div
                  className="num"
                  style={label === 'Undone by rules' ? { color: 'var(--danger)' } : undefined}
                >
                  {n === undefined ? '…' : n.toLocaleString('en-IN')}
                </div>
              </div>
            ))}
          </div>
        )}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 20,
            marginTop: 22,
            alignItems: 'flex-start',
          }}
        >
          <section className="card" style={{ overflow: 'hidden', flex: '2 1 420px', minWidth: 0 }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                padding: '18px 18px 8px',
              }}
            >
              <span className="label">Activity · newest first</span>
              <div
                role="radiogroup"
                aria-label="Filter activity"
                style={{
                  display: 'inline-flex',
                  border: '2px solid var(--ink)',
                  borderRadius: 10,
                  background: '#fff',
                  padding: 2,
                }}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={filter === 'all'}
                  className="mono"
                  style={seg(filter === 'all')}
                  onClick={() => setFilter('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={filter === 'undone'}
                  className="mono"
                  style={seg(filter === 'undone')}
                  onClick={() => setFilter('undone')}
                >
                  Undone only
                </button>
              </div>
            </div>
            {activity.isLoading ? (
              <Spinner />
            ) : activity.error ? (
              <ErrorBox error={activity.error} onRetry={() => void activity.refetch()} />
            ) : rows.length === 0 ? (
              <p className="muted" style={{ padding: '6px 18px 18px', fontSize: '0.875rem' }}>
                {filter === 'undone'
                  ? 'Nothing was undone. Everyone kept to the rules.'
                  : 'Nothing on the board yet. Changes show up here a moment after they happen.'}
              </p>
            ) : (
              <ul>
                {rows.map((r) => (
                  <li
                    key={`${r.seq}-${r.badge}`}
                    className="row"
                    style={{
                      display: 'flex',
                      gap: 10,
                      alignItems: 'flex-start',
                      padding: '10px 18px',
                      fontSize: '0.875rem',
                    }}
                  >
                    <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)', width: 64, flex: 'none' }}>
                      {hms(r.at)}
                    </span>
                    <span className={`badge ${BADGE_CLASS[r.badge] ?? 'a-update'}`}>{r.badge}</span>
                    <span style={{ flex: 1 }}>{r.text}</span>
                    <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                      #{r.seq.toLocaleString('en-IN')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {activity.hasNextPage && (
              <div style={{ padding: 14, textAlign: 'center' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={activity.isFetchingNextPage}
                  onClick={() => void activity.fetchNextPage()}
                >
                  {activity.isFetchingNextPage ? 'Loading…' : 'Show older'}
                </button>
              </div>
            )}
          </section>
          <div
            style={{
              flex: '1 1 340px',
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 20,
            }}
          >
            <section className="card" style={{ overflow: 'hidden' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '18px 18px 8px',
                }}
              >
                <span className="label">Erased items</span>
                <button
                  type="button"
                  className="btn btn-m btn-sm"
                  disabled={busy || groups.length === 0}
                  onClick={() => void restore(groups.flatMap((g) => g.elementIds))}
                >
                  Restore all
                </button>
              </div>
              {erased.error ? (
                <ErrorBox error={erased.error} onRetry={() => void erased.refetch()} />
              ) : groups.length === 0 ? (
                <p className="muted" style={{ padding: '6px 18px 18px', fontSize: '0.875rem' }}>
                  Nothing erased. Erased items are only hidden, never deleted.
                </p>
              ) : (
                <ul>
                  {groups.map((g) => (
                    <li
                      key={g.key}
                      className="row pop"
                      style={{
                        display: 'flex',
                        gap: 10,
                        alignItems: 'center',
                        padding: '10px 18px',
                        fontSize: '0.875rem',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600 }}>{g.what}</div>
                        <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                          {g.meta}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => void restore(g.elementIds)}
                      >
                        Restore
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card" style={{ overflow: 'hidden' }}>
              <div className="label" style={{ padding: '18px 18px 8px' }}>
                Who can draw
              </div>
              {people.error ? (
                <ErrorBox error={people.error} onRetry={() => void people.refetch()} />
              ) : (people.data ?? []).length === 0 ? (
                <p className="muted" style={{ padding: '6px 18px 8px', fontSize: '0.875rem' }}>
                  Nobody has joined the class yet.
                </p>
              ) : (
                <ul>
                  {people.data!.map((p) => (
                    <li
                      key={p.userId}
                      className="row"
                      style={{
                        display: 'flex',
                        gap: 10,
                        alignItems: 'center',
                        padding: '10px 18px',
                        fontSize: '0.875rem',
                      }}
                    >
                      <span style={{ flex: 1, fontWeight: 600 }}>{p.name}</span>
                      <span
                        className="badge"
                        style={
                          p.blocked
                            ? {
                                background: 'var(--danger-bg)',
                                borderColor: 'rgba(255,91,58,.5)',
                                color: 'var(--danger)',
                              }
                            : {
                                background: 'var(--lime)',
                                borderColor: 'var(--ink)',
                                color: 'var(--ink)',
                              }
                        }
                      >
                        {p.blocked ? 'blocked' : 'can draw'}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        aria-label={`${p.blocked ? 'Allow' : 'Block'} ${p.name}`}
                        onClick={() =>
                          void act(
                            p.blocked ? Ev.canvasUnblock : Ev.canvasBlock,
                            { userId: p.userId },
                            p.blocked ? 'allow drawing' : 'block',
                          )
                        }
                      >
                        {p.blocked ? 'Allow' : 'Block'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="muted" style={{ padding: '8px 18px 16px', fontSize: 'var(--fs-xs)' }}>
                A blocked person still sees the board. Their changes are undone on their screen.
              </p>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useMe } from '../../app/auth';
import { useOverlay } from '../../components/overlay';
import { ErrorBox, Spinner } from '../../components/ui';
import { api, ApiError, downloadFile } from '../../lib/api';
import { useRecap } from './attendanceApi';
import { replayBounds } from './replayBounds';

const RecapReplay = lazy(() => import('../canvas/RecapReplay'));
const TICK_MS = 900;
const IST = 'Asia/Kolkata';

/** MeetingRecap — `/meetings/:id/recap` ("After-class pack"). Attendance figures are teacher-only. */
export function MeetingRecapPage() {
  const { id = '' } = useParams<{ id: string }>();
  const me = useMe();
  const { toast } = useOverlay();
  const qc = useQueryClient();
  const q = useRecap(id);
  const r = q.data;
  const [step, setStep] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 4>(1);
  // Clamped: a class with an empty board has no steps (it used to show "-1 / -1").
  const { last, at, empty, canPlay } = replayBounds(r?.replay.steps.length ?? 0, step);

  // Autoplay stops at the end (the design looped forever; stopping lets people read the final board).
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setStep((s) => {
        const cur = s ?? last;
        if (cur >= last) {
          setPlaying(false);
          return last;
        }
        return cur + 1;
      });
    }, TICK_MS / speed);
    return () => clearInterval(t);
  }, [playing, speed, last]);

  const visible = useMemo(() => {
    const set = new Set<string>();
    if (!r) return set;
    for (const s of r.replay.steps.slice(0, at + 1)) {
      s.show.forEach((x) => set.add(x));
      s.hide.forEach((x) => set.delete(x));
    }
    return set;
  }, [r, at]);

  const autoPost = useMutation({
    mutationFn: (on: boolean) =>
      api('/me/settings', { method: 'PUT', body: { facultyDefaults: { postRecapToChat: on } } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['recap', id] });
      void qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (e) => toast((e as Error).message, 'bad'),
  });

  const back = me.role === 'STUDENT' ? '/meetings' : '/faculty/meetings';
  if (q.isLoading) return <Spinner label="Opening the after-class pack…" />;
  const err = q.error as ApiError | null;
  if (err?.code === 'SECTION_RESTRICTED' || err?.status === 403 || err?.status === 404)
    return <Navigate to={back} replace />;
  if (err?.status === 409)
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
        <div className="dlg" style={{ maxWidth: 460, padding: 28, textAlign: 'center' }}>
          <h2 style={{ fontSize: 'var(--fs-section-title)', fontWeight: 600 }}>The pack is not ready yet.</h2>
          <p className="muted" style={{ marginTop: 8 }}>
            {err.message}
          </p>
          <Link to={back} className="btn btn-p" style={{ marginTop: 16 }}>
            Back to meetings
          </Link>
        </div>
      </div>
    );
  if (q.error || !r) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;

  const ended = r.meeting.endedAt ? new Date(r.meeting.endedAt) : null;
  const date = new Date(r.meeting.startedAt ?? r.meeting.endedAt ?? Date.now()).toLocaleDateString(
    'en-GB',
    { weekday: 'short', day: 'numeric', month: 'short', timeZone: IST },
  );
  const finalBoard = r.replay.elements.filter((e) =>
    visibleAtEnd(r.replay.steps).has(String(e.id)),
  );
  const exportAs = async (kind: 'png' | 'svg' | 'pdf') => {
    const { exportElements } = await import('../canvas/canvasExport');
    if (!(await exportElements(finalBoard, kind, r.meeting.title)))
      toast('The board was empty at the end of class.', 'bad');
  };
  const seg = (on: boolean) => ({
    height: 30,
    border: 0,
    borderRadius: 8,
    padding: '0 12px',
    fontSize: 'var(--fs-xs)',
    fontWeight: 700,
    cursor: 'pointer',
    background: on ? 'var(--ink)' : 'transparent',
    color: on ? 'var(--lime)' : 'var(--ink)',
  });
  const dl = (label: string, meta: string, onClick: () => void, disabled = false) => (
    <button
      key={label}
      type="button"
      className="btn btn-g"
      disabled={disabled}
      onClick={onClick}
      style={{ width: '100%', justifyContent: 'space-between', display: 'flex' }}
    >
      <span>{label}</span>
      <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
        {meta}
      </span>
    </button>
  );

  return (
    <div style={{ minHeight: '100vh', background: 'var(--paper)' }}>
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
        <Link
          to={back}
          className="mono"
          style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, textDecoration: 'none' }}
        >
          ← Meetings
        </Link>
        <span style={{ width: 2, height: 20, background: 'rgba(21,22,28,.2)' }} />
        <span style={{ fontWeight: 700 }}>
          {r.meeting.title} · {date}
        </span>
        {ended && (
          <span className="badge b-mute" style={{ marginLeft: 'auto' }}>
            ended{' '}
            {ended.toLocaleTimeString('en-GB', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
              timeZone: IST,
            })}
          </span>
        )}
      </header>
      <main style={{ padding: '32px 24px', maxWidth: 1280, margin: '0 auto' }}>
        <h1 style={{ fontSize: 'var(--fs-title)', fontWeight: 600 }}>
          After-class <span className="hl">pack</span>
        </h1>
        <p
          className="disp"
          style={{ fontSize: '1.125rem', fontStyle: 'italic', color: 'var(--ink-2)', marginTop: 4 }}
        >
          The board, step by step.
          {r.pack.posted ? ' Notes and highlights went to the section chat.' : ''}
        </p>

        <section className="card" style={{ marginTop: 20, overflow: 'hidden' }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: 10,
              padding: '14px 18px',
              borderBottom: '2px solid var(--ink)',
            }}
          >
            <span className="label" style={{ whiteSpace: 'nowrap' }}>Canvas replay</span>
            <span className="mono" aria-live="polite" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {r.replay.steps[at]?.label}
            </span>
          </div>
          <div className="cv-stage" style={{ height: 'clamp(240px, 60vw, 380px)', position: 'relative' }}>
            {r.replay.elements.length === 0 ? (
              <div
                style={{ height: '100%', display: 'grid', placeItems: 'center' }}
                className="muted"
              >
                Nobody drew on the board in this class.
              </div>
            ) : (
              <Suspense
                fallback={
                  <div
                    className="mono muted"
                    style={{ height: '100%', display: 'grid', placeItems: 'center' }}
                  >
                    Loading the board…
                  </div>
                }
              >
                <RecapReplay elements={r.replay.elements} visible={visible} />
              </Suspense>
            )}
          </div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 12,
              padding: '12px 18px',
              borderTop: '2px solid var(--ink)',
            }}
          >
            <button
              type="button"
              className="btn btn-p btn-sm"
              style={{ width: 92 }}
              disabled={!canPlay}
              onClick={() => {
                if (!playing && at >= last) setStep(0);
                setPlaying((p) => !p);
              }}
            >
              {playing ? 'Pause' : 'Play'}
            </button>
            <input
              type="range"
              min={0}
              max={last}
              value={at}
              disabled={empty}
              aria-label="Replay position"
              onChange={(e) => {
                setStep(Number(e.target.value));
                setPlaying(false);
              }}
              style={{ flex: 1, minWidth: 160, accentColor: 'var(--ink)' }}
            />
            <span className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
              {at} / {last}
            </span>
            <div
              role="radiogroup"
              aria-label="Replay speed"
              style={{
                display: 'inline-flex',
                border: '2px solid var(--ink)',
                borderRadius: 12,
                background: '#fff',
                padding: 2,
              }}
            >
              {([1, 4] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={speed === s}
                  className="mono"
                  style={seg(speed === s)}
                  onClick={() => setSpeed(s)}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>
          {r.replay.truncated && (
            <p className="muted" style={{ fontSize: 'var(--fs-xs)', padding: '0 18px 12px' }}>
              A busy board: nearby changes are grouped so the replay stays short.
            </p>
          )}
        </section>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))',
            gap: 20,
            marginTop: 20,
          }}
        >
          <section
            className="card"
            style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div className="label" style={{ marginBottom: 4 }}>
              Downloads
            </div>
            {dl('Canvas · PDF', 'print / save', () => void exportAs('pdf'), !finalBoard.length)}
            {dl('Canvas · PNG', 'image', () => void exportAs('png'), !finalBoard.length)}
            {dl('Canvas · SVG', 'vector', () => void exportAs('svg'), !finalBoard.length)}
            {r.isTeacher &&
              dl(
                'Attendance · CSV',
                r.glance?.sessionId ? 'teacher only' : 'not taken',
                () =>
                  void downloadFile(
                    `/attendance/sessions/${r.glance!.sessionId}/export.csv`,
                    'meeting-attendance.csv',
                  ).catch((e: Error) => toast(e.message, 'bad')),
                !r.glance?.sessionId,
              )}
          </section>

          <section className="card" style={{ padding: 18 }}>
            <div className="label" style={{ marginBottom: 10 }}>
              {r.pack.conversationTitle
                ? `Posted to ${r.pack.conversationTitle} chat`
                : 'Section chat'}
            </div>
            {r.pack.posted ? (
              <div
                style={{
                  border: '2px solid var(--ink)',
                  borderRadius: 14,
                  padding: 14,
                  background: '#fff',
                }}
              >
                <div style={{ fontWeight: 700 }}>{r.pack.title}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                  <span className="badge b-ink">link</span>
                  <span className="mono" style={{ fontSize: 'var(--fs-xs)' }}>
                    board replay + downloads
                  </span>
                </div>
                {r.pack.highlights && (
                  <p className="muted" style={{ fontSize: 'var(--fs-sm)', marginTop: 8 }}>
                    Highlights: {r.pack.highlights}
                  </p>
                )}
              </div>
            ) : (
              <p className="muted" style={{ fontSize: '0.875rem' }}>
                {r.pack.conversationTitle
                  ? 'Nothing was posted for this class.'
                  : 'This class has no section chat to post to.'}
              </p>
            )}
            {r.isTeacher && r.glance && (
              <label className="tg" style={{ marginTop: 12 }}>
                Post a pack after every class
                <input
                  type="checkbox"
                  checked={r.pack.autoPost}
                  disabled={autoPost.isPending}
                  onChange={(e) => autoPost.mutate(e.target.checked)}
                />
              </label>
            )}
          </section>

          {r.glance && (
            <section className="card" style={{ padding: 18 }}>
              <div className="label" style={{ marginBottom: 10 }}>
                Class at a glance · teacher only
              </div>
              <dl
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr auto',
                  gap: '8px 12px',
                  fontSize: '0.875rem',
                }}
              >
                {(
                  [
                    [
                      'Present',
                      r.glance.sessionId ? `${r.glance.present} of ${r.glance.roster}` : '—',
                    ],
                    ['Presence check answered', r.glance.answered],
                    ['Canvas drawers', r.glance.drawers],
                    ['Changes undone by rules', r.glance.undone],
                    ['Chat messages', r.glance.chatMessages],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} style={{ display: 'contents' }}>
                    <dt>{k}</dt>
                    <dd className="mono" style={{ fontWeight: 700, textAlign: 'right' }}>
                      {v}
                    </dd>
                  </div>
                ))}
              </dl>
              <Link
                to={`/meetings/${r.meeting.id}/attendance`}
                className="btn btn-p"
                style={{ width: '100%', marginTop: 14 }}
              >
                Open attendance
              </Link>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

function visibleAtEnd(steps: { show: string[]; hide: string[] }[]) {
  const set = new Set<string>();
  for (const s of steps) {
    s.show.forEach((x) => set.add(x));
    s.hide.forEach((x) => set.delete(x));
  }
  return set;
}

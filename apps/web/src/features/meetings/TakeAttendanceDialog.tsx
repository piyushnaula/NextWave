import type { MeetingSummary, PresenceCheckState } from '@nextwave/shared';
import { Ev } from '@nextwave/shared';
import { useEffect, useState } from 'react';
import { Dialog } from '../../components/overlay';
import { getSocket } from '../../lib/socket';
import {
  useCountdown,
  useMeetingAttendance,
  useStopCheck,
  useTakeAttendance,
} from './attendanceApi';

type Form = {
  presenceCheck: boolean;
  answerS: 30 | 60 | 90;
  leftEarlyPct: number;
  shortStayMin: number;
  showGuests: boolean;
};

const hms = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Kolkata',
  });
const uniq = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);

function Counter({ label, n, tone }: { label: string; n: number; tone: 'lime' | 'white' | 'red' }) {
  const bg = tone === 'lime' ? 'var(--lime)' : tone === 'red' ? 'var(--danger-bg)' : '#fff';
  return (
    <div
      style={{
        border: '2px solid var(--ink)',
        borderRadius: 14,
        padding: '10px 12px',
        background: bg,
      }}
    >
      <div className="label">{label}</div>
      <div className="num" style={{ fontSize: '1.875rem' }}>
        {n}
      </div>
    </div>
  );
}

/** MeetingTakeAttendance — snapshot + "I'm here" modal over the host room. */
export function TakeAttendanceDialog({
  m,
  open,
  onClose,
  onReview,
}: {
  m: MeetingSummary;
  open: boolean;
  onClose: () => void;
  onReview: () => void;
}) {
  const view = useMeetingAttendance(m.id, open);
  const take = useTakeAttendance(m.id);
  const stop = useStopCheck(m.id);
  const [form, setForm] = useState<Form | null>(null);
  const [run, setRun] = useState<PresenceCheckState | null>(null);
  const [setupMode, setSetupMode] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const d = view.data;
  const left = useCountdown(run && !run.decidedAt ? run.deadlineAt : null, run?.serverNow);

  // Defaults once; a run already in progress (opened from another tab, page reload) takes over.
  useEffect(() => {
    if (!d) return;
    if (!form) setForm({ ...d.defaults, showGuests: true });
    const c = d.check;
    if (c && (!run || run.checkId === c.checkId)) {
      if (!c.decidedAt) setSetupMode(false);
      setRun((prev) =>
        prev && prev.checkId === c.checkId && !c.decidedAt
          ? {
              ...c,
              answered: Math.max(prev.answered, c.answered),
              recent: prev.recent.length ? prev.recent : c.recent,
            }
          : c,
      );
    }
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live counters from the server.
  useEffect(() => {
    if (!open) return;
    const s = getSocket();
    const onAnswer = (p: {
      meetingId: string;
      checkId: string;
      answered: number;
      name: string;
    }) => {
      if (p.meetingId !== m.id) return;
      setRun((r) =>
        r && r.checkId === p.checkId
          ? {
              ...r,
              answered: Math.max(r.answered, p.answered),
              recent: [p.name, ...r.recent.filter((n) => n !== p.name)].slice(0, 3),
            }
          : r,
      );
    };
    s.on(Ev.meetingPresenceAnswer, onAnswer);
    return () => void s.off(Ev.meetingPresenceAnswer, onAnswer);
  }, [open, m.id]);

  const start = () => {
    if (!form) return;
    setError(null);
    take.mutate(form, {
      onSuccess: (r) => {
        setRun(r);
        setSetupMode(false);
      },
      onError: (e) => setError((e as Error).message),
    });
  };

  const phase: 'setup' | 'live' | 'done' =
    setupMode || !run ? 'setup' : run.decidedAt ? 'done' : 'live';
  // Before the first snapshot the session roster is 0: fall back to the meeting's roster size.
  const roster = run?.rosterCount || d?.counts.roster || m.rosterCount || 0;
  const waiting = run ? Math.max(0, run.inCall - run.answered) : 0;
  const sel = (
    label: string,
    value: number,
    options: number[],
    fmt: (n: number) => string,
    on: (n: number) => void,
    title?: string,
  ) => (
    <label
      style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--fs-sm)', fontWeight: 600 }}
      title={title}
    >
      {label}
      <select
        className="input"
        value={value}
        onChange={(e) => on(Number(e.target.value))}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {fmt(o)}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <Dialog
      open={open}
      onClose={phase === 'live' ? () => undefined : onClose}
      labelledBy="ta-title"
      width={560}
    >
      {phase === 'setup' && (
        <>
          <div className="label">Meeting attendance</div>
          <h2 id="ta-title" style={{ fontSize: 'var(--fs-dialog-title)', fontWeight: 600, marginTop: 4 }}>
            Take a <span className="hl">snapshot</span>
          </h2>
          {d?.unavailable ? (
            <p className="callout warn" style={{ marginTop: 12 }}>
              {d.unavailable}
            </p>
          ) : (
            <p className="muted" style={{ marginTop: 6 }}>
              We note who is in the call now, by their GEHU login. Then compare with the{' '}
              {d?.session?.section || m.accessLabel} roster{roster ? ` (${roster})` : ''}.
            </p>
          )}
          {form && !d?.unavailable && (
            <>
              <label className="tg" style={{ marginTop: 14 }}>
                Presence check pop-up (“I’m here”)
                <input
                  type="checkbox"
                  checked={form.presenceCheck}
                  onChange={(e) => setForm({ ...form, presenceCheck: e.target.checked })}
                />
              </label>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: 10,
                  margin: '12px 0',
                }}
              >
                {sel(
                  'Answer in',
                  form.answerS,
                  [30, 60, 90],
                  (n) => `${n} s`,
                  (n) => setForm({ ...form, answerS: n as 30 | 60 | 90 }),
                )}
                {sel(
                  'Left early ok if',
                  form.leftEarlyPct,
                  uniq([70, 80, d?.defaults.leftEarlyPct ?? 70]),
                  (n) => `≥ ${n}%`,
                  (n) => setForm({ ...form, leftEarlyPct: n }),
                  'Someone who left but was here at least this share is marked for review as “left early” (not “short stay”). You decide.',
                )}
                {sel(
                  'Short stay',
                  form.shortStayMin,
                  uniq([30, 40, d?.defaults.shortStayMin ?? 40]),
                  (n) => `< ${n} min`,
                  (n) => setForm({ ...form, shortStayMin: n }),
                )}
              </div>
              <label className="tg">
                Show guests from other sections (not counted)
                <input
                  type="checkbox"
                  checked={form.showGuests}
                  onChange={(e) => setForm({ ...form, showGuests: e.target.checked })}
                />
              </label>
            </>
          )}
          {error && (
            <p className="callout bad" role="alert" style={{ marginTop: 12 }}>
              {error}
            </p>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn btn-g" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-p"
              disabled={!form || !!d?.unavailable || take.isPending}
              onClick={start}
            >
              {take.isPending ? 'Taking…' : 'Take attendance now'}
            </button>
          </div>
        </>
      )}

      {phase === 'live' && run && (
        <>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <span className="label">Snapshot taken {hms(run.startedAt)}</span>
            <span
              className="mono"
              aria-live="polite"
              style={{
                background: 'var(--lime)',
                border: '2px solid var(--ink)',
                borderRadius: 999,
                padding: '2px 10px',
                fontSize: 'var(--fs-xs)',
                fontWeight: 700,
              }}
            >
              {left} s left
            </span>
          </div>
          <h2 id="ta-title" style={{ fontSize: 'var(--fs-dialog-title)', fontWeight: 600, marginTop: 6 }}>
            Waiting for “I’m here”
          </h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 10,
              marginTop: 14,
            }}
          >
            <Counter label="Answered" n={run.answered} tone="lime" />
            <Counter label="In call, not yet" n={waiting} tone="white" />
            <Counter label="Not in call" n={run.notInCall} tone="red" />
          </div>
          <div
            style={{
              height: 12,
              borderRadius: 999,
              border: '2px solid var(--ink)',
              background: '#fff',
              marginTop: 14,
              overflow: 'hidden',
            }}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={run.inCall}
            aria-valuenow={run.answered}
          >
            <div
              style={{
                height: '100%',
                width: `${run.inCall ? Math.round((run.answered / run.inCall) * 100) : 0}%`,
                background: 'var(--ink)',
                transition: 'width .6s',
              }}
            />
          </div>
          <div className="label" style={{ marginTop: 14 }}>
            Just answered
          </div>
          <ul style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {(run.recent.length ? run.recent : ['—']).map((n) => (
              <li key={n} className="pop" style={{ fontSize: '0.875rem', fontWeight: 600 }}>
                {n !== '—' && '✓ '}
                {n}
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <button
              type="button"
              className="btn btn-g"
              disabled={stop.isPending}
              onClick={() =>
                stop.mutate(run.checkId, {
                  onSuccess: (r) => setRun(r),
                  onError: (e) => setError((e as Error).message),
                })
              }
            >
              Stop early
            </button>
            <button type="button" className="btn btn-m" onClick={onReview}>
              See result
            </button>
          </div>
        </>
      )}

      {phase === 'done' && run && (
        <>
          <div className="label">Check finished</div>
          <h2 id="ta-title" style={{ fontSize: 'var(--fs-dialog-title)', fontWeight: 600, marginTop: 6 }}>
            {run.withCheck
              ? `${run.answered} said “I’m here”.`
              : `${run.inCall} in the call → present.`}
          </h2>
          <p className="muted" style={{ marginTop: 8 }}>
            {run.withCheck && waiting > 0
              ? `${waiting} in the call did not answer → “review”. `
              : ''}
            {run.neverJoined} never joined → “absent”. You decide the rest.
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
            <button type="button" className="btn btn-g" onClick={() => setSetupMode(true)}>
              Run again
            </button>
            <button type="button" className="btn btn-m" onClick={onReview}>
              Review &amp; finalize
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

import {
  CanvasMode,
  createMeetingSchema,
  MeetingAccess,
  MeetingSummary,
  PersonResult,
} from '@nextwave/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CSSProperties, ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMe } from '../../app/auth';
import { Dialog, useOverlay } from '../../components/overlay';
import { PHONE_QUERY, useMediaQuery } from '../../lib/useMediaQuery';
import { ErrorBox, FieldError, PageHeader, Segmented, ShowMoreBar, Spinner } from '../../components/ui';
import { api, ApiError, downloadFile } from '../../lib/api';
import { usePeopleSearch } from '../chat/chatApi';
import {
  CANVAS_MODE_LABEL,
  hhmm,
  inCount,
  slotLabel,
  useMeetingOptions,
  useMeetings,
  useReminder,
  weekday,
} from './meetingsApi';

function LiveBanner({ m, cta }: { m: MeetingSummary; cta: ReactNode }) {
  const meta = [
    m.myRole === 'host' ? m.accessLabel : m.host.name,
    m.startedAt ? `started ${hhmm(m.startedAt)}` : null,
    inCount(m),
    m.myRole === 'host'
      ? `canvas: ${CANVAS_MODE_LABEL[m.canvasMode]}`
      : m.camerasOffAtJoin
        ? 'cameras off by default'
        : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      className="card"
      style={{
        padding: 20,
        display: 'flex',
        flexWrap: 'wrap',
        gap: 16,
        alignItems: 'center',
        background: '#f1fcc0',
        marginBottom: 16,
      }}
    >
      <span
        className="mono"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          fontSize: 'var(--fs-xs)',
          fontWeight: 700,
          letterSpacing: '.12em',
          border: '2px solid var(--ink)',
          borderRadius: 10,
          padding: '6px 10px',
          background: '#fff',
        }}
      >
        <span className="dot red" />
        LIVE
      </span>
      <div style={{ flex: 1, minWidth: 220 }}>
        <div className="disp" style={{ fontSize: 'var(--fs-card-title)', fontWeight: 600 }}>
          {m.title}
        </div>
        <div className="muted" style={{ fontSize: '0.875rem' }}>
          {meta}
        </div>
      </div>
      {cta}
    </div>
  );
}

function Row({
  time,
  title,
  sub,
  trailing,
  timeWidth = 86,
}: {
  time?: string;
  title: string;
  sub: ReactNode;
  trailing?: ReactNode;
  timeWidth?: number;
}) {
  // Layout follows the card's width (container queries in nw.css, .meet-row): one line when wide,
  // actions on a second line when medium, time above the title when narrow (phones).
  return (
    <li className="row meet-row" style={{ ['--time-w' as string]: `${timeWidth}px` }}>
      <div className={`meet-row-in${time ? '' : ' no-time'}`}>
        {time && <span className="mono meet-row-time">{time}</span>}
        <div className="meet-row-main">
          <div style={{ fontWeight: 600 }}>{title}</div>
          <div
            className={typeof sub === 'string' && sub.includes(' min') ? 'mono muted' : 'muted'}
            style={{ fontSize: typeof sub === 'string' && sub.includes(' min') ? 'var(--fs-xs)' : 'var(--fs-sm)' }}
          >
            {sub}
          </div>
        </div>
        {trailing && <div className="meet-row-actions">{trailing}</div>}
      </div>
    </li>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="muted" style={{ padding: '6px 20px 20px', fontSize: '0.875rem' }}>
    {children}
  </p>
);

/** StudentMeetings.html — `/meetings`. */
export function StudentMeetingsPage() {
  const me = useMe();
  const list = useMeetings();
  const reminder = useReminder();
  const { toast } = useOverlay();
  const navigate = useNavigate();
  const section = me.section ? `Section ${me.section.letter}` : 'your section';
  if (list.isLoading) return <Spinner />;
  if (list.error || !list.data)
    return <ErrorBox error={list.error} onRetry={() => void list.refetch()} />;
  const { live, upcoming, ended } = list.data;
  return (
    <>
      <PageHeader
        before="My "
        highlight="meetings"
        subtitle={`Online classes for ${section} and meetings you were invited to. No link sharing needed.`}
      />
      {live.map((m) => (
        <LiveBanner
          key={m.id}
          m={m}
          cta={
            <button
              type="button"
              className="btn btn-p"
              onClick={() => navigate(`/meetings/${m.id}/room`)}
            >
              Join class
            </button>
          }
        />
      ))}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 24,
          marginTop: 8,
          alignItems: 'flex-start',
        }}
      >
        <section className="card" style={{ overflow: 'hidden', flex: '1 1 420px', minWidth: 0 }}>
          <div className="label" style={{ padding: '20px 20px 6px' }}>
            Coming up
          </div>
          {upcoming.length === 0 ? (
            <Empty>No meetings scheduled yet.</Empty>
          ) : (
            <ul>
              {upcoming.map((m) => (
                <Row
                  key={m.id}
                  time={slotLabel(m.startsAt)}
                  title={m.title}
                  sub={
                    m.access === 'INVITE'
                      ? 'invite only · you are invited'
                      : `${m.host.name} · ${m.accessLabel}`
                  }
                  trailing={
                    m.reminderOn ? (
                      <button
                        type="button"
                        className="badge b-mute"
                        style={{ cursor: 'pointer' }}
                        title="Tap to turn off"
                        onClick={() => reminder.mutate({ id: m.id, on: false })}
                      >
                        reminder on
                      </button>
                    ) : m.access === 'INVITE' ? (
                      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <span className="badge b-ok">invited</span>
                        <button
                          type="button"
                          className="btn btn-g btn-sm"
                          onClick={() =>
                            reminder.mutate(
                              { id: m.id, on: true },
                              { onError: (e) => toast((e as Error).message, 'bad') },
                            )
                          }
                        >
                          Remind me
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-g btn-sm"
                        disabled={reminder.isPending}
                        onClick={() =>
                          reminder.mutate(
                            { id: m.id, on: true },
                            { onError: (e) => toast((e as Error).message, 'bad') },
                          )
                        }
                      >
                        Remind me
                      </button>
                    )
                  }
                />
              ))}
            </ul>
          )}
        </section>
        <section className="card" style={{ overflow: 'hidden', flex: '1 1 420px', minWidth: 0 }}>
          <div className="label" style={{ padding: '20px 20px 6px' }}>
            Past classes
          </div>
          {ended.length === 0 ? (
            <Empty>Your past online classes will show here.</Empty>
          ) : (
            <ul>
              {ended.map((m) => (
                <Row
                  key={m.id}
                  title={m.title}
                  sub={
                    m.meetingMinutes == null
                      ? `${weekday(m.startsAt)} · did not take place`
                      : m.myMinutes
                        ? `${weekday(m.startedAt ?? m.startsAt)} · you were in ${m.myMinutes} of ${m.meetingMinutes} min`
                        : `${weekday(m.startedAt ?? m.startsAt)} · you did not join · ${m.meetingMinutes} min`
                  }
                  trailing={
                    m.meetingMinutes != null && (
                      <Link to={`/meetings/${m.id}/recap`} className="btn btn-g btn-sm">
                        Recap &amp; replay
                      </Link>
                    )
                  }
                />
              ))}
            </ul>
          )}
        </section>
      </div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))',
          gap: 16,
          marginTop: 24,
        }}
      >
        {[
          [
            'Only your class can join.',
            'You sign in with GEHU, so your teacher sees your real name.',
          ],
          ['Stay at your screen.', 'Your teacher may ask “Are you here?” — tap within 60 seconds.'],
          [
            'Your drawings have your name.',
            'On the shared canvas you can change only your own work.',
          ],
        ].map(([t, s]) => (
          <div
            key={t}
            style={{
              borderRadius: 14,
              border: '1px solid var(--line)',
              background: '#fff',
              padding: '14px 16px',
              fontSize: '0.875rem',
            }}
          >
            <strong>{t}</strong>
            <div className="muted" style={{ fontSize: 'var(--fs-sm)', marginTop: 4 }}>
              {s}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

const ACCESS_OPTIONS: { value: MeetingAccess; label: string; sub: string }[] = [
  { value: 'SECTION', label: 'One section', sub: 'Students of that section' },
  { value: 'COURSE', label: 'Whole course', sub: 'All years of the course' },
  { value: 'ORG', label: 'Whole GEHU', sub: 'Any verified member' },
  { value: 'INVITE', label: 'Invite only', sub: 'People you pick' },
];
const MODE_OPTIONS: { value: CanvasMode; label: string; sub: string; recommended?: boolean }[] = [
  { value: 'HOST_ONLY', label: 'Host only', sub: 'Only you draw. Others watch.' },
  {
    value: 'DRAW_ALL_EDIT_OWN',
    label: 'Everyone draws, edit own only',
    sub: 'Nobody can move or erase someone else’s work.',
    recommended: true,
  },
  { value: 'ALL_FULL', label: 'Everyone full', sub: 'Anyone edits anything. Still fully logged.' },
];

const localInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function InvitePicker({
  picked,
  setPicked,
}: {
  picked: PersonResult[];
  setPicked: (p: PersonResult[]) => void;
}) {
  const [term, setTerm] = useState('');
  const people = usePeopleSearch(term);
  return (
    <div>
      <label>
        <span className="label" style={{ display: 'block', marginBottom: 6 }}>
          Invite people
        </span>
        <input
          className="input"
          placeholder="Name or @gehu.ac.in email"
          value={term}
          maxLength={60}
          onChange={(e) => setTerm(e.target.value)}
        />
      </label>
      {term.trim().length >= 2 && (
        <ul
          style={{
            border: '2px solid var(--ink)',
            borderRadius: 12,
            marginTop: 6,
            maxHeight: 180,
            overflowY: 'auto',
            background: '#fff',
          }}
        >
          {people.data
            ?.filter((p) => !picked.some((x) => x.id === p.id))
            .map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => {
                    setPicked([...picked, p]);
                    setTerm('');
                  }}
                  style={{
                    display: 'flex',
                    width: '100%',
                    gap: 8,
                    alignItems: 'center',
                    padding: '8px 12px',
                    border: 0,
                    background: 'none',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontFamily: 'inherit',
                  }}
                >
                  <span style={{ flex: 1, fontWeight: 600 }}>{p.name}</span>
                  <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                    {p.meta}
                  </span>
                </button>
              </li>
            ))}
          {people.data?.length === 0 && (
            <li className="muted" style={{ padding: '8px 12px', fontSize: 'var(--fs-sm)' }}>
              Nobody matches.
            </li>
          )}
        </ul>
      )}
      {picked.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {picked.map((p) => (
            <span
              key={p.id}
              className="mono"
              style={{
                fontSize: 'var(--fs-xs)',
                fontWeight: 700,
                border: '2px solid var(--ink)',
                borderRadius: 8,
                padding: '3px 8px',
                background: 'var(--lime)',
                display: 'inline-flex',
                gap: 6,
              }}
            >
              {p.name}
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}
                style={{
                  border: 0,
                  background: 'none',
                  cursor: 'pointer',
                  padding: 0,
                  fontWeight: 700,
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * `inDialog` (phones): rendered inside the New meeting popup, so no card frame and no own title.
 * `onScheduled`: called after a meeting is scheduled for later (the popup closes).
 */
function NewMeetingForm({ inDialog = false, onScheduled }: { inDialog?: boolean; onScheduled?: () => void }) {
  const opts = useMeetingOptions();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useOverlay();
  const [title, setTitle] = useState('');
  const [access, setAccess] = useState<MeetingAccess>('SECTION');
  const [sectionId, setSectionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [invitees, setInvitees] = useState<PersonResult[]>([]);
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [startsAt, setStartsAt] = useState(() => localInput(new Date(Date.now() + 24 * 3600_000)));
  const [durationMin, setDuration] = useState<55 | 90 | 120>(55);
  const [canvasMode, setCanvasMode] = useState<CanvasMode | null>(null);
  const [camerasOff, setCamerasOff] = useState<boolean | null>(null);
  const [postPack, setPostPack] = useState<boolean | null>(null);
  const [touched, setTouched] = useState(false);

  const o = opts.data;
  useEffect(() => {
    if (o && !sectionId && o.sections[0]) setSectionId(o.sections[0].sectionId);
    if (o && !courseId && o.courses[0]) setCourseId(o.courses[0].id);
  }, [o]); // eslint-disable-line react-hooks/exhaustive-deps
  const section = o?.sections.find((s) => s.sectionId === sectionId);

  const body = {
    title,
    access,
    unitId:
      access === 'SECTION'
        ? sectionId || undefined
        : access === 'COURSE'
          ? courseId || undefined
          : undefined,
    subjectId:
      access === 'SECTION' && section && section.subjects.length > 1
        ? subjectId || undefined
        : undefined,
    inviteeIds: invitees.map((p) => p.id),
    startsAt: when === 'later' && startsAt ? new Date(startsAt).toISOString() : undefined,
    durationMin,
    canvasMode: canvasMode ?? o?.defaults.canvasMode ?? 'DRAW_ALL_EDIT_OWN',
    camerasOffAtJoin: camerasOff ?? o?.defaults.camerasOffAtJoin ?? true,
    postPackToChat: postPack ?? o?.defaults.postPackToChat ?? true,
  };
  const parsed = createMeetingSchema.safeParse(body);
  const err = (k: string) =>
    touched && !parsed.success
      ? parsed.error.issues.find((i) => i.path[0] === k)?.message
      : undefined;

  const create = useMutation({
    mutationFn: () =>
      api<{ id: string }>('/meetings', {
        method: 'POST',
        body: body as unknown as Record<string, unknown>,
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['meetings'] });
      if (when === 'now') navigate(`/meetings/${r.id}/room`);
      else {
        toast('Meeting scheduled. Students see it under “Coming up”.');
        setTitle('');
        setInvitees([]);
        setTouched(false);
        onScheduled?.();
      }
    },
  });

  if (opts.isLoading) return <Spinner />;
  if (!o) return <ErrorBox error={opts.error} onRetry={() => void opts.refetch()} />;
  const disabledAccess = (a: MeetingAccess) =>
    (a === 'ORG' && !o.canOrg) ||
    (a === 'COURSE' && o.courses.length === 0) ||
    (a === 'SECTION' && o.sections.length === 0);
  const mode = body.canvasMode;

  return (
    <section
      className={inDialog ? undefined : 'card'}
      aria-label={inDialog ? 'New meeting' : undefined}
      style={{
        padding: inDialog ? 0 : 24,
        flex: '1 1 360px',
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 18,
      }}
    >
      {!inDialog && <h2 style={{ fontSize: 'var(--fs-card-title)', fontWeight: 600 }}>New meeting</h2>}
      <label>
        <span className="label" style={{ display: 'block', marginBottom: 6 }}>
          Title
        </span>
        <input
          className="input"
          placeholder="DBMS · Transactions and ACID"
          value={title}
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
        />
        <FieldError>{err('title')}</FieldError>
      </label>
      <div>
        <div className="label" style={{ marginBottom: 8 }} id="who">
          Who can join
        </div>
        <div
          role="radiogroup"
          aria-labelledby="who"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}
        >
          {ACCESS_OPTIONS.map((a) => {
            const on = access === a.value;
            const off = disabledAccess(a.value);
            return (
              <button
                key={a.value}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={off}
                title={
                  off
                    ? a.value === 'ORG'
                      ? 'Heads and admins only'
                      : a.value === 'COURSE'
                        ? 'For heads of a course'
                        : 'You have no sections'
                    : undefined
                }
                onClick={() => setAccess(a.value)}
                style={{
                  textAlign: 'left',
                  cursor: off ? 'not-allowed' : 'pointer',
                  opacity: off ? 0.5 : 1,
                  borderRadius: 12,
                  padding: '10px 12px',
                  fontFamily: 'inherit',
                  color: 'var(--ink)',
                  border: '2px solid var(--ink)',
                  transition: 'all .15s',
                  background: on ? 'var(--lime)' : '#fff',
                  boxShadow: on ? '3px 3px 0 var(--ink)' : 'none',
                }}
              >
                <span style={{ display: 'block', fontWeight: 700, fontSize: '0.875rem' }}>{a.label}</span>
                <span className="muted" style={{ display: 'block', fontSize: 'var(--fs-xs)', marginTop: 2 }}>
                  {a.sub}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {access === 'INVITE' && (
        <div>
          <InvitePicker picked={invitees} setPicked={setInvitees} />
          <FieldError>{err('inviteeIds')}</FieldError>
        </div>
      )}
      {access === 'SECTION' && (
        <>
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Section
            </span>
            <select
              className="input"
              value={sectionId}
              onChange={(e) => {
                setSectionId(e.target.value);
                setSubjectId('');
              }}
            >
              {o.sections.map((s) => (
                <option key={s.sectionId} value={s.sectionId}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          {section && section.subjects.length > 1 && (
            <label>
              <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                Subject
              </span>
              <select
                className="input"
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
              >
                <option value="">Pick the subject (for attendance)</option>
                {section.subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {access === 'COURSE' && (
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Course
          </span>
          <select className="input" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            {o.courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div>
        <div className="label" style={{ marginBottom: 8 }}>
          When
        </div>
        <Segmented
          label="When"
          value={when}
          onChange={setWhen}
          options={[
            { value: 'now', label: 'Start now' },
            { value: 'later', label: 'Schedule' },
          ]}
        />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        {when === 'later' && (
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Starts
            </span>
            <input
              className="input"
              type="datetime-local"
              value={startsAt}
              min={localInput(new Date())}
              onChange={(e) => setStartsAt(e.target.value)}
            />
            <FieldError>{err('startsAt')}</FieldError>
          </label>
        )}
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Length
          </span>
          <select
            className="input"
            value={durationMin}
            onChange={(e) => setDuration(Number(e.target.value) as 55 | 90 | 120)}
          >
            <option value={55}>55 min</option>
            <option value={90}>90 min</option>
            <option value={120}>2 hours</option>
          </select>
        </label>
      </div>
      <div>
        <div className="label" style={{ marginBottom: 8 }}>
          Canvas mode at start
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {MODE_OPTIONS.map((m) => (
            <label
              key={m.value}
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'flex-start',
                border: '2px solid var(--ink)',
                borderRadius: 12,
                padding: '10px 12px',
                background: mode === m.value ? '#f1fcc0' : '#fff',
                fontSize: '0.875rem',
                boxShadow: mode === m.value ? '3px 3px 0 var(--ink)' : 'none',
                cursor: 'pointer',
              }}
            >
              <input
                type="radio"
                name="mode"
                checked={mode === m.value}
                onChange={() => setCanvasMode(m.value)}
                style={{ accentColor: 'var(--ink)', marginTop: 3 }}
              />
              <span>
                <strong>{m.label}</strong>
                {m.recommended && (
                  <span className="badge b-ink" style={{ marginLeft: 4 }}>
                    recommended
                  </span>
                )}
                <span className="muted" style={{ display: 'block', fontSize: 'var(--fs-xs)' }}>
                  {m.sub}
                </span>
              </span>
            </label>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.875rem' }}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={body.camerasOffAtJoin}
            onChange={(e) => setCamerasOff(e.target.checked)}
            style={{ width: 17, height: 17, accentColor: 'var(--ink)' }}
          />
          Student cameras off at join
        </label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={body.postPackToChat}
            onChange={(e) => setPostPack(e.target.checked)}
            style={{ width: 17, height: 17, accentColor: 'var(--ink)' }}
          />
          Post recap to section chat after class
        </label>
      </div>
      <FieldError>{(create.error as ApiError | null)?.message}</FieldError>
      <button
        type="button"
        className="btn btn-p"
        style={{ width: '100%' }}
        disabled={create.isPending}
        onClick={() => {
          setTouched(true);
          if (parsed.success) create.mutate();
        }}
      >
        {create.isPending ? 'Creating…' : when === 'now' ? 'Create and start' : 'Create meeting'}
      </button>
    </section>
  );
}

/** Meetings.html — `/faculty/meetings` (faculty, head, admin). */
/** Ended meetings open short so the left column stays level with the New meeting form. */
const ENDED_STEP = 5;
/** Coming up / Ended: header fixed, list scrolls, Show more pinned at the bottom. */
const HALF_CARD: CSSProperties = { overflow: 'hidden', minHeight: 0, display: 'flex', flexDirection: 'column' };
const HALF_LIST: CSSProperties = { flex: '1 1 auto', minHeight: 0, overflowY: 'auto' };

export function FacultyMeetingsPage() {
  const me = useMe();
  const list = useMeetings();
  const navigate = useNavigate();
  const { toast, confirm } = useOverlay();
  const qc = useQueryClient();
  const [endedShown, setEndedShown] = useState(ENDED_STEP);
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/meetings/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['meetings'] }),
    onError: (e) => toast((e as Error).message, 'bad'),
  });
  const copy = (id: string) =>
    void navigator.clipboard
      .writeText(`${window.location.origin}/meetings/${id}/room`)
      .then(() => toast('Link copied. It still needs a GEHU sign-in and the right class.'));
  const ics = (m: MeetingSummary) =>
    void downloadFile(`/meetings/${m.id}/calendar.ics`, 'meeting.ics').catch((e: Error) =>
      toast(e.message, 'bad'),
    );
  const data = list.data;
  const upcoming = useMemo(() => data?.upcoming ?? [], [data]);
  // Phones: "+ New meeting" beside the title opens the form in a popup; wider screens keep it inline.
  const isPhone = useMediaQuery(PHONE_QUERY);
  const canCreate = me.role !== 'STUDENT';
  const [newOpen, setNewOpen] = useState(false);

  return (
    <>
      <div className="head-inline">
        <PageHeader
          before="Meet"
          highlight="ings"
          subtitle="Closed online classes. A link alone never lets an outsider in."
          actions={
            isPhone && canCreate ? (
              <button type="button" className="btn btn-p btn-sm" aria-haspopup="dialog" onClick={() => setNewOpen(true)}>
                + New meeting
              </button>
            ) : undefined
          }
        />
      </div>
      {isPhone && canCreate && (
        <Dialog open={newOpen} onClose={() => setNewOpen(false)} title="New meeting" labelledBy="new-meeting-title" width={560}>
          <NewMeetingForm inDialog onScheduled={() => setNewOpen(false)} />
        </Dialog>
      )}
      {list.isLoading ? (
        <Spinner />
      ) : list.error || !data ? (
        <ErrorBox error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        data.live.map((m) => (
          <LiveBanner
            key={m.id}
            m={m}
            cta={
              <button
                type="button"
                className="btn btn-p"
                onClick={() => navigate(`/meetings/${m.id}/room`)}
              >
                {m.myRole === 'host' ? 'Rejoin as host' : 'Join'}
              </button>
            }
          />
        ))
      )}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 24,
          // Stretch: the left column is as tall as the New meeting form, and Ended fills it.
          alignItems: 'stretch',
          marginTop: 8,
        }}
      >
        <div
          className="meet-col"
          style={{
            flex: '2 1 520px',
            minWidth: 0,
            // Two equal rows: Coming up and Ended each take half of the column, which is
            // stretched to the New meeting form's height. Longer lists scroll inside their card.
            // Stacked on phones, both rows take the taller card's height, nothing is cut off.
            display: 'grid',
            gridTemplateRows: 'minmax(0, 1fr) minmax(0, 1fr)',
            gap: 24,
          }}
        >
          <section className="card" style={HALF_CARD}>
            <div className="label" style={{ padding: '20px 20px 6px' }}>
              Coming up
            </div>
            {upcoming.length === 0 ? (
              <Empty>Nothing scheduled. Create a meeting on the right.</Empty>
            ) : (
              <ul style={HALF_LIST}>
                {upcoming.map((m) => {
                  const mine = m.myRole === 'host';
                  return (
                    <Row
                      key={m.id}
                      timeWidth={92}
                      time={slotLabel(m.startsAt)}
                      title={m.title}
                      sub={mine ? m.accessLabel : `${m.accessLabel} · hosted by ${m.host.name}`}
                      trailing={
                        <span
                          style={{
                            display: 'flex',
                            gap: 8,
                            alignItems: 'center',
                            flexWrap: 'wrap',
                          }}
                        >
                          {!mine && <span className="badge b-mute">{m.myRole}</span>}
                          <span className="badge b-mute" title="Canvas mode at start">
                            {CANVAS_MODE_LABEL[m.canvasMode]}
                          </span>
                          {mine ? (
                            <>
                              <button
                                type="button"
                                className="btn btn-g btn-sm"
                                onClick={() => copy(m.id)}
                              >
                                Copy link
                              </button>
                              <button
                                type="button"
                                className="btn btn-p btn-sm"
                                onClick={() => navigate(`/meetings/${m.id}/room`)}
                              >
                                Start
                              </button>
                              <button
                                type="button"
                                className="btn btn-g btn-sm"
                                aria-label={`Cancel ${m.title}`}
                                onClick={async () => {
                                  if (
                                    await confirm({
                                      title: `Cancel “${m.title}”?`,
                                      body: 'It disappears from everyone’s list.',
                                      confirmLabel: 'Cancel meeting',
                                      danger: true,
                                    })
                                  )
                                    cancel.mutate(m.id);
                                }}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-g btn-sm"
                              onClick={() => ics(m)}
                            >
                              Add to calendar
                            </button>
                          )}
                        </span>
                      }
                    />
                  );
                })}
              </ul>
            )}
          </section>
          <section className="card" style={HALF_CARD}>
            <div className="label" style={{ padding: '20px 20px 6px' }}>
              Ended
            </div>
            {!data || data.ended.length === 0 ? (
              <Empty>Ended meetings show here with their recap.</Empty>
            ) : (
              <ul style={HALF_LIST}>
                {data.ended.slice(0, endedShown).map((m) => (
                  <Row
                    key={m.id}
                    timeWidth={92}
                    time={slotLabel(m.startedAt ?? m.startsAt)}
                    title={m.title}
                    sub={`${m.accessLabel}${m.meetingMinutes ? ` · ${m.meetingMinutes} min` : ' · did not start'}${m.myRole !== 'host' ? ` · ${m.host.name}` : ''}`}
                    trailing={
                      m.meetingMinutes != null && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          {m.attendanceSessionId && (
                            <Link to={`/meetings/${m.id}/attendance`} className="btn btn-g btn-sm">
                              Attendance
                            </Link>
                          )}
                          <Link to={`/meetings/${m.id}/recap`} className="btn btn-g btn-sm">
                            Recap
                          </Link>
                        </div>
                      )
                    }
                  />
                ))}
              </ul>
            )}
            {data && data.ended.length > ENDED_STEP && (
              <ShowMoreBar
                shown={Math.min(endedShown, data.ended.length)}
                total={data.ended.length}
                noun="meetings"
                step={ENDED_STEP}
                onLess={() => setEndedShown(ENDED_STEP)}
                onMore={() => setEndedShown((n) => n + ENDED_STEP)}
              />
            )}
          </section>
        </div>
        {canCreate && !isPhone && <NewMeetingForm />}
      </div>
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 16 }}>
        Students see these under <Link to="/meetings">My meetings</Link>.
      </p>
    </>
  );
}

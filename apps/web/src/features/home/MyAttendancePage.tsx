import type { AppealReasonCode } from '@nextwave/shared';
import { APPEAL_REASONS } from '@nextwave/shared';
import { FormEvent, RefObject, useLayoutEffect, useRef, useState } from 'react';
import {
  Badge,
  ErrorBox,
  PageHeader,
  ProgressBar,
  RecordBadge,
  Segmented,
  Spinner,
  StatTile,
} from '../../components/ui';
import { downloadFile } from '../../lib/api';
import { useOverlay } from '../../components/overlay';
import { useCreateAppeal, useMyAttendance } from '../reports/reportsApi';
import { modeLabel } from '../faculty/sessionApi';
import { stackTable } from '../../lib/stackTable';

const IST = 'Asia/Kolkata';
const when = (iso: string) =>
  `${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: IST })} ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: IST })}`;
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: IST });

/** Every record row has this height (the reason is clamped to two lines), so pages fit exactly. */
const ROW_H = 56;
/** Rows per page when the side column wraps below the records (phones, narrow windows). */
const STACKED_PAGE = 8;
const MIN_PAGE = 4;
const MAX_PAGE = 20;

/**
 * Rows that fit beside the side column: the records card ends where the side column ends, and
 * shows as many whole rows as fit there. Recomputed when the side column changes height (the
 * appeal form opens, a message appears) or the window resizes.
 */
function useFittedPageSize(
  card: RefObject<HTMLElement>,
  side: RefObject<HTMLElement>,
  chrome: RefObject<HTMLElement>[],
  ready: boolean,
) {
  const [size, setSize] = useState(STACKED_PAGE);
  useLayoutEffect(() => {
    if (!ready || !card.current || !side.current) return;
    const fit = () => {
      const c = card.current;
      const s = side.current;
      if (!c || !s) return;
      const sideBySide = Math.abs(c.offsetTop - s.offsetTop) < 4;
      if (!sideBySide) return setSize(STACKED_PAGE);
      // Header + column titles + pager + the card's 2px borders.
      const used = chrome.reduce((n, r) => n + (r.current?.offsetHeight ?? 0), 0) + 4;
      const rows = Math.floor((s.offsetHeight - used) / (ROW_H + 1));
      setSize(Math.min(MAX_PAGE, Math.max(MIN_PAGE, rows)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(side.current);
    if (card.current.parentElement) ro.observe(card.current.parentElement);
    return () => ro.disconnect();
    // The refs are stable; `ready` flips once the data (and so the DOM) is there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  return size;
}

function PageButton({
  dir,
  disabled,
  onClick,
}: {
  dir: 'newer' | 'older';
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="btn btn-g btn-sm"
      style={{ width: 34, padding: 0, justifyContent: 'center' }}
      disabled={disabled}
      onClick={onClick}
      aria-label={dir === 'newer' ? 'Newer records' : 'Older records'}
      title={dir === 'newer' ? 'Newer records' : 'Older records'}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={dir === 'newer' ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6'} />
      </svg>
    </button>
  );
}

/** MyAttendance — `/attendance/me`. Every decision with its reason, and appeals. */
export function MyAttendancePage() {
  const q = useMyAttendance();
  const create = useCreateAppeal();
  const { toast } = useOverlay();
  const [filter, setFilter] = useState<'all' | 'problems'>('all');
  const [sessionId, setSessionId] = useState('');
  const [reason, setReason] = useState<AppealReasonCode | ''>('');
  const [details, setDetails] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const [first, setFirst] = useState(0);
  const recordsRef = useRef<HTMLElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const theadRef = useRef<HTMLTableSectionElement>(null);
  const pagerRef = useRef<HTMLDivElement>(null);
  const pageSize = useFittedPageSize(recordsRef, asideRef, [headRef, theadRef, pagerRef], !!q.data);

  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  const v = q.data;
  const s = v.summary;
  const eligible = v.records.filter((r) => r.appeal === 'CAN');
  const shown =
    filter === 'all'
      ? v.records
      : v.records.filter((r) => r.status === 'REVIEW' || r.status === 'ABSENT');
  // Keep the first visible record in view when the page size changes; clamp past the end.
  const lastStart = Math.max(0, Math.floor((shown.length - 1) / pageSize) * pageSize);
  const start = Math.min(Math.floor(first / pageSize) * pageSize, lastStart);
  const page = shown.slice(start, start + pageSize);
  const appealOpenAbsent = v.records.filter(
    (r) => r.status === 'ABSENT' && r.appeal === 'OPEN',
  ).length;

  const pick = (id: string) => {
    setSessionId(id);
    setSent(false);
    setError(null);
    form.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    form.current?.querySelector<HTMLSelectElement>('select')?.focus();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!sessionId || !reason) return setError('Pick the class and a reason.');
    if (details.trim().length < 5) return setError('Tell the teacher a little more.');
    create.mutate(
      { sessionId, reasonCode: reason, details: details.trim() },
      {
        onSuccess: () => {
          setSent(true);
          setSessionId('');
          setReason('');
          setDetails('');
        },
        onError: (err) => setError((err as Error).message),
      },
    );
  };

  return (
    <>
      <PageHeader
        before="My "
        highlight="attendance"
        subtitle="Every decision, with the reason. If something looks wrong, raise an appeal."
        actions={
          <button
            type="button"
            className="btn btn-g"
            onClick={() =>
              void downloadFile('/attendance/me/export.csv', 'my-attendance.csv').catch(
                (e: Error) => toast(e.message, 'bad'),
              )
            }
          >
            Download my record (CSV)
          </button>
        }
      />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))',
          gap: 16,
        }}
      >
        <StatTile
          label="Overall"
          value={s.total ? `${s.percent}%` : '—'}
          sub={s.total ? (s.below ? `below ${v.limit}%` : `above ${v.limit}% ✓`) : 'no classes yet'}
          subTone={s.below ? 'bad' : 'ok'}
        />
        <StatTile label="Present" value={s.present} sub={`of ${s.total} classes`} subTone="muted" />
        <StatTile
          label="Under review"
          value={s.review}
          valueColor={s.review ? 'var(--warn)' : undefined}
          sub="teacher will decide"
          subTone="muted"
        />
        <StatTile
          label="Absent"
          value={s.absent}
          valueColor={s.absent ? 'var(--danger)' : undefined}
          sub={
            appealOpenAbsent
              ? `${appealOpenAbsent} appeal${appealOpenAbsent === 1 ? '' : 's'} open`
              : 'no appeal open'
          }
          subTone="muted"
        />
        <StatTile label="Excused" value={s.excused} sub={s.excusedNote ?? 'none'} subTone="muted" />
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(220px, 100%), 1fr))',
          gap: 16,
          marginTop: 24,
        }}
      >
        {v.subjects.map((x) => (
          <div
            key={x.subjectId}
            className="card lift"
            style={{ padding: 18, background: x.below ? 'var(--danger-bg)' : undefined }}
          >
            <div style={{ fontWeight: 700 }}>{x.shortName}</div>
            <div className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
              {x.teacher ?? '—'}
            </div>
            <div
              className="num"
              style={{ fontSize: '2.5rem', color: x.below ? 'var(--danger)' : undefined }}
            >
              {x.percent}%
            </div>
            <ProgressBar pct={x.percent} danger={x.below} />
            <div className="mono muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 8 }}>
              {x.below
                ? `below ${v.limit}% · attend next ${x.classesNeeded}`
                : `${x.present} of ${x.total} · ${x.canMiss > 0 ? `can miss ${x.canMiss}` : 'can miss 0'}`}
            </div>
          </div>
        ))}
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 24,
          marginTop: 24,
          alignItems: 'stretch',
        }}
      >
        {/* Stretches to the side column's height; the page size is fitted to that space. */}
        <section
          ref={recordsRef}
          className="card"
          style={{
            flex: '2 1 560px',
            minWidth: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
          }}
          aria-label="All records"
        >
          <div
            ref={headRef}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '16px 18px',
            }}
          >
            <span className="label">All records</span>
            <Segmented
              size="var(--ctl-sm)"
              label="Show"
              value={filter}
              onChange={(f) => {
                setFilter(f);
                setFirst(0);
              }}
              options={[
                { value: 'all', label: 'All' },
                { value: 'problems', label: 'Only problems' },
              ]}
            />
          </div>
          <div style={{ overflowX: 'auto', flex: 1 }}>
            <table className="tbl-stack" ref={stackTable}
              style={{ width: '100%', minWidth: 560, borderCollapse: 'collapse', fontSize: '0.875rem' }}
            >
              <thead ref={theadRef}>
                <tr className="label" style={{ textAlign: 'left' }}>
                  {['When', 'Subject', 'Mode', 'Status', 'Why (plain words)', ''].map((h) => (
                    <th
                      key={h || 'action'}
                      data-nolabel={h === 'Subject' ? '' : undefined}
                      style={{
                        padding: '8px 12px',
                        borderBottom: '1px solid var(--line)',
                        verticalAlign: 'bottom',
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="muted" style={{ padding: 18, textAlign: 'center' }}>
                      {filter === 'problems'
                        ? 'No problems — nothing under review or absent.'
                        : 'No classes counted yet this semester.'}
                    </td>
                  </tr>
                ) : (
                  page.map((r) => (
                    <tr key={r.sessionId} style={{ borderBottom: '1px solid var(--line)' }}>
                      <td
                        className="mono"
                        style={{
                          padding: '0 12px',
                          height: ROW_H,
                          fontSize: 'var(--fs-xs)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {when(r.at)}
                      </td>
                      <td style={{ padding: '0 12px', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {r.subject}
                      </td>
                      <td style={{ padding: '0 12px', whiteSpace: 'nowrap' }}>{modeLabel(r)}</td>
                      <td style={{ padding: '0 12px' }}>
                        <RecordBadge status={r.status} />
                      </td>
                      <td style={{ padding: '0 12px' }} className="muted">
                        {/* Two lines at most, so every row is the same height; full text on hover. */}
                        <span
                          title={r.reason}
                          style={{
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden',
                            lineHeight: '20px',
                          }}
                        >
                          {r.reason}
                        </span>
                      </td>
                      <td style={{ padding: '0 12px', whiteSpace: 'nowrap' }}>
                        {r.appeal === 'CAN' ? (
                          <button
                            type="button"
                            className="btn btn-g btn-sm"
                            onClick={() => pick(r.sessionId)}
                            aria-label={`Appeal ${r.subject} ${when(r.at)}`}
                          >
                            Appeal
                          </button>
                        ) : r.appeal === 'OPEN' ? (
                          <Badge tone="blue">appeal open</Badge>
                        ) : r.appeal === 'ACCEPTED' ? (
                          <Badge tone="ok">accepted</Badge>
                        ) : r.appeal === 'REJECTED' ? (
                          <Badge tone="bad">rejected</Badge>
                        ) : null}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {shown.length > 0 && (
            <div
              ref={pagerRef}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 18px',
                borderTop: '1px solid var(--line)',
              }}
            >
              <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }} aria-live="polite">
                {start + 1}–{start + page.length} of {shown.length} · newest first
              </span>
              <span style={{ display: 'inline-flex', gap: 8 }}>
                <PageButton
                  dir="newer"
                  disabled={start === 0}
                  onClick={() => setFirst(Math.max(0, start - pageSize))}
                />
                <PageButton
                  dir="older"
                  disabled={start + pageSize >= shown.length}
                  onClick={() => setFirst(start + pageSize)}
                />
              </span>
            </div>
          )}
        </section>

        <aside
          ref={asideRef}
          style={{
            flex: '1 1 320px',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 20,
            // Natural height: it is what the records card measures itself against.
            alignSelf: 'flex-start',
          }}
        >
          <section className="card" style={{ padding: 20 }}>
            <div className="label">Raise an appeal</div>
            <h2 style={{ fontSize: 'var(--fs-section-title)', fontWeight: 600, marginTop: 4 }}>
              I was <span className="hl">present.</span>
            </h2>
            {eligible.length === 0 ? (
              <p className="muted" style={{ marginTop: 8, fontSize: '0.875rem' }}>
                Nothing to appeal: appeals are for classes marked “review” or “absent” in the last
                two weeks.
              </p>
            ) : (
              <form
                ref={form}
                onSubmit={submit}
                style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}
                noValidate
              >
                <label
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    fontSize: 'var(--fs-sm)',
                    fontWeight: 600,
                  }}
                >
                  Class
                  <select
                    className="input"
                    value={sessionId}
                    onChange={(e) => (setSessionId(e.target.value), setSent(false))}
                  >
                    <option value="">Pick a class…</option>
                    {eligible.map((r) => (
                      <option key={r.sessionId} value={r.sessionId}>
                        {r.subject} · {when(r.at)} · {r.status.toLowerCase()}
                      </option>
                    ))}
                  </select>
                </label>
                <label
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    fontSize: 'var(--fs-sm)',
                    fontWeight: 600,
                  }}
                >
                  Reason
                  <select
                    className="input"
                    value={reason}
                    onChange={(e) => setReason(e.target.value as AppealReasonCode)}
                  >
                    <option value="">Pick a reason…</option>
                    {(Object.keys(APPEAL_REASONS) as AppealReasonCode[]).map((k) => (
                      <option key={k} value={k}>
                        {APPEAL_REASONS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    fontSize: 'var(--fs-sm)',
                    fontWeight: 600,
                  }}
                >
                  Tell the teacher more
                  <textarea
                    className="input"
                    rows={3}
                    maxLength={500}
                    value={details}
                    onChange={(e) => setDetails(e.target.value)}
                    placeholder="I sat in the 2nd row for the whole class. I think my name was missed in the roll call."
                    style={{ height: 'auto', paddingTop: 10 }}
                  />
                </label>
                {error && (
                  <p className="callout bad" role="alert">
                    {error}
                  </p>
                )}
                <button type="submit" className="btn btn-p" disabled={create.isPending}>
                  {create.isPending ? 'Sending…' : 'Send appeal'}
                </button>
              </form>
            )}
            {sent && (
              <p className="callout ok" role="status" style={{ marginTop: 12 }}>
                Appeal sent. Your teacher will accept or reject it.
              </p>
            )}
          </section>

          <section className="card" style={{ padding: 20 }}>
            <div className="label" style={{ marginBottom: 8 }}>
              My appeals
            </div>
            {v.appeals.length === 0 ? (
              <p className="muted" style={{ fontSize: '0.875rem' }}>
                No appeals yet.
              </p>
            ) : (
              <ul>
                {v.appeals.map((a) => (
                  <li key={a.id} className="row" style={{ padding: '10px 0' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>{a.title}</span>
                      <Badge
                        tone={a.status === 'OPEN' ? 'blue' : a.status === 'ACCEPTED' ? 'ok' : 'bad'}
                      >
                        {a.status.toLowerCase()}
                      </Badge>
                    </div>
                    <div className="muted" style={{ fontSize: 'var(--fs-sm)', marginTop: 4 }}>
                      {a.status === 'OPEN'
                        ? `“${a.details}”`
                        : `${a.decidedBy ?? 'Teacher'}: “${a.reply ?? ''}”`}
                    </div>
                    <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                      sent {shortDate(a.createdAt)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="callout">
            Privacy: we keep only distance, accuracy and the decision. Your exact location is
            deleted after 30 days.
          </p>
        </aside>
      </div>
    </>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useOverlay } from '../../components/overlay';
import {
  EmptyState,
  ErrorBox,
  PageHeader,
  ProgressBar,
  ShowMoreBar,
  Spinner,
  StatTile,
  TabPills,
} from '../../components/ui';
import { downloadFile } from '../../lib/api';
import { useAssignments, useMessageStudent, useSectionReport, useWarn } from './reportsApi';
import { stackTable } from '../../lib/stackTable';

const CELL: Record<'P' | 'R' | 'A' | 'E', { bg: string; word: string }> = {
  P: { bg: 'var(--lime)', word: 'present' },
  R: { bg: '#fff5dc', word: 'review' },
  A: { bg: '#ff5b3a', word: 'absent' },
  E: { bg: '#fff', word: 'excused' },
};
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });

const IST = { timeZone: 'Asia/Kolkata' } as const;
const dayNum = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', ...IST });
const monthOf = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { month: 'short', ...IST });

const ROWS_STEP = 15;

/**
 * Moves the 12-class grid through the semester: "Classes 5–16 of 16 · 14 Oct – 4 Nov" with
 * Older / Newer / Latest. Offsets are "newest classes skipped"; the server clamps them.
 */
function ClassPager({
  page,
  shown,
  from,
  to,
  busy,
  onGo,
}: {
  page: { offset: number; size: number; total: number };
  shown: number;
  from?: string;
  to?: string;
  busy: boolean;
  onGo: (offset: number) => void;
}) {
  const last = page.total - page.offset;
  const first = Math.max(1, last - shown + 1);
  const hasOlder = first > 1;
  const hasNewer = page.offset > 0;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
      <span className="label" aria-live="polite">
        {page.total ? `Classes ${first}–${last} of ${page.total}` : 'Classes'} · lowest first
      </span>
      {from && to && (
        <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
          {day(from)}
          {from !== to ? ` – ${day(to)}` : ''}
        </span>
      )}
      {(hasOlder || hasNewer) && (
        <span style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn btn-g btn-xs" disabled={!hasOlder || busy} onClick={() => onGo(page.offset + page.size)} aria-label="Show older classes">
            ← Older
          </button>
          <button type="button" className="btn btn-g btn-xs" disabled={!hasNewer || busy} onClick={() => onGo(Math.max(0, page.offset - page.size))} aria-label="Show newer classes">
            Newer →
          </button>
          {hasNewer && (
            <button type="button" className="btn btn-g btn-xs" disabled={busy} onClick={() => onGo(0)}>
              Latest
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/** SectionReport ("My sections") — `/faculty/sections`. Your subject only. */
export function SectionReportPage() {
  const assignments = useAssignments();
  const [picked, setPicked] = useState<string | null>(null);
  // Rows come lowest-first, so the first page is the students who need attention.
  const [shown, setShown] = useState(ROWS_STEP);
  // Newest classes skipped in the grid: 0 = latest 12; each "Older" step goes back 12.
  const [classOffset, setClassOffset] = useState(0);
  const list = assignments.data ?? [];
  const key = picked ?? (list[0] ? `${list[0].sectionId}:${list[0].subjectId}` : null);
  const current = list.find((a) => `${a.sectionId}:${a.subjectId}` === key) ?? null;
  const q = useSectionReport(current, classOffset);
  const warn = useWarn();
  const message = useMessageStudent();
  const { toast, confirm } = useOverlay();

  if (assignments.isLoading) return <Spinner />;
  if (assignments.error)
    return <ErrorBox error={assignments.error} onRetry={() => void assignments.refetch()} />;
  if (!list.length)
    return (
      <>
        <PageHeader
          before="My "
          highlight="sections"
          subtitle="Your subject only. See who is slipping before the exam list comes out."
        />
        <EmptyState title="No teaching assignments">
          Ask the admin to add the sections and subjects you teach.
        </EmptyState>
      </>
    );
  const r = q.data;
  const below = r?.rows.filter((x) => x.below).length ?? 0;
  // While another assignment loads, `r` is still the previous section's report (placeholder
  // data). Acting on it would warn the new section with the old count, or message a student
  // from the wrong list, so the actions wait for the real data.
  const stale = q.isPlaceholderData;

  return (
    <>
      <PageHeader
        before="My "
        highlight="sections"
        subtitle="Your subject only. See who is slipping before the exam list comes out."
        actions={
          <>
            <button
              type="button"
              className="btn btn-g"
              disabled={!current}
              onClick={() =>
                current &&
                void downloadFile(
                  `/reports/sections/${current.sectionId}/export.csv`,
                  'register.csv',
                  { subjectId: current.subjectId },
                ).catch((e: Error) => toast(e.message, 'bad'))
              }
            >
              Export CSV
            </button>
            <button
              type="button"
              className="btn btn-p"
              disabled={!current || !below || warn.isPending || stale}
              onClick={async () => {
                if (!current || !r || stale) return;
                const ok = await confirm({
                  title: `Warn ${below} student${below === 1 ? '' : 's'}?`,
                  body: `Everyone below ${r.limit}% in ${current.label} gets a notification with how many classes they need. Each student is warned at most once a day.`,
                  confirmLabel: 'Send warning',
                });
                if (ok)
                  warn.mutate(
                    { sectionId: current.sectionId, subjectId: current.subjectId },
                    {
                      onSuccess: (w) =>
                        toast(
                          w.warned
                            ? `Warned ${w.warned} student${w.warned === 1 ? '' : 's'}${w.skipped ? ` (${w.skipped} already warned today)` : ''}.`
                            : 'Everyone below the limit was already warned today.',
                        ),
                      onError: (e) => toast((e as Error).message, 'bad'),
                    },
                  );
              }}
            >
              Warn below {r?.limit ?? 75}%
            </button>
          </>
        }
      />
      <TabPills
        label="Teaching assignment"
        value={key ?? ''}
        onChange={(v) => (setPicked(v), setShown(ROWS_STEP), setClassOffset(0))}
        options={list.map((a) => ({ value: `${a.sectionId}:${a.subjectId}`, label: a.label }))}
      />
      {q.isLoading || !r ? (
        q.error ? (
          <ErrorBox error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <Spinner />
        )
      ) : (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))',
              gap: 16,
              marginTop: 20,
            }}
          >
            <StatTile
              label="Classes held"
              value={r.stats.held}
              sub="this semester"
              subTone="muted"
            />
            <StatTile
              label="Avg attendance"
              value={r.stats.held ? `${r.stats.avg}%` : '—'}
              sub={`${r.stats.students} students`}
              subTone="muted"
            />
            <StatTile
              label={`Below ${r.limit}%`}
              value={r.stats.below}
              valueColor={r.stats.below ? 'var(--danger)' : undefined}
              sub="in your subject"
              subTone="muted"
            />
            <StatTile
              label="Open appeals"
              value={r.stats.openAppeals}
              sub={r.stats.openAppeals ? 'waiting for you' : 'none'}
              subTone="muted"
            />
          </div>
          <section className="card" style={{ marginTop: 20, overflow: 'hidden' }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                gap: 10,
                padding: '16px 18px',
              }}
            >
              <ClassPager
                page={r.classPage}
                shown={r.classes.length}
                from={r.classes[0]?.at}
                to={r.classes.at(-1)?.at}
                busy={q.isFetching}
                onGo={setClassOffset}
              />
              <span className="mono muted" style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 'var(--fs-2xs)' }}>
                {(Object.keys(CELL) as (keyof typeof CELL)[]).map((k) => (
                  <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: 3,
                        border: '1px solid var(--ink)',
                        background: CELL[k].bg,
                      }}
                    />
                    {CELL[k].word}
                  </span>
                ))}
              </span>
            </div>
            {r.classes.length === 0 ? (
              <p className="muted" style={{ padding: '0 18px 18px' }}>
                No classes held yet this semester.
              </p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table
                  className="tbl-compact tbl-stack"
                  ref={stackTable}
                  style={{
                    width: '100%',
                    minWidth: 700,
                    borderCollapse: 'collapse',
                    fontSize: 'var(--fs-sm)',
                    // Old window stays on screen while the next one loads; dim it meanwhile.
                    opacity: q.isFetching && q.isPlaceholderData ? 0.5 : 1,
                    transition: 'opacity .15s',
                  }}
                >
                  <thead>
                    <tr className="mono muted" style={{ fontSize: 'var(--fs-2xs)', textAlign: 'left' }}>
                      <th data-nolabel style={{ paddingLeft: 18, fontWeight: 400 }}>Student</th>
                      <th data-nolabel style={{ fontWeight: 400 }}>
                        <div style={{ display: 'flex', gap: 4 }} aria-hidden="true">
                          {r.classes.map((c, i) => (
                            <span key={c.sessionId} title={day(c.at)} style={{ width: 22, textAlign: 'center', lineHeight: 1.1 }}>
                              {dayNum(c.at)}
                              <br />
                              {/* Month only where it changes, so the row stays quiet. */}
                              {i === 0 || monthOf(c.at) !== monthOf(r.classes[i - 1]!.at) ? monthOf(c.at) : ' '}
                            </span>
                          ))}
                        </div>
                      </th>
                      <th style={{ fontWeight: 400 }}>This semester</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {r.rows.slice(0, shown).map((s) => (
                      <tr key={s.studentId} style={{ borderTop: '1px solid var(--line)' }}>
                        <td style={{ paddingLeft: 18, maxWidth: 220, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          <span style={{ fontWeight: 600 }}>{s.name}</span>
                          <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)', marginLeft: 8 }}>
                            {s.enrollmentId}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 4 }}>
                            {s.cells.map((c, i) => {
                              const cls = r.classes[i]!;
                              const word = c ? CELL[c].word : 'no record';
                              return (
                                <Link
                                  key={cls.sessionId}
                                  to={
                                    cls.mode === 'MEETING'
                                      ? `/faculty/attendance/${cls.sessionId}`
                                      : cls.status === 'FINAL'
                                        ? `/faculty/attendance/${cls.sessionId}`
                                        : `/faculty/attendance/${cls.sessionId}/review`
                                  }
                                  title={`Class ${i + 1} · ${day(cls.at)} · ${word}`}
                                  aria-label={`${s.name}, class ${i + 1} on ${day(cls.at)}: ${word}`}
                                  style={{
                                    width: 22,
                                    height: 22,
                                    borderRadius: 5,
                                    border: '1.5px solid var(--ink)',
                                    background: c ? CELL[c].bg : 'rgba(21,22,28,.06)',
                                    display: 'grid',
                                    placeItems: 'center',
                                    fontSize: 'var(--fs-xs)',
                                    fontWeight: 700,
                                    color: '#fff',
                                    textDecoration: 'none',
                                  }}
                                >
                                  {c === 'A' ? '×' : ''}
                                </Link>
                              );
                            })}
                          </div>
                        </td>
                        <td style={{ width: 160 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{ width: 90 }}>
                              <ProgressBar pct={s.percent} danger={s.below} />
                            </div>
                            <span
                              className="mono"
                              style={{
                                fontWeight: 700,
                                color: s.below ? 'var(--danger)' : undefined,
                              }}
                            >
                              {s.total ? `${s.percent}%` : '—'}
                            </span>
                          </div>
                        </td>
                        <td className="stack-end" style={{ paddingRight: 18, textAlign: 'right' }}>
                          <button
                            type="button"
                            className="btn btn-g btn-xs"
                            disabled={message.isPending || stale}
                            onClick={() =>
                              message.mutate(s.studentId, {
                                onError: (e) => toast((e as Error).message, 'bad'),
                              })
                            }
                            aria-label={`Message ${s.name}`}
                          >
                            Message
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {r.classes.length > 0 && (
              <ShowMoreBar
                shown={shown}
                total={r.rows.length}
                noun="students"
                note=" · tap a square to open that class"
                step={ROWS_STEP}
                onLess={() => setShown(ROWS_STEP)}
                onAll={() => setShown(r.rows.length)}
                onMore={() => setShown((n) => n + ROWS_STEP)}
              />
            )}
          </section>
        </>
      )}
    </>
  );
}

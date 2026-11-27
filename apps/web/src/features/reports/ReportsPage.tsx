import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../../app/auth';
import { useOverlay } from '../../components/overlay';
import { Badge, ErrorBox, PageHeader, ShowMoreBar, Spinner, StatTile } from '../../components/ui';
import { downloadFile } from '../../lib/api';
import { CourseFilters, useCourseReport, useMessageStudent, useWarn } from './reportsApi';
import { WeeklyChart } from './WeeklyChart';
import { stackTable } from '../../lib/stackTable';

const PAGE = 20;
/** Rows revealed per click; the next server page is fetched when the loaded ones run out. */
const STEP = 10;
const SECTIONS_STEP = 8;

/** Reports — `/reports`. Head: the course; faculty: own sections and subjects; admin: everything. */
export function ReportsPage() {
  const me = useMe();
  const { toast, confirm } = useOverlay();
  const [f, setF] = useState<CourseFilters>({});
  const [limitDraft, setLimitDraft] = useState<number | null>(null);
  const [pages, setPages] = useState(1);
  const [shown, setShown] = useState(STEP);
  const [sectionsShown, setSectionsShown] = useState(SECTIONS_STEP);
  const q = useCourseReport({ ...f, offset: 0 });
  const more = useCourseReport({ ...f, offset: PAGE * (pages - 1) });
  const [extra, setExtra] = useState<NonNullable<typeof q.data>['belowList']>([]);
  const warn = useWarn();
  const message = useMessageStudent();

  // Filters change → start the below list again.
  useEffect(() => {
    setPages(1);
    setExtra([]);
    setShown(STEP);
    setSectionsShown(SECTIONS_STEP);
  }, [f]);
  useEffect(() => {
    if (pages > 1 && more.data)
      setExtra((prev) => [
        ...prev,
        ...more.data!.belowList.filter((b) => !prev.some((p) => p.studentId === b.studentId)),
      ]);
  }, [more.data, pages]);
  // The slider updates the label at once and the data shortly after the thumb settles.
  useEffect(() => {
    if (limitDraft == null) return;
    const t = setTimeout(() => setF((p) => ({ ...p, limit: limitDraft })), 250);
    return () => clearTimeout(t);
  }, [limitDraft]);

  if (q.isLoading && !q.data) return <Spinner />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  const r = q.data;
  const limit = limitDraft ?? r.limit;
  const list = [...r.belowList, ...extra];
  const visible = list.slice(0, shown);
  const showMore = () => {
    if (shown + STEP > list.length && list.length < r.belowTotal) setPages((p) => p + 1);
    setShown((n) => n + STEP);
  };
  const isHeadish = me.role === 'HEAD' || me.role === 'ADMIN';
  const sectionsForYear = r.filters.sections.filter((s) => !f.yearId || s.yearId === f.yearId);
  const highestBelow = Math.max(0, ...r.sections.map((s) => s.below));
  const query = Object.fromEntries(
    Object.entries({
      yearId: f.yearId,
      sectionId: f.sectionId,
      subjectId: f.subjectId,
      limit: f.limit,
    }).filter(([, v]) => v != null && v !== ''),
  ) as Record<string, string | number>;

  return (
    <>
      <PageHeader
        before={r.scope.kind === 'MINE' ? 'My ' : 'Course '}
        highlight="reports"
        after=""
        subtitle={`${r.scope.title}${r.scope.kind === 'COURSE' ? ', every year and section' : ''}. Only finalized sessions count.`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-g"
              onClick={() =>
                void downloadFile('/reports/course/export.csv', 'course-report.csv', query).catch(
                  (e: Error) => toast(e.message, 'bad'),
                )
              }
            >
              Export CSV
            </button>
            {isHeadish && (
              <Link to="/announcements/new" className="btn btn-p">
                Notice to course
              </Link>
            )}
          </>
        }
      />

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 10,
          marginBottom: 18,
        }}
      >
        <select
          className="input"
          style={{ width: 'auto' }}
          aria-label="Year"
          value={f.yearId ?? ''}
          onChange={(e) =>
            setF((p) => ({ ...p, yearId: e.target.value || undefined, sectionId: undefined }))
          }
        >
          <option value="">All years</option>
          {r.filters.years.map((y) => (
            <option key={y.id} value={y.id}>
              {y.label}
            </option>
          ))}
        </select>
        <select
          className="input"
          style={{ width: 'auto' }}
          aria-label="Section"
          value={f.sectionId ?? ''}
          onChange={(e) => setF((p) => ({ ...p, sectionId: e.target.value || undefined }))}
        >
          <option value="">All sections</option>
          {sectionsForYear.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <select
          className="input"
          style={{ width: 'auto' }}
          aria-label="Subject"
          value={f.subjectId ?? ''}
          onChange={(e) => setF((p) => ({ ...p, subjectId: e.target.value || undefined }))}
        >
          <option value="">All subjects</option>
          {r.filters.subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 10,
            border: '2px solid var(--ink)',
            borderRadius: 12,
            background: '#fff',
            padding: '4px 12px',
          }}
        >
          <span className="label">Limit</span>
          <input
            type="range"
            min={60}
            max={90}
            step={5}
            value={limit}
            onChange={(e) => setLimitDraft(Number(e.target.value))}
            aria-label="Attendance limit"
            style={{ accentColor: 'var(--ink)' }}
          />
          <span className="mono" style={{ fontWeight: 700, width: 36 }}>
            {limit}%
          </span>
        </label>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(170px, 100%), 1fr))',
          gap: 16,
        }}
      >
        <StatTile
          label="Avg attendance"
          value={`${r.stats.avg}%`}
          sub={
            r.stats.avgDelta == null
              ? 'no month to compare'
              : `${r.stats.avgDelta >= 0 ? '▲' : '▼'} ${Math.abs(r.stats.avgDelta)}% vs last month`
          }
          subTone={r.stats.avgDelta == null ? 'muted' : r.stats.avgDelta >= 0 ? 'ok' : 'bad'}
        />
        <StatTile
          label={`Below ${limit}%`}
          value={r.stats.below}
          valueColor={r.stats.below ? 'var(--danger)' : undefined}
          sub={`of ${r.stats.students.toLocaleString('en-IN')} students`}
          subTone="muted"
        />
        <StatTile
          label="Sessions final"
          value={r.stats.sessionsFinal}
          sub="this month"
          subTone="muted"
        />
        <StatTile
          label="Sent to review · meetings"
          value={`${r.stats.reviewRate}%`}
          sub={`${r.stats.editsPerSession} teacher edits / session`}
          subTone="muted"
        />
      </div>

      <section className="card" style={{ padding: 20, marginTop: 20 }}>
        <div className="label" style={{ marginBottom: 10 }}>
          Weekly attendance ·{' '}
          {r.weekly.series.length === r.filters.sections.length
            ? 'all sections'
            : r.weekly.series.map((s) => s.label).join(', ')}
        </div>
        <WeeklyChart weeks={r.weekly.weeks} series={r.weekly.series} limit={limit} />
      </section>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 20,
          marginTop: 20,
        }}
      >
        <section className="card panel" style={{ flex: '1 1 380px', minWidth: 0 }}>
          <div className="label" style={{ padding: '16px 18px 8px' }}>
            Sections
          </div>
          <div className="panel-body" style={{ overflowX: 'auto' }}>
            <table className="tbl-stack" ref={stackTable} style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
              <thead>
                <tr className="label" style={{ textAlign: 'left' }}>
                  {['Section', 'Students', 'Avg', 'Below', 'Review rate'].map((h) => (
                    <th
                      key={h} data-nolabel={h === 'Section' ? '' : undefined}
                      style={{ padding: '8px 18px', borderBottom: '1px solid var(--line)' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.sections.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted" style={{ padding: '10px 18px' }}>
                      No sections in this selection.
                    </td>
                  </tr>
                )}
                {r.sections.slice(0, sectionsShown).map((s) => (
                  <tr key={s.sectionId} style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: '8px 18px', fontWeight: 600 }}>{s.label}</td>
                    <td className="mono" style={{ padding: '8px 18px' }}>
                      {s.students}
                    </td>
                    <td
                      className="mono"
                      style={{
                        padding: '8px 18px',
                        fontWeight: 700,
                        color: s.avg && s.avg - limit < 5 ? 'var(--warn)' : undefined,
                      }}
                    >
                      {s.avg ? `${s.avg}%` : '—'}
                    </td>
                    <td
                      className="mono"
                      style={{
                        padding: '8px 18px',
                        fontWeight: s.below && s.below === highestBelow ? 700 : 400,
                        color: s.below && s.below === highestBelow ? 'var(--danger)' : undefined,
                      }}
                    >
                      {s.below}
                    </td>
                    <td className="mono" style={{ padding: '8px 18px' }}>
                      {s.reviewRate}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.sections.length > SECTIONS_STEP && (
            <ShowMoreBar
              shown={Math.min(sectionsShown, r.sections.length)}
              total={r.sections.length}
              noun="sections"
              step={SECTIONS_STEP}
              onLess={() => setSectionsShown(SECTIONS_STEP)}
              onAll={() => setSectionsShown(r.sections.length)}
              onMore={() => setSectionsShown((n) => n + SECTIONS_STEP)}
            />
          )}
        </section>

        <section className="card panel" style={{ flex: '1 1 380px', minWidth: 0 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '16px 18px 8px',
            }}
          >
            <span className="label">Below {limit}% · lowest first</span>
            <button
              type="button"
              className="btn btn-g btn-sm"
              disabled={!r.belowTotal || warn.isPending || !r.scope.canWarn}
              title={r.scope.kind === 'MINE' ? 'Warn your students from My sections' : !r.scope.canWarn ? 'Pick a year or section of your own branch to warn its students' : undefined}
              onClick={async () => {
                const ok = await confirm({
                  title: `Warn ${r.belowTotal} student${r.belowTotal === 1 ? '' : 's'}?`,
                  body: `Everyone below ${limit}% in this selection gets a notification with how many classes they need. Each student is warned at most once a day.`,
                  confirmLabel: 'Send warning',
                });
                if (ok)
                  warn.mutate(
                    { yearId: f.yearId, sectionId: f.sectionId, subjectId: f.subjectId, limit },
                    {
                      onSuccess: (w) =>
                        toast(
                          `Warned ${w.warned} student${w.warned === 1 ? '' : 's'}${w.skipped ? ` (${w.skipped} already warned today)` : ''}.`,
                        ),
                      onError: (e) => toast((e as Error).message, 'bad'),
                    },
                  );
              }}
            >
              Warn all
            </button>
          </div>
          <div className="panel-body">
            {list.length === 0 ? (
              <p className="muted" style={{ padding: '6px 18px 18px' }}>
                Nobody is below {limit}% here.
              </p>
            ) : (
              <ul>
                {visible.map((b) => (
                  <li
                    key={b.studentId}
                    className="row"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '7px 18px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{b.name}</div>
                      <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                        {b.section} ·{' '}
                        {b.overallBelow ? `lowest: ${b.lowestSubject}` : `${b.lowestSubject} only`}
                      </div>
                    </div>
                    <Badge tone={b.percent < limit - 10 ? 'bad' : 'warn'}>
                      {b.percent}%{b.overallBelow ? '' : ` ${b.lowestSubject}`}
                    </Badge>
                    <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                      needs {b.classesNeeded} class{b.classesNeeded === 1 ? '' : 'es'}
                    </span>
                    <button
                      type="button"
                      className="btn btn-g btn-xs"
                      disabled={message.isPending}
                      onClick={() => message.mutate(b.studentId)}
                      aria-label={`Message ${b.name}`}
                    >
                      Message
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {list.length > 0 && (
            <ShowMoreBar
              shown={visible.length}
              total={r.belowTotal}
              noun="students"
              note=" · open appeals are not counted yet"
              step={STEP}
              onLess={() => setShown(STEP)}
              onMore={showMore}
              busy={more.isFetching && shown > list.length}
            />
          )}
        </section>
      </div>
    </>
  );
}

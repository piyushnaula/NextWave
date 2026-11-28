import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CSV_IMPORT_LIMITS, ROLL_CALL_MAX_DAYS_BACK, TEACHER_NOTE_PRESETS, type CsvImportPreview, type MarkStatus, type RollCallRoster } from '@nextwave/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useOverlay } from '../../components/overlay';
import { Badge, ErrorBox, PageHeader, Segmented, Spinner, TabPills } from '../../components/ui';
import { api, ApiError, downloadFile } from '../../lib/api';
import { hhmm } from '../../lib/time';
import { useSettings } from '../settings/SettingsPage';
import { countMarks, type Mark, markOf, missingNotes, patchMark, rosterPayload, type SaveMarks } from './rollMarks';
import type { Teaching } from './sessionApi';

type Tab = 'ROLL_CALL' | 'CSV_IMPORT';

const IST_OFFSET_MS = 330 * 60_000;
/** "YYYY-MM-DD" and "HH:MM" of an instant in campus time. */
const istParts = (d: Date) => {
  const iso = new Date(d.getTime() + IST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
};
const STATUS_OPTIONS: { value: MarkStatus; label: string }[] = [
  { value: 'PRESENT', label: 'P' },
  { value: 'ABSENT', label: 'A' },
  { value: 'EXCUSED', label: 'E' },
];

/**
 * Take attendance (docs/design/07-roll-call-attendance.md): pick the class, then either a roll
 * call (everyone starts Present, tap who is absent) or a CSV import. Both save through
 * POST /attendance/roll-calls, so the server applies the same rules to each.
 */
export function TakeAttendancePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const { q: settings } = useSettings();
  const teaching = useQuery({ queryKey: ['att', 'teaching'], queryFn: () => api<Teaching>('/attendance/teaching') });

  const now = useMemo(() => istParts(new Date()), []);
  const oldest = useMemo(() => istParts(new Date(Date.now() - ROLL_CALL_MAX_DAYS_BACK * 86_400_000)).date, []);
  const [sectionId, setSectionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [date, setDate] = useState(now.date);
  const [time, setTime] = useState(now.time);
  const [tab, setTab] = useState<Tab>(params.get('mode') === 'csv' ? 'CSV_IMPORT' : 'ROLL_CALL');

  // Defaults: query params → today's timetable slot → first assignment.
  useEffect(() => {
    if (!teaching.data || sectionId) return;
    const t = teaching.data;
    const sec = params.get('section') ?? t.suggestion?.sectionId ?? t.sections[0]?.id ?? '';
    setSectionId(sec);
    const subs = t.sections.find((s) => s.id === sec)?.subjects ?? [];
    setSubjectId(params.get('subject') ?? (t.suggestion?.sectionId === sec ? t.suggestion.subjectId : subs[0]?.id) ?? '');
    if (t.suggestion?.sectionId === sec && t.suggestion.startTime <= now.time) setTime(t.suggestion.startTime);
  }, [teaching.data, params, sectionId, now.time]);

  const sectionOptions = useMemo(() => teaching.data?.sections ?? [], [teaching.data]);
  const section = sectionOptions.find((s) => s.id === sectionId);
  const roster = useQuery({
    queryKey: ['att', 'roster', sectionId, subjectId],
    queryFn: () => api<RollCallRoster>('/attendance/roll-calls/roster', { query: { sectionId, subjectId } }),
    enabled: !!sectionId && !!subjectId,
    // The teacher switches to another app or loses Wi-Fi mid roll call all the time. A silent
    // refetch then could change the list under their fingers, so the roster is loaded when the
    // class is picked and not again; the save is still checked against the live roster on the
    // server. (If it does change, e.g. after "Retry", the marks survive: see rollMarks.ts.)
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // One id per attempt to save this class (review M13). A retry after a lost response sends the
  // same id, and the API answers with the session it already saved instead of a second class.
  // A new id is made only for a different class (section / subject / date) or after a success.
  const request = useRef({ key: '', id: undefined as string | undefined });
  const requestIdFor = () => {
    const key = `${sectionId}|${subjectId}|${date}`;
    if (request.current.key !== key)
      // randomUUID needs a secure context (https or localhost); without it the save still works,
      // just without the retry protection.
      request.current = { key, id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : undefined };
    return request.current.id;
  };

  const classAt = new Date(`${date}T${time}:00+05:30`);
  const timeProblem =
    !date || !time || Number.isNaN(classAt.getTime())
      ? 'Choose the date and time of the class.'
      : classAt.getTime() > Date.now() + 5 * 60_000
        ? 'The class time cannot be in the future.'
        : date < oldest
          ? `Classes older than ${ROLL_CALL_MAX_DAYS_BACK} days can only be added by an admin.`
          : null;

  const save = useMutation({
    mutationFn: (body: { source: Tab; finalize: boolean; fileName?: string; marks: { studentId: string; status: MarkStatus; note?: string }[] }) =>
      api<{ id: string; status: string }>('/attendance/roll-calls', { body: { sectionId, subjectId, classAt: classAt.toISOString(), requestId: requestIdFor(), ...body } }),
    onSuccess: (r) => {
      // This class is saved; anything saved from this form afterwards is a new class.
      request.current = { key: '', id: undefined };
      void qc.invalidateQueries({ queryKey: ['att'] });
      void qc.invalidateQueries({ queryKey: ['faculty-dashboard'] });
      toast(r.status === 'FINAL' ? 'Attendance saved and finalized.' : 'Attendance saved. Review it, then finalize.', 'ok');
      navigate(r.status === 'FINAL' ? `/faculty/attendance/${r.id}` : `/faculty/attendance/${r.id}/review`);
    },
    onError: (e) => {
      // "Mark every student / not in this section": the roster changed since it was loaded.
      // Reload it; the marks are kept and the new list is what the next save sends.
      const d = e instanceof ApiError ? (e.details as { missing?: unknown[]; strangers?: unknown[] } | undefined) : undefined;
      if (d?.missing?.length || d?.strangers?.length) {
        void roster.refetch();
        toast('The section list changed while you were marking. It has been updated and your marks are kept — check the list and save again.', 'bad');
        return;
      }
      toast(e instanceof ApiError ? e.message : 'Could not save attendance.', 'bad');
    },
  });

  if (teaching.isLoading) return <Spinner />;
  if (teaching.error) return <ErrorBox error={teaching.error} onRetry={() => void teaching.refetch()} />;
  if (!sectionOptions.length)
    return (
      <>
        <PageHeader before="Take " highlight="attendance" />
        <div className="callout">You are not assigned to any section yet. Ask the admin to add your teaching assignments.</div>
      </>
    );

  // A teacher can delete every preset in Settings; fall back to the built-in ones then.
  const saved = settings.data?.facultyDefaults.notePresets;
  const presets = saved?.length ? saved : [...TEACHER_NOTE_PRESETS];
  const today = roster.data?.today ?? [];
  return (
    <div style={{ maxWidth: 1120, margin: '0 auto' }}>
      <PageHeader before="Take " highlight="attendance" subtitle="Roll call in class, or import a sheet. You review the marks before they are final." />
      <section className="card" style={{ padding: 22, marginBottom: 18 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))', gap: 16 }}>
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Section
            </span>
            <select
              className="input"
              value={sectionId}
              onChange={(e) => {
                setSectionId(e.target.value);
                setSubjectId(sectionOptions.find((s) => s.id === e.target.value)?.subjects[0]?.id ?? '');
              }}
            >
              {sectionOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label.replace(/ · (\w+)$/, ' · Section $1')} ({s.students})
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Subject
            </span>
            <select className="input" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              {section?.subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shortName}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Date
            </span>
            <input className="input" type="date" value={date} min={oldest} max={now.date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Class time
            </span>
            <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        </div>
        {timeProblem && (
          <p role="alert" style={{ color: 'var(--danger)', fontSize: 'var(--fs-sm)', marginTop: 10 }}>
            {timeProblem}
          </p>
        )}
        {today.length > 0 && date === now.date && (
          <div className="callout warn" style={{ marginTop: 14 }}>
            Attendance for this class was already taken today at {today.map((t) => hhmm(t.at)).join(', ')}. Saving again records another class (for a double
            period).{' '}
            <button type="button" className="btn btn-g btn-sm" onClick={() => navigate(`/faculty/attendance/${today.at(-1)!.id}`)}>
              Open it
            </button>
          </div>
        )}
      </section>

      <TabPills
        label="How to take attendance"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'ROLL_CALL', label: 'Roll call' },
          { value: 'CSV_IMPORT', label: 'Import CSV' },
        ]}
        style={{ marginBottom: 16 }}
      />

      {roster.isLoading ? (
        <Spinner />
      ) : roster.error ? (
        <ErrorBox error={roster.error} onRetry={() => void roster.refetch()} />
      ) : !roster.data ? null : roster.data.students.length === 0 ? (
        <div className="callout">This section has no active students yet.</div>
      ) : tab === 'ROLL_CALL' ? (
        <RollCall
          key={`${sectionId}:${subjectId}`}
          roster={roster.data}
          presets={presets}
          saving={save.isPending}
          blocked={!!timeProblem}
          onSave={(marks, finalize) => save.mutate({ source: 'ROLL_CALL', finalize, marks })}
        />
      ) : (
        <CsvImport
          key={`${sectionId}:${subjectId}`}
          roster={roster.data}
          saving={save.isPending}
          blocked={!!timeProblem}
          onSave={(marks, fileName, finalize) => save.mutate({ source: 'CSV_IMPORT', finalize, fileName, marks })}
        />
      )}
    </div>
  );
}

/** Everyone starts Present; the teacher taps who is absent or excused. */
function RollCall({
  roster,
  presets,
  saving,
  blocked,
  onSave,
}: {
  roster: RollCallRoster;
  presets: string[];
  saving: boolean;
  blocked: boolean;
  onSave: (marks: SaveMarks, finalize: boolean) => void;
}) {
  // Only the students the teacher changed are stored; everyone else is Present by default. The
  // roster prop can change after a refetch (someone joins or leaves the section), so nothing
  // here assumes the map has an entry for every roster id — see rollMarks.ts.
  const [marks, setMarks] = useState(() => new Map<string, Mark>());
  const [q, setQ] = useState('');
  const set = (id: string, patch: Partial<Mark>) => setMarks((m) => patchMark(m, id, patch));
  const setAll = (status: MarkStatus) => setMarks(new Map(roster.students.map((s) => [s.id, { status, note: '' }])));

  // Quick reasons for an excused mark: the teacher's leave / duty presets, else their first three.
  const leave = presets.filter((p) => /leave|duty|medical/i.test(p));
  const excusePresets = (leave.length ? leave : presets).slice(0, 3);
  const rosterIds = roster.students.map((s) => s.id);
  const counts = countMarks(rosterIds, marks);
  const missingNote = missingNotes(rosterIds, marks);
  const needle = q.trim().toLowerCase();
  const shown = roster.students.filter((s) => !needle || s.name.toLowerCase().includes(needle) || (s.enrollmentId ?? '').toLowerCase().includes(needle));

  return (
    // Stretch: the roster card and the right column share one height; the roster scrolls inside.
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'stretch' }}>
      <section className="card panel" style={{ padding: 0, flex: '2 1 520px', minWidth: 0, ['--panel-h' as string]: PANEL_H }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: '14px 18px', borderBottom: '1px solid var(--line)' }}>
          <input className="input" type="search" placeholder="Search name or enrollment ID" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 220px' }} aria-label="Search students" />
          <button type="button" className="btn btn-g btn-sm" onClick={() => setAll('PRESENT')}>
            All present
          </button>
          <button type="button" className="btn btn-g btn-sm" onClick={() => setAll('ABSENT')}>
            All absent
          </button>
        </div>
        <div className="panel-body">
          <ul className="roster-grid">
            {shown.map((s) => {
              const m = markOf(marks, s.id);
              return (
                <li
                  key={s.id}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 8,
                    alignItems: 'center',
                    padding: '8px 14px',
                    // Tint over the surface colour (the grid's gap colour must not show through).
                    background:
                      m.status === 'ABSENT'
                        ? 'linear-gradient(rgba(239,68,68,.06), rgba(239,68,68,.06)), var(--surface)'
                        : m.status === 'EXCUSED'
                          ? 'linear-gradient(rgba(245,158,11,.07), rgba(245,158,11,.07)), var(--surface)'
                          : undefined,
                  }}
                >
                  <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                    <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={s.name}>{s.name}</div>
                    <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                      {s.enrollmentId ?? 'no enrollment ID'}
                    </div>
                  </div>
                  <Segmented label={`Mark for ${s.name}`} value={m.status} onChange={(status) => set(s.id, { status })} options={STATUS_OPTIONS} />
                  {m.status === 'EXCUSED' && (
                    <div style={{ flexBasis: '100%', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <input
                        className="input"
                        placeholder="Reason (required)"
                        value={m.note}
                        maxLength={200}
                        onChange={(e) => set(s.id, { note: e.target.value })}
                        aria-label={`Reason ${s.name} is excused`}
                        style={{ flex: '1 1 200px' }}
                      />
                      {excusePresets.map((p) => (
                        <button key={p} type="button" className="chip lift" style={{ cursor: 'pointer' }} onClick={() => set(s.id, { note: p })}>
                          {p}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
            {!shown.length && (
              <li className="muted" style={{ padding: 18, gridColumn: '1 / -1' }}>
                No student matches “{q}”.
              </li>
            )}
          </ul>
        </div>
      </section>
      <SaveCard
        counts={counts}
        roster={roster.students.length}
        exceptions={exceptionsOf(roster, marks)}
        onReset={(id) => set(id, { status: 'PRESENT', note: '' })}
        problem={missingNote ? `Add a reason for ${missingNote} excused student${missingNote === 1 ? '' : 's'}.` : null}
        saving={saving}
        blocked={blocked || missingNote > 0}
        onSave={(finalize) => onSave(rosterPayload(rosterIds, marks), finalize)}
      />
    </div>
  );
}

/** Template → upload → preview; nothing is saved until the teacher confirms. */
function CsvImport({
  roster,
  saving,
  blocked,
  onSave,
}: {
  roster: RollCallRoster;
  saving: boolean;
  blocked: boolean;
  onSave: (marks: SaveMarks, fileName: string, finalize: boolean) => void;
}) {
  const { toast } = useOverlay();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<CsvImportPreview | null>(null);
  const [missingAs, setMissingAs] = useState<'ABSENT' | 'PRESENT'>('ABSENT');
  const upload = useMutation({
    mutationFn: (file: File) => {
      if (file.size > CSV_IMPORT_LIMITS.maxBytes) throw new Error('The file is larger than 2 MB.');
      const fd = new FormData();
      fd.append('sectionId', roster.section.id);
      fd.append('subjectId', roster.subject.id);
      fd.append('file', file);
      return api<CsvImportPreview>('/attendance/csv-import/preview', { body: fd });
    },
    onSuccess: setPreview,
    onError: (e) => toast(e instanceof Error ? e.message : 'Upload failed.', 'bad'),
  });

  const marks = useMemo(() => {
    const m = new Map<string, Mark>();
    for (const r of preview?.marks ?? []) m.set(r.studentId, { status: r.status, note: r.note ?? '' });
    for (const s of preview?.missing ?? []) m.set(s.id, { status: missingAs, note: '' });
    return m;
  }, [preview, missingAs]);
  // Counted and sent over the current roster, like the roll call: a student who joined after
  // the file was checked is treated as "not in the file"; one who left is not sent.
  const rosterIds = roster.students.map((s) => s.id);
  const counts = preview ? countMarks(rosterIds, marks, missingAs) : { PRESENT: 0, ABSENT: 0, EXCUSED: 0 };
  const template = () =>
    void downloadFile('/attendance/csv-import/template.csv', `attendance-${roster.subject.shortName}.csv`, { sectionId: roster.section.id, subjectId: roster.subject.id }).catch((e: Error) =>
      toast(e.message, 'bad'),
    );

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'stretch' }}>
      <section className="card" style={{ padding: 22, flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div>
          <div className="label" style={{ marginBottom: 6 }}>
            1 · Get the sheet
          </div>
          <p className="muted" style={{ fontSize: 'var(--fs-sm)', marginBottom: 8 }}>
            The template lists {roster.section.label} with everyone <span className="mono">P</span>. Change the absent ones to <span className="mono">A</span> (or{' '}
            <span className="mono">E</span> with a note). Columns: <span className="mono">enrollment_id, name, status, note</span>.
          </p>
          <button type="button" className="btn btn-g btn-sm" onClick={template}>
            Download template
          </button>
        </div>
        <div>
          <div className="label" style={{ marginBottom: 6 }}>
            2 · Upload it
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate(f);
              e.target.value = '';
            }}
            style={{ display: 'none' }}
          />
          <button type="button" className="btn btn-m btn-sm" disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
            {upload.isPending ? 'Checking…' : preview ? 'Upload a different file' : 'Choose CSV file'}
          </button>
          <span className="muted" style={{ fontSize: 'var(--fs-xs)', marginLeft: 10 }}>
            One class per file · up to 2 MB, {CSV_IMPORT_LIMITS.maxRows.toLocaleString('en-IN')} rows
          </span>
        </div>
        {preview && (
          <div>
            <div className="label" style={{ marginBottom: 6 }}>
              3 · Check · {preview.fileName}
            </div>
            <p style={{ fontSize: '0.875rem' }}>
              {preview.marks.length} of {roster.students.length} students matched from {preview.rows} row{preview.rows === 1 ? '' : 's'}.
            </p>
            {preview.problems.length > 0 && (
              <div className="callout warn" style={{ marginTop: 10 }}>
                <strong>
                  {preview.problems.length} row{preview.problems.length === 1 ? '' : 's'} skipped
                </strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 'var(--fs-sm)' }}>
                  {preview.problems.slice(0, 8).map((p) => (
                    <li key={p.row}>
                      Row {p.row}
                      {p.value ? ` (${p.value})` : ''}: {p.problem}
                    </li>
                  ))}
                  {preview.problems.length > 8 && <li>…and {preview.problems.length - 8} more</li>}
                </ul>
              </div>
            )}
            {preview.missing.length > 0 && (
              <div className="callout" style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span>
                  {preview.missing.length} student{preview.missing.length === 1 ? ' is' : 's are'} not in the file:{' '}
                  {preview.missing
                    .slice(0, 5)
                    .map((s) => s.name)
                    .join(', ')}
                  {preview.missing.length > 5 ? ` and ${preview.missing.length - 5} more` : ''}.
                </span>
                <Segmented
                  label="Mark students missing from the file as"
                  value={missingAs}
                  onChange={setMissingAs}
                  options={[
                    { value: 'ABSENT', label: 'Mark them absent' },
                    { value: 'PRESENT', label: 'Mark them present' },
                  ]}
                />
              </div>
            )}
          </div>
        )}
      </section>
      <SaveCard
        counts={counts}
        roster={roster.students.length}
        exceptions={preview ? exceptionsOf(roster, marks, missingAs) : undefined}
        problem={preview ? null : 'Upload the filled sheet to continue.'}
        saving={saving}
        blocked={blocked || !preview}
        onSave={(finalize) => onSave(rosterPayload(rosterIds, marks, missingAs), preview!.fileName, finalize)}
      />
    </div>
  );
}

/** Same height as the Review page: fits the screen, between 460 and 720px. */
const PANEL_H = 'clamp(460px, calc(100vh - 300px), 720px)';

interface Exception {
  id: string;
  name: string;
  enrollmentId: string | null;
  status: 'ABSENT' | 'EXCUSED';
  note: string;
}

/** Everyone not marked present, in roster order: what the teacher checks before saving. */
function exceptionsOf(roster: RollCallRoster, marks: Map<string, Mark>, fallback: MarkStatus = 'PRESENT'): Exception[] {
  const out: Exception[] = [];
  for (const s of roster.students) {
    const m = markOf(marks, s.id, fallback);
    if (m.status !== 'PRESENT') out.push({ id: s.id, name: s.name, enrollmentId: s.enrollmentId ?? null, status: m.status, note: m.note });
  }
  return out;
}

function SaveCard({
  counts,
  roster,
  exceptions,
  onReset,
  problem,
  saving,
  blocked,
  onSave,
}: {
  counts: Record<MarkStatus, number>;
  roster: number;
  /** Students marked absent / excused; the card is hidden until there is a mark sheet. */
  exceptions?: Exception[];
  /** Roll call only: put a student back to present. */
  onReset?: (studentId: string) => void;
  problem: string | null;
  saving: boolean;
  blocked: boolean;
  onSave: (finalize: boolean) => void;
}) {
  const tile = (label: string, n: number, color: string) => (
    <div style={{ flex: 1, textAlign: 'center' }}>
      <div className="disp" style={{ fontSize: '1.875rem', fontWeight: 600, color }}>
        {n}
      </div>
      <div className="label">{label}</div>
    </div>
  );
  return (
    <aside style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="card" style={{ padding: 18 }}>
        <div className="label" style={{ marginBottom: 10 }}>
          {roster} on the roster
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {tile('Present', counts.PRESENT, 'var(--ok)')}
          {tile('Absent', counts.ABSENT, 'var(--danger)')}
          {tile('Excused', counts.EXCUSED, 'var(--warn)')}
        </div>
      </section>
      {exceptions && (
        // Fills the column's spare height; the list scrolls when it gets long.
        <section className="card" style={{ overflow: 'hidden', flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <div className="label" style={{ padding: '16px 18px 8px' }}>
            Marked absent / excused · {exceptions.length}
          </div>
          {exceptions.length === 0 ? (
            <p className="muted" style={{ padding: '0 18px 16px', fontSize: 'var(--fs-sm)' }}>
              Everyone is present. Tap <b>A</b> or <b>E</b> next to a name to mark them.
            </p>
          ) : (
            <ul className="fill-scroll">
              {exceptions.map((x) => (
                <li key={x.id} className="row" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 18px' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 'var(--fs-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={x.name}>
                      {x.name}
                    </div>
                    <div className="mono muted" style={{ fontSize: 'var(--fs-2xs)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {x.enrollmentId ?? 'no enrollment ID'}
                      {x.status === 'EXCUSED' && (x.note.trim() ? ` · ${x.note}` : ' · reason needed')}
                    </div>
                  </div>
                  <Badge tone={x.status === 'ABSENT' ? 'bad' : 'warn'}>{x.status === 'ABSENT' ? 'absent' : 'excused'}</Badge>
                  {onReset && (
                    <button type="button" className="btn btn-g btn-xs" onClick={() => onReset(x.id)} aria-label={`Mark ${x.name} present`}>
                      Present
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {problem && (
        <p className="muted" style={{ fontSize: 'var(--fs-sm)', textAlign: 'center' }}>
          {problem}
        </p>
      )}
      <button type="button" className="btn btn-p btn-lg btn-block" disabled={blocked || saving} onClick={() => onSave(false)}>
        {saving ? 'Saving…' : 'Save & review'}
      </button>
      <button type="button" className="btn btn-g" style={{ width: '100%' }} disabled={blocked || saving} onClick={() => onSave(true)}>
        Save & finalize
      </button>
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', textAlign: 'center' }}>
        Absent students get a notice and can appeal within {ROLL_CALL_MAX_DAYS_BACK} days. A final class changes only through an appeal or an admin unlock.
      </p>
    </aside>
  );
}

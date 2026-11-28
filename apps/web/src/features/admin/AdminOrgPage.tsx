import { allowedChildTypes } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog, useOverlay } from '../../components/overlay';
import { ErrorBox, PageHeader, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { nf, TreeNode, useTree } from './adminApi';
import { moveTargets } from './orgMove';
import { stackTable } from '../../lib/stackTable';

const TYPE_LABEL: Record<TreeNode['type'], string> = { UNIVERSITY: 'University', COURSE: 'Course', YEAR: 'Year', SECTION: 'Section' };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface UnitDetail {
  id: string;
  type: TreeNode['type'];
  name: string;
  shortName: string;
  path: string;
  label: string;
  chat: { id: string; readOnly: boolean } | null;
  heads: { id: string; name: string }[];
  teaching: { id: string; teacher: { id: string; name: string }; subject: { id: string; name: string; shortName: string } }[];
  timetable: { ids: string[]; daysLabel: string; startTime: string; endTime: string; mode: string; roomName: string | null; subject: string; teacher: string }[];
}

/** AdminOrg.html — the University → Course → Year → Section tree. */
export function AdminOrgPage() {
  const tree = useTree();
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState('');
  const [dialog, setDialog] = useState<null | 'rename' | 'move' | 'child' | 'course'>(null);
  // What "+ Add" creates: a course can take a sub-course or a year (design 08).
  const [childType, setChildType] = useState<TreeNode['type']>('YEAR');
  const nodes = useMemo(() => tree.data ?? [], [tree.data]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const root = nodes.find((n) => n.type === 'UNIVERSITY');
  const selected = (sel && byId.get(sel)) || root;

  // Depth-first order with depth, honouring expanded state (filter auto-expands matching ancestors).
  const visible = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const children = (id: string | null) => nodes.filter((n) => n.parentId === id);
    const matches = (n: TreeNode): boolean => !f || n.name.toLowerCase().includes(f) || n.path.includes(f) || children(n.id).some(matches);
    const out: { n: TreeNode; depth: number }[] = [];
    const walk = (n: TreeNode, depth: number) => {
      if (!matches(n)) return;
      out.push({ n, depth });
      const isOpen = f ? true : (open[n.id] ?? depth < 2);
      if (isOpen) for (const c of children(n.id)) walk(c, depth + 1);
    };
    if (root) walk(root, 0);
    return out;
  }, [nodes, open, filter, root]);

  if (tree.isLoading) return <Spinner />;
  if (tree.error) return <ErrorBox error={tree.error} onRetry={() => void tree.refetch()} />;

  return (
    <>
      <PageHeader
        before="Org "
        highlight="structure"
        subtitle="University → Course → Year → Section. Chat groups and announcement targets follow this tree."
        actions={
          <Link to="/admin/roster" className="btn btn-g">
            Fill from CSV
          </Link>
        }
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <section className="card" style={{ padding: 14, flex: '1 1 320px', minWidth: 0 }}>
          <input className="input" style={{ marginBottom: 10 }} placeholder="Find a course or section" aria-label="Find unit" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <ul style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {visible.map(({ n, depth }) => {
              const hasKids = nodes.some((c) => c.parentId === n.id);
              const isOpen = open[n.id] ?? depth < 2;
              const on = selected?.id === n.id;
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    aria-expanded={hasKids ? isOpen : undefined}
                    aria-current={on ? 'true' : undefined}
                    onClick={() => {
                      setSel(n.id);
                      if (hasKids) setOpen((o) => ({ ...o, [n.id]: !isOpen }));
                    }}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      cursor: 'pointer',
                      borderRadius: 10,
                      padding: '8px 10px',
                      paddingLeft: 10 + depth * 18,
                      font: `${n.type === 'SECTION' ? 500 : 700} 0.875rem var(--font-body)`,
                      color: 'var(--ink)',
                      border: `2px solid ${on ? 'var(--ink)' : 'transparent'}`,
                      background: on ? 'var(--lime)' : 'transparent',
                      boxShadow: on ? '3px 3px 0 var(--ink)' : 'none',
                    }}
                  >
                    <span className="mono" style={{ width: 14, fontSize: 'var(--fs-2xs)' }}>
                      {hasKids ? (isOpen ? '▾' : '▸') : '·'}
                    </span>
                    <span style={{ flex: 1, textAlign: 'left' }}>{n.name}</span>
                    <span className="mono" style={{ fontSize: 'var(--fs-2xs)', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.08em' }}>
                      {TYPE_LABEL[n.type]}
                    </span>
                    <span className="mono" style={{ fontSize: 'var(--fs-2xs)', fontWeight: 700, minWidth: 40, textAlign: 'right' }}>
                      {nf(n.students)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" className="btn btn-g btn-sm" style={{ width: '100%', marginTop: 12 }} onClick={() => setDialog('course')}>
            + Add course
          </button>
        </section>

        <div style={{ flex: '2 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 20 }}>
          {selected && (
            <UnitPanel
              unit={selected}
              canMove={moveTargets(selected, nodes).length > 0}
              childTypes={allowedChildTypes(selected, nodes)}
              onDialog={(d, t) => {
                if (t) setChildType(t);
                setDialog(d);
              }}
              onArchived={() => setSel(null)}
            />
          )}
        </div>
      </div>

      {dialog && selected && (
        <UnitDialog
          mode={dialog}
          childType={dialog === 'course' ? 'COURSE' : childType}
          unit={dialog === 'course' ? root! : selected}
          nodes={nodes}
          onClose={() => setDialog(null)}
          onCreated={(id) => {
            setSel(id);
            setOpen((o) => ({ ...o, [selected.id]: true }));
          }}
        />
      )}
    </>
  );
}

function UnitPanel({
  unit,
  canMove,
  childTypes,
  onDialog,
  onArchived,
}: {
  unit: TreeNode;
  /** False when no other place can hold this unit right now. */
  canMove: boolean;
  /** What "+ Add" may create here (a course: sub-course and/or year). */
  childTypes: TreeNode['type'][];
  onDialog: (d: 'rename' | 'move' | 'child', childType?: TreeNode['type']) => void;
  onArchived: () => void;
}) {
  const qc = useQueryClient();
  const { confirm, toast } = useOverlay();
  const detail = useQuery({ queryKey: ['admin', 'unit', unit.id], queryFn: () => api<UnitDetail>(`/admin/units/${unit.id}`) });
  const archive = useMutation({
    mutationFn: () => api(`/admin/units/${unit.id}/archive`, { method: 'POST' }),
    onSuccess: () => {
      toast(`${unit.name} archived.`);
      void qc.invalidateQueries({ queryKey: ['admin'] });
      onArchived();
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  const d = detail.data;
  const tile = { borderRadius: 14, border: '1px solid var(--line)', background: '#fff', padding: 12 } as const;

  return (
    <>
      <section className="card" style={{ padding: 22 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span className="badge b-ink">{TYPE_LABEL[unit.type]}</span>
          <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
            {unit.path}
          </span>
        </div>
        <h2 style={{ fontSize: 'var(--fs-section-title)', fontWeight: 600, marginTop: 10 }}>{d?.label ? (unit.type === 'SECTION' ? d.label.replace(/ · (\S+)$/, ' · Section $1') : unit.name) : unit.name}</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(140px, 100%), 1fr))', gap: 12, marginTop: 16 }}>
          <div style={tile}>
            <div className="label">Students</div>
            <div className="disp" style={{ fontSize: '1.75rem', fontWeight: 600 }}>
              {nf(unit.students)}
            </div>
          </div>
          {unit.type === 'SECTION' && (
            <div style={tile}>
              <div className="label">Teachers</div>
              <div className="disp" style={{ fontSize: '1.75rem', fontWeight: 600 }}>
                {unit.teachers}
              </div>
            </div>
          )}
          {unit.type === 'COURSE' && (
            <div style={tile}>
              <div className="label">Head</div>
              <div style={{ fontSize: '0.875rem', fontWeight: 600, marginTop: 8 }}>{d?.heads.map((h) => h.name).join(', ') || '—'}</div>
            </div>
          )}
          {(unit.type === 'SECTION' || unit.type === 'COURSE') && (
            <div style={tile}>
              <div className="label">Chat group</div>
              <div className="mono" style={{ fontSize: 'var(--fs-sm)', fontWeight: 700, color: d?.chat ? 'var(--ok)' : 'var(--muted)', marginTop: 8 }}>
                {d?.chat ? (d.chat.readOnly ? '✓ read only' : '✓ auto-created') : unit.type === 'COURSE' ? '—' : 'missing'}
              </div>
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
          {unit.type !== 'UNIVERSITY' && (
            <>
              <button type="button" className="btn btn-g btn-sm" onClick={() => onDialog('rename')}>
                Rename
              </button>
              {canMove && (
                <button type="button" className="btn btn-g btn-sm" onClick={() => onDialog('move')}>
                  Move
                </button>
              )}
            </>
          )}
          {/* The university's own "+ Add course" sits under the tree. */}
          {unit.type !== 'UNIVERSITY' &&
            childTypes.map((t) => (
              <button key={t} type="button" className="btn btn-g btn-sm" onClick={() => onDialog('child', t)}>
                + Add {t === 'COURSE' && unit.type === 'COURSE' ? 'sub-course' : TYPE_LABEL[t].toLowerCase()}
              </button>
            ))}
          {unit.type !== 'UNIVERSITY' && (
            <button
              type="button"
              className="btn btn-g btn-sm"
              disabled={archive.isPending}
              onClick={async () => {
                const ok = await confirm({
                  title: `Archive ${unit.name}?`,
                  body: 'It disappears from the tree, its section chats become read only, and nobody new can be placed in it. Attendance history stays.',
                  confirmLabel: 'Archive',
                  danger: true,
                });
                if (ok) archive.mutate();
              }}
            >
              Archive
            </button>
          )}
        </div>
        {unit.type !== 'UNIVERSITY' && !canMove && (
          <p className="muted" style={{ marginTop: 10, fontSize: 'var(--fs-xs)' }}>
            No other place can hold this {TYPE_LABEL[unit.type].toLowerCase()} right now.
            {unit.type === 'COURSE'
              ? ' A course goes under the university or under a course that holds no years; create one with “+ Add course” to group courses.'
              : unit.type === 'YEAR'
                ? ' A year goes under a course that holds no sub-courses.'
                : ' A section goes under a year.'}
          </p>
        )}
      </section>
      {unit.type === 'SECTION' && d && <TeachersCard unit={d} />}
      {unit.type === 'SECTION' && d && <TimetableCard unit={d} />}
    </>
  );
}

function TeachersCard({ unit }: { unit: UnitDetail }) {
  const qc = useQueryClient();
  const { toast, confirm } = useOverlay();
  const faculty = useQuery({ queryKey: ['admin', 'faculty'], queryFn: () => api<{ id: string; name: string; courseIds: string[]; subjectIds: string[] }[]>('/admin/faculty') });
  const subjects = useQuery({ queryKey: ['admin', 'subjects'], queryFn: () => api<{ id: string; code: string; name: string; shortName: string }[]>('/admin/subjects') });
  const tree = useTree();
  const [teacherId, setTeacherId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  // Only teachers whose branch is this section's course or any course above it (a B.Tech branch
  // covers B.Tech ECE), and only subjects the chosen teacher can teach.
  const coursesAbove = useMemo(() => {
    const byId = new Map((tree.data ?? []).map((n) => [n.id, n]));
    const out: string[] = [];
    for (let cur = byId.get(unit.id); cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) if (cur.type === 'COURSE') out.push(cur.id);
    return out;
  }, [tree.data, unit.id]);
  const eligible = (faculty.data ?? []).filter((f) => f.courseIds.some((id) => coursesAbove.includes(id)));
  const chosen = eligible.find((f) => f.id === teacherId);
  const canTeach = (subjects.data ?? []).filter((s) => chosen?.subjectIds.includes(s.id));
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin'] });
  const assign = useMutation({
    mutationFn: () => api(`/admin/units/${unit.id}/teachers`, { body: { teacherId, subjectId } }),
    onSuccess: () => (toast('Assigned. They now moderate the section chat.'), setTeacherId(''), setSubjectId(''), refresh()),
    onError: (e) => toast(e.message, 'bad'),
  });
  const remove = useMutation({
    mutationFn: (aid: string) => api(`/admin/units/${unit.id}/teachers/${aid}`, { method: 'DELETE' }),
    onSuccess: refresh,
    // Without this a refused removal looked like a button that does nothing.
    onError: (e) => toast(e.message, 'bad'),
  });

  return (
    <section className="card" style={{ overflow: 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 20px 6px' }}>
        <span className="label">Teachers in this section</span>
      </div>
      {unit.teaching.length === 0 ? (
        <p className="muted" style={{ padding: '10px 20px 14px', fontSize: '0.875rem' }}>
          No teachers yet. Assign one below.
        </p>
      ) : (
        <ul>
          {unit.teaching.map((t) => (
            <li key={t.id} className="row" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '12px 20px', fontSize: '0.875rem' }}>
              <span style={{ fontWeight: 600, flex: 1 }}>{t.teacher.name}</span>
              <span className="chip">{t.subject.name}</span>
              <button
                type="button"
                className="btn btn-g btn-sm"
                onClick={async () => {
                  if (await confirm({ title: `Remove ${t.teacher.name} from ${t.subject.shortName}?`, body: 'They stop seeing this section in attendance. Past sessions stay.', confirmLabel: 'Remove', danger: true }))
                    remove.mutate(t.id);
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          assign.mutate();
        }}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '14px 20px', borderTop: '1px solid var(--line)', background: '#fff' }}
      >
        <select className="input" style={{ flex: '1 1 200px' }} aria-label="Teacher" value={teacherId} onChange={(e) => (setTeacherId(e.target.value), setSubjectId(''))}>
          <option value="">{eligible.length ? 'Choose a teacher…' : 'No teachers in this branch yet'}</option>
          {eligible.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <select className="input" style={{ flex: '1 1 160px' }} aria-label="Subject" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} disabled={!chosen}>
          <option value="">{chosen && !canTeach.length ? 'No “can teach” subjects' : 'Subject'}</option>
          {canTeach.map((s) => (
            <option key={s.id} value={s.id}>
              {s.shortName} · {s.name}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn-p" disabled={!teacherId || !subjectId || assign.isPending}>
          Assign
        </button>
        <p className="muted" style={{ flexBasis: '100%', fontSize: 'var(--fs-xs)', margin: 0 }}>
          Only teachers with this branch, and the subjects they can teach, are listed. Set those on the teacher’s profile (Users).
        </p>
      </form>
    </section>
  );
}

function TimetableCard({ unit }: { unit: UnitDetail }) {
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [assignment, setAssignment] = useState('');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('10:00');
  const [mode, setMode] = useState<'IN_PERSON' | 'ONLINE' | 'LAB'>('IN_PERSON');
  const [room, setRoom] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin', 'unit', unit.id] });
  const add = useMutation({
    mutationFn: () => {
      const a = unit.teaching.find((t) => t.id === assignment)!;
      return api(`/admin/units/${unit.id}/timetable`, { body: { subjectId: a.subject.id, teacherId: a.teacher.id, days, startTime: start, endTime: end, mode, roomName: room || undefined } });
    },
    onSuccess: () => (toast('Added to the timetable.'), setRoom(''), refresh()),
    onError: (e) => toast(e.message, 'bad'),
  });
  const remove = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const sid of ids) await api(`/admin/units/${unit.id}/timetable/${sid}`, { method: 'DELETE' });
    },
    onSuccess: refresh,
    // One row here is several slots (one per day), removed one by one: a failure part-way
    // leaves some removed, so reload the list as well as reporting it.
    onError: (e) => (toast(`Could not remove the whole timetable entry: ${e.message}`, 'bad'), refresh()),
  });
  return (
    <section className="card" style={{ padding: 20 }}>
      <div className="label" style={{ marginBottom: 10 }}>
        Timetable · optional
      </div>
      {unit.timetable.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl-stack stack-flow" ref={stackTable} style={{ width: '100%', minWidth: 480, borderCollapse: 'collapse', fontSize: '0.875rem' }}>
            <tbody>
              {unit.timetable.map((t) => (
                <tr key={t.ids[0]} className="row">
                  <td className="mono" style={{ padding: '8px 0', fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
                    {t.daysLabel} {t.startTime}
                  </td>
                  <td style={{ fontWeight: 600 }}>{t.subject}</td>
                  <td>{t.mode === 'ONLINE' ? 'Online' : (t.roomName ?? '—')}</td>
                  <td className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                    {t.mode === 'ONLINE' ? 'meeting' : t.teacher}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button type="button" className="btn btn-g btn-sm" disabled={remove.isPending} onClick={() => remove.mutate(t.ids)} aria-label={`Remove ${t.subject} ${t.daysLabel}`}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {unit.teaching.length > 0 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
          style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12, alignItems: 'center' }}
        >
          <div role="group" aria-label="Days" style={{ display: 'flex', gap: 4 }}>
            {DAYS.map((dname, i) => {
              const d = i + 1;
              const on = days.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  className="mono"
                  onClick={() => setDays((x) => (on ? x.filter((y) => y !== d) : [...x, d]))}
                  style={{ height: 32, padding: '0 8px', borderRadius: 8, border: '2px solid var(--ink)', background: on ? 'var(--ink)' : '#fff', color: on ? 'var(--lime)' : 'var(--ink)', fontSize: 'var(--fs-2xs)', fontWeight: 700, cursor: 'pointer' }}
                >
                  {dname}
                </button>
              );
            })}
          </div>
          <input className="sel" type="time" value={start} onChange={(e) => setStart(e.target.value)} aria-label="Start" />
          <input className="sel" type="time" value={end} onChange={(e) => setEnd(e.target.value)} aria-label="End" />
          <select className="sel" value={assignment} onChange={(e) => setAssignment(e.target.value)} aria-label="Subject and teacher">
            <option value="">Subject…</option>
            {unit.teaching.map((t) => (
              <option key={t.id} value={t.id}>
                {t.subject.shortName} · {t.teacher.name}
              </option>
            ))}
          </select>
          <select className="sel" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} aria-label="Mode">
            <option value="IN_PERSON">Room</option>
            <option value="LAB">Lab</option>
            <option value="ONLINE">Online</option>
          </select>
          {mode !== 'ONLINE' && <input className="sel" style={{ width: 110 }} placeholder="Room 204" value={room} onChange={(e) => setRoom(e.target.value)} aria-label="Room" />}
          <button type="submit" className="btn btn-p btn-sm" disabled={!assignment || !days.length || add.isPending}>
            Add
          </button>
        </form>
      ) : (
        <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
          Assign teachers first, then add their classes here.
        </p>
      )}
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 8 }}>
        Teachers get the section, subject and room filled in when they start attendance.
      </p>
    </section>
  );
}

function UnitDialog({
  mode,
  childType: newType,
  unit,
  nodes,
  onClose,
  onCreated,
}: {
  mode: 'rename' | 'move' | 'child' | 'course';
  /** For "child" / "course": the type to create. */
  childType: TreeNode['type'];
  unit: TreeNode;
  nodes: TreeNode[];
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const [name, setName] = useState(mode === 'rename' ? unit.name : '');
  const [shortName, setShortName] = useState(mode === 'rename' ? unit.shortName : '');
  // Readable destinations; ones that already hold a unit with this name are shown but disabled.
  const targets = mode === 'move' ? moveTargets(unit, nodes) : [];
  const blockedCount = targets.filter((t) => t.blocked).length;
  const [parentId, setParentId] = useState('');
  // Rename keeps the unit's own type (for placeholders); create uses the chosen type.
  const childType: TreeNode['type'] = mode === 'rename' ? unit.type : mode === 'course' ? 'COURSE' : newType;
  const run = useMutation({
    mutationFn: () =>
      mode === 'rename'
        ? api(`/admin/units/${unit.id}`, { method: 'PATCH', body: { name, shortName: shortName || undefined } })
        : mode === 'move'
          ? api(`/admin/units/${unit.id}`, { method: 'PATCH', body: { parentId } })
          : api<{ id: string }>('/admin/units', { body: { parentId: unit.id, name, shortName: shortName || undefined, type: childType } }),
    onSuccess: (res) => {
      toast(mode === 'rename' ? 'Renamed.' : mode === 'move' ? 'Moved. Chat groups and targeting follow the new place.' : 'Created.');
      void qc.invalidateQueries({ queryKey: ['admin'] });
      if ((mode === 'child' || mode === 'course') && res && typeof res === 'object' && 'id' in res) onCreated((res as { id: string }).id);
      onClose();
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  const title =
    mode === 'rename' ? `Rename ${unit.name}` : mode === 'move' ? `Move ${unit.name}` : `Add ${TYPE_LABEL[childType ?? 'SECTION'].toLowerCase()} under ${unit.name}`;
  const placeholder = { COURSE: 'B.Tech CSE', YEAR: '2025', SECTION: 'Section D', UNIVERSITY: '' }[childType ?? 'SECTION'];
  return (
    <Dialog open onClose={onClose} title={title} labelledBy="unit-dlg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run.mutate();
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        {mode === 'move' ? (
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              New place
            </span>
            <select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">Choose…</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id} disabled={!!t.blocked}>
                  {t.blocked ? `${t.label} — ${t.blocked}` : t.label}
                </option>
              ))}
            </select>
            <p className="muted" style={{ marginTop: 8, fontSize: 'var(--fs-xs)' }}>
              Everything inside {unit.name} moves with it: {unit.type === 'COURSE' ? 'its sub-courses, years, sections, students, ' : unit.type === 'YEAR' ? 'its sections, students, ' : unit.type === 'SECTION' ? 'its students, teachers, ' : ''}chat groups
              and announcement targeting follow the new place. Attendance history is kept.
            </p>
            {blockedCount > 0 && (
              <p className="muted" style={{ marginTop: 6, fontSize: 'var(--fs-xs)' }}>
                {blockedCount === 1 ? 'One place' : `${blockedCount} places`} already {blockedCount === 1 ? 'has' : 'have'} a {TYPE_LABEL[unit.type].toLowerCase()} called “
                {unit.shortName || unit.name}”. Rename one of them first
                {unit.type === 'YEAR' ? ', or move the sections one by one into the existing year' : ''}.
              </p>
            )}
          </label>
        ) : (
          <>
            <label>
              <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                Name
              </span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={placeholder} required maxLength={80} />
            </label>
            <label>
              <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                Short name (used in labels like “B.Tech · 2023 · B”)
              </span>
              <input className="input" value={shortName} onChange={(e) => setShortName(e.target.value)} placeholder={childType === 'SECTION' ? 'D' : childType === 'COURSE' ? 'B.Tech' : '2025'} maxLength={30} />
            </label>
            {childType === 'SECTION' && mode !== 'rename' && (
              <p className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                A section chat is created automatically.
              </p>
            )}
          </>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-g" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-p" disabled={run.isPending || (mode === 'move' ? !parentId : !name.trim())}>
            {run.isPending ? 'Saving…' : mode === 'move' ? 'Move' : mode === 'rename' ? 'Save' : 'Create'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

import type { TeacherTeaching } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useMemo, useState } from 'react';
import { useOverlay } from '../../components/overlay';
import { ErrorBox, Spinner } from '../../components/ui';
import { api } from '../../lib/api';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Admin › Users › teacher: what this teacher may teach and what they teach. Branches and the
 * can-teach list come first; classes (section × subject) can only use them (the server checks too).
 */
export function TeachingCard({ userId }: { userId: string }) {
  const qc = useQueryClient();
  const { toast, confirm } = useOverlay();
  const key = ['admin', 'teaching', userId];
  const q = useQuery({ queryKey: key, queryFn: () => api<TeacherTeaching>(`/admin/users/${userId}/teaching`) });
  const done = (data: TeacherTeaching, msg: string) => {
    qc.setQueryData(key, data);
    // Lists elsewhere (users, org tree, history) show teaching too.
    void qc.invalidateQueries({ queryKey: ['admin'], predicate: (x) => x.queryKey[1] !== 'teaching' });
    toast(msg);
  };
  const profile = useMutation({
    mutationFn: (body: { courseIds: string[]; subjectIds: string[] }) => api<TeacherTeaching>(`/admin/users/${userId}/teaching`, { method: 'PUT', body }),
    onSuccess: (d) => done(d, 'Saved. Logged in the audit log.'),
    onError: (e) => toast(e.message, 'bad'),
  });
  const assign = useMutation({
    mutationFn: (body: { subjectId: string; sectionIds: string[] }) => api<TeacherTeaching>(`/admin/users/${userId}/teaching/assignments`, { body }),
    onSuccess: (d) => (done(d, 'Classes assigned. The teacher joins those section chats as moderator.'), setPicked([])),
    onError: (e) => toast(e.message, 'bad'),
  });
  const remove = useMutation({
    mutationFn: (assignmentId: string) => api<TeacherTeaching>(`/admin/users/${userId}/teaching/assignments/${assignmentId}`, { method: 'DELETE' }),
    onSuccess: (d) => done(d, 'Class removed.'),
    onError: (e) => toast(e.message, 'bad'),
  });

  const [subjectId, setSubjectId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const t = q.data;
  const branch = useMemo(() => {
    if (!t) return null;
    const id = branchId || (t.courses.length === 1 ? t.courses[0]!.id : '');
    return t.options.courses.find((c) => c.id === id && t.courses.some((x) => x.id === id)) ?? null;
  }, [t, branchId]);

  if (q.isLoading) return <section className="card" style={{ padding: 22 }}><Spinner /></section>;
  if (q.error || !t) return <section className="card" style={{ padding: 22 }}><ErrorBox error={q.error} onRetry={() => void q.refetch()} /></section>;

  const courseIds = t.courses.map((c) => c.id);
  const subjectIds = t.subjects.map((s) => s.id);
  const busy = profile.isPending || assign.isPending || remove.isPending;
  const taken = new Set(t.assignments.filter((a) => a.subject.id === subjectId).map((a) => a.sectionId));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (subjectId && picked.length) assign.mutate({ subjectId, sectionIds: picked });
  };

  return (
    <section id="teaching" className="card" style={{ padding: 22, marginBottom: 24 }} aria-label="Teaching">
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 14 }}>
        <span className="label">Teaching</span>
        <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
          {plural(t.assignments.length, 'class', 'classes')} · {plural(t.subjects.length, 'subject')} · {plural(t.courses.length, 'branch', 'branches')}
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 20 }}>
        <ChipPicker
          title="Branches"
          hint="Courses this teacher belongs to. Sections can only come from these."
          chosen={t.courses.map((c) => ({ id: c.id, label: c.name }))}
          options={t.options.courses.map((c) => ({ id: c.id, label: c.name }))}
          placeholder="Add branch…"
          disabled={busy}
          onAdd={(id) => profile.mutate({ courseIds: [...courseIds, id], subjectIds })}
          onRemove={(id) => profile.mutate({ courseIds: courseIds.filter((x) => x !== id), subjectIds })}
        />
        <ChipPicker
          title="Can teach"
          hint="Subjects this teacher is allowed to teach."
          chosen={t.subjects.map((s) => ({ id: s.id, label: s.shortName, title: `${s.code} · ${s.name}` }))}
          options={t.options.subjects.map((s) => ({ id: s.id, label: `${s.shortName} — ${s.name}` }))}
          placeholder="Add subject…"
          disabled={busy}
          onAdd={(id) => profile.mutate({ courseIds, subjectIds: [...subjectIds, id] })}
          onRemove={(id) => profile.mutate({ courseIds, subjectIds: subjectIds.filter((x) => x !== id) })}
        />
      </div>

      <div className="label" style={{ margin: '22px 0 8px' }}>
        Classes ({t.assignments.length})
      </div>
      {t.assignments.length === 0 ? (
        <p className="muted" style={{ fontSize: '0.875rem' }}>No classes yet. Assign sections below.</p>
      ) : (
        <ul>
          {t.assignments.map((a) => (
            <li key={a.id} className="row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', fontSize: '0.875rem' }}>
              <span style={{ flex: 1, fontWeight: 600 }}>{a.section}</span>
              <span className="chip mono" style={{ fontSize: 'var(--fs-xs)' }} title={a.subject.name}>
                {a.subject.shortName}
              </span>
              <button
                type="button"
                className="btn btn-g btn-sm"
                disabled={busy}
                aria-label={`Remove ${a.subject.shortName} in ${a.section}`}
                onClick={async () => {
                  if (await confirm({ title: `Remove ${a.subject.shortName} · ${a.section}?`, body: 'The teacher can no longer take attendance or see reports for this class. Past records stay.', confirmLabel: 'Remove class', danger: true }))
                    remove.mutate(a.id);
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={submit} style={{ marginTop: 16, padding: 16, borderRadius: 14, background: 'var(--tint)' }} aria-label="Assign classes">
        <div className="label" style={{ marginBottom: 10 }}>Assign classes</div>
        {!t.courses.length || !t.subjects.length ? (
          <p className="muted" style={{ fontSize: '0.875rem' }}>Add at least one branch and one “can teach” subject first.</p>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 12 }}>
              <label>
                <span className="label" style={{ display: 'block', marginBottom: 6 }}>Subject</span>
                <select className="input" value={subjectId} onChange={(e) => (setSubjectId(e.target.value), setPicked([]))}>
                  <option value="">Choose subject…</option>
                  {t.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.shortName} — {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="label" style={{ display: 'block', marginBottom: 6 }}>Branch</span>
                <select className="input" value={branch?.id ?? ''} onChange={(e) => (setBranchId(e.target.value), setPicked([]))}>
                  {t.courses.length > 1 && <option value="">Choose branch…</option>}
                  {t.courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {branch && (
              <fieldset style={{ border: 0, padding: 0, margin: '14px 0 0' }}>
                <legend className="label" style={{ marginBottom: 6 }}>Sections</legend>
                {branch.years.length === 0 && <p className="muted" style={{ fontSize: '0.875rem' }}>This branch has no years or sections yet (Org structure).</p>}
                {branch.years.map((y) => (
                  <div key={y.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '6px 0' }}>
                    <span className="mono" style={{ width: 56, fontSize: 'var(--fs-xs)', fontWeight: 700 }}>{y.name}</span>
                    {y.sections.map((s) => {
                      const already = taken.has(s.id);
                      const on = already || picked.includes(s.id);
                      return (
                        <label key={s.id} className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: already ? 'default' : 'pointer', opacity: already ? 0.6 : 1 }} title={already ? 'Already teaches this subject here' : undefined}>
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={already || !subjectId}
                            onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))}
                            aria-label={`${y.name} section ${s.name}`}
                            style={{ accentColor: 'var(--ink)' }}
                          />
                          {s.name}
                        </label>
                      );
                    })}
                    {y.sections.length === 0 && <span className="muted" style={{ fontSize: 'var(--fs-sm)' }}>no sections</span>}
                  </div>
                ))}
              </fieldset>
            )}
            <button type="submit" className="btn btn-p" style={{ marginTop: 14 }} disabled={!subjectId || !picked.length || busy}>
              {assign.isPending ? 'Assigning…' : picked.length ? `Assign ${plural(picked.length, 'section')}` : 'Assign'}
            </button>
          </>
        )}
      </form>
    </section>
  );
}

function ChipPicker({
  title,
  hint,
  chosen,
  options,
  placeholder,
  disabled,
  onAdd,
  onRemove,
}: {
  title: string;
  hint: string;
  chosen: { id: string; label: string; title?: string }[];
  options: { id: string; label: string }[];
  placeholder: string;
  disabled: boolean;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const left = options.filter((o) => !chosen.some((c) => c.id === o.id));
  return (
    <div>
      <div className="label" style={{ marginBottom: 4 }}>{title}</div>
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginBottom: 8 }}>{hint}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {chosen.length === 0 && <span className="muted" style={{ fontSize: 'var(--fs-sm)' }}>None yet.</span>}
        {chosen.map((c) => (
          <span key={c.id} className="chip" title={c.title} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {c.label}
            <button type="button" onClick={() => onRemove(c.id)} disabled={disabled} aria-label={`Remove ${c.label}`} style={{ border: 0, background: 'none', cursor: 'pointer', fontWeight: 700, padding: 0, lineHeight: 1 }}>
              ×
            </button>
          </span>
        ))}
      </div>
      {left.length > 0 && (
        <select className="input" value="" disabled={disabled} aria-label={placeholder} onChange={(e) => e.target.value && onAdd(e.target.value)}>
          <option value="">{placeholder}</option>
          {left.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

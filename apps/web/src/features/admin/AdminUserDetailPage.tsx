import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Dialog, useOverlay } from '../../components/overlay';
import { Badge, ErrorBox, initials, Spinner, timeAgo } from '../../components/ui';
import { api } from '../../lib/api';
import type { StaffCredentials } from '@nextwave/shared';
import { useMe } from '../../app/auth';
import { courseOptions, ROLE_BADGE, sectionOptions, useTree } from './adminApi';
import { CredentialsDialog, STAFF_ROLE_OPTIONS } from './StaffDialogs';
import { TeachingCard } from './TeachingCard';

interface Detail {
  id: string;
  name: string;
  email: string;
  role: 'STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN';
  status: 'PENDING' | 'ACTIVE' | 'BLOCKED';
  blockedReason: string | null;
  enrollmentId: string | null;
  emailEnrollmentId: string | null;
  idMismatch: boolean;
  inRoster: boolean;
  category: 'STUDENT' | 'STAFF';
  mustChangePassword: boolean;
  tempPasswordExpiresAt: string | null;
  section: { id: string; label: string; name: string } | null;
  headOf: { id: string; name: string }[];
  memberships: { type: string; title: string | null; readOnly: boolean }[];
  appeals: Partial<Record<'OPEN' | 'ACCEPTED' | 'REJECTED', number>>;
  attendance: { overall: number; total: number; lowest: { name: string; percent: number; below: boolean } | null; reviewThisMonth: number } | null;
  history: { at: string; action: string; summary: string }[];
}

/** AdminUserDetail.html — one person: role & place, attendance, history. */
export function AdminUserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { toast, confirm } = useOverlay();
  const tree = useTree();
  const q = useQuery({ queryKey: ['admin', 'user', id], queryFn: () => api<Detail>(`/admin/users/${id}`) });
  const [role, setRole] = useState<Detail['role']>('STUDENT');
  const [sectionId, setSectionId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [blockOpen, setBlockOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [credentials, setCredentials] = useState<StaffCredentials | null>(null);
  const me = useMe();
  const { hash } = useLocation();
  const isTeacher = q.data && (q.data.role === 'FACULTY' || q.data.role === 'HEAD') && q.data.status === 'ACTIVE';

  // "Approve & set teaching" lands on #teaching: bring the card into view once it is there.
  useEffect(() => {
    if (hash === '#teaching' && isTeacher) setTimeout(() => document.getElementById('teaching')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
  }, [hash, isTeacher]);

  // The form is filled from the server once per person, not on every new `q.data`. Any admin
  // mutation invalidates ['admin'] and focus refetches too, and each of those used to reset the
  // selects and wipe a role or course the admin had picked but not saved yet.
  const seededFor = useRef<string | null>(null);
  useEffect(() => {
    if (!q.data || seededFor.current === q.data.id) return;
    seededFor.current = q.data.id;
    setRole(q.data.role);
    setSectionId(q.data.section?.id ?? '');
    setCourseId(q.data.headOf[0]?.id ?? '');
  }, [q.data]);

  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin'] });
  const save = useMutation({
    mutationFn: () =>
      api(`/admin/users/${id}`, {
        method: 'PATCH',
        body: { role, ...(role === 'STUDENT' ? { sectionId: sectionId || null } : {}), ...(role === 'HEAD' && courseId ? { courseId } : {}) },
      }),
    onSuccess: () => {
      toast(role !== q.data?.role ? 'Saved. This person was signed out and must sign in again with the new role.' : 'Saved. Logged in the audit log.');
      // Nothing is unsaved now: take the form from the server again after the refetch.
      seededFor.current = null;
      refresh();
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  const block = useMutation({
    mutationFn: () => api(`/admin/users/${id}/block`, { body: { reason } }),
    onSuccess: () => (toast('Blocked and signed out.'), setBlockOpen(false), setReason(''), refresh()),
    onError: (e) => toast(e.message, 'bad'),
  });
  const unblock = useMutation({ mutationFn: () => api(`/admin/users/${id}/unblock`, { method: 'POST' }), onSuccess: () => (toast('Unblocked.'), refresh()), onError: (e) => toast(e.message, 'bad') });
  const reissue = useMutation({
    mutationFn: () => api<StaffCredentials>(`/admin/users/${id}/temp-password`, { method: 'POST' }),
    onSuccess: (c) => (setCredentials(c), refresh()),
    onError: (e) => toast(e.message, 'bad'),
  });
  const logoutAll = useMutation({ mutationFn: () => api(`/admin/users/${id}/logout-all`, { method: 'POST' }), onSuccess: () => toast('Signed out everywhere.'), onError: (e) => toast(e.message, 'bad') });

  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  const u = q.data;
  const blocked = u.status === 'BLOCKED';
  const staff = u.category === 'STAFF';
  const tempExpired = !!(u.mustChangePassword && u.tempPasswordExpiresAt && new Date(u.tempPasswordExpiresAt) <= new Date());
  const dirty = role !== u.role || (role === 'STUDENT' && sectionId !== (u.section?.id ?? '')) || (role === 'HEAD' && courseId !== (u.headOf[0]?.id ?? ''));

  return (
    <>
      <Link to="/admin/users" className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--muted)', textDecoration: 'none' }}>
        ← All users
      </Link>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, margin: '8px 0 24px' }}>
        <div style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
          <div className="mono" style={{ width: 72, height: 72, borderRadius: 20, border: '2px solid var(--ink)', background: 'var(--lime)', boxShadow: 'var(--shadow)', display: 'grid', placeItems: 'center' }}>
            <span style={{ fontSize: '1.5rem', fontWeight: 700 }}>{initials(u.name)}</span>
          </div>
          <div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Badge tone={ROLE_BADGE[u.role]}>{u.role.toLowerCase()}</Badge>
              <Badge tone={blocked ? 'bad' : u.status === 'PENDING' ? 'warn' : 'ok'}>{u.status.toLowerCase()}</Badge>
              {u.mustChangePassword && <Badge tone={tempExpired ? 'bad' : 'warn'}>{tempExpired ? 'temporary password expired' : 'temporary password'}</Badge>}
              {u.role === 'STUDENT' &&
                (u.idMismatch ? <Badge tone="warn">ID mismatch</Badge> : u.inRoster ? <Badge tone="ok">ID matches roster</Badge> : <Badge tone="mute">not in roster</Badge>)}
            </div>
            <h1 style={{ fontSize: 'var(--fs-title)', fontWeight: 600, marginTop: 6 }}>{u.name}</h1>
            <div className="mono muted" style={{ fontSize: 'var(--fs-sm)' }}>
              {u.email}
              {u.enrollmentId ? ` · ${u.enrollmentId}` : ''}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {staff && u.id !== me.id && (
            <button
              type="button"
              className="btn btn-g"
              disabled={reissue.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: `New temporary password for ${u.name}?`,
                    body: 'Their current password stops working and they are signed out everywhere. You get a new temporary password to hand over; they must choose their own at the next sign-in.',
                    confirmLabel: 'Issue new password',
                    danger: true,
                  })
                )
                  reissue.mutate();
              }}
            >
              {reissue.isPending ? 'Issuing…' : 'New temporary password'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-g"
            onClick={async () => {
              if (await confirm({ title: `Sign ${u.name} out everywhere?`, body: 'Every browser and phone signed in to this account is signed out.', confirmLabel: 'Sign out everywhere' }))
                logoutAll.mutate();
            }}
          >
            Sign out everywhere
          </button>
          {blocked ? (
            <button type="button" className="btn btn-g" onClick={() => unblock.mutate()} disabled={unblock.isPending}>
              Unblock
            </button>
          ) : (
            <button type="button" className="btn btn-d" onClick={() => setBlockOpen(true)}>
              Block user
            </button>
          )}
        </div>
      </div>

      {blocked && (
        <div className="callout bad" style={{ fontWeight: 600, marginBottom: 20 }}>
          Blocked. This person is signed out and cannot sign in, chat or join classes. Logged in the audit log.
          {u.blockedReason ? ` Reason: ${u.blockedReason}` : ''}
        </div>
      )}

      {u.mustChangePassword && !blocked && (
        <div className={`callout${tempExpired ? ' bad' : ''}`} style={{ fontWeight: 600, marginBottom: 20 }}>
          {tempExpired
            ? 'The temporary password expired before it was used. Issue a new one with “New temporary password”.'
            : `Waiting for first sign-in: this person still has the temporary password${u.tempPasswordExpiresAt ? ` (works until ${new Date(u.tempPasswordExpiresAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})` : ''}.`}
        </div>
      )}

      {isTeacher && <TeachingCard userId={u.id} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', gap: 24 }}>
        <section className="card" style={{ padding: 22 }}>
          <div className="label" style={{ marginBottom: 12 }}>
            Role &amp; place
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <label>
              <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                Role
              </span>
              {staff ? (
                <select className="input" value={role} onChange={(e) => setRole(e.target.value as Detail['role'])}>
                  {STAFF_ROLE_OPTIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              ) : (
                // A student stays a student: the role is shown, not editable.
                <input className="input" value="Student" readOnly aria-readonly="true" style={{ background: 'var(--paper)' }} />
              )}
            </label>
            {role === 'STUDENT' && (
              <label>
                <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                  Section
                </span>
                <select className="input" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                  <option value="">— no section —</option>
                  {sectionOptions(tree.data).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {role === 'HEAD' && (
              <label>
                <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                  Head of
                </span>
                <select className="input" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                  <option value="">Choose a course…</option>
                  {courseOptions(tree.data).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div style={{ marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {u.memberships.map((m, i) => (
              <span key={i} className="chip">
                {m.type === 'SECTION' || m.type === 'BROADCAST' ? 'Chat: ' : ''}
                {m.title}
                {m.readOnly ? ' (read only)' : ''}
              </span>
            ))}
          </div>
          <button type="button" className="btn btn-p" style={{ marginTop: 16 }} disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : 'Save changes'}
          </button>
          <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 8 }}>
            {staff
              ? `Staff roles only (faculty, head, admin). A staff account cannot become a student account. Changing the role signs this person out everywhere; they sign in again with the new role.${
                  role === 'HEAD'
                    ? u.headOf.length > 1
                      ? ` A head has one course: saving a course here replaces the current ones (${u.headOf.map((h) => h.name).join(', ')}).`
                      : ' A head has one course: choosing another course replaces the current one.'
                    : u.role === 'HEAD'
                      ? ' Moving away from Head removes them as head of their course.'
                      : ''
                }`
              : 'Changing section moves the student to the new section chat and attendance list. A student account cannot become a staff account; add staff under Users › Add staff.'}
          </p>
        </section>

        {u.attendance && (
          <section className="card" style={{ padding: 22 }}>
            <div className="label" style={{ marginBottom: 12 }}>
              Attendance
            </div>
            {u.attendance.total === 0 ? (
              <p className="muted">No closed attendance sessions yet.</p>
            ) : (
              <div style={{ display: 'flex', gap: 22, flexWrap: 'wrap', alignItems: 'baseline' }}>
                <div>
                  <div className="disp" style={{ fontSize: 'var(--fs-stat)', fontWeight: 600 }}>
                    {u.attendance.overall}%
                  </div>
                  <div className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                    overall
                  </div>
                </div>
                {u.attendance.lowest && (
                  <div>
                    <div className="disp" style={{ fontSize: 'var(--fs-stat)', fontWeight: 600, color: u.attendance.lowest.below ? 'var(--danger)' : undefined }}>
                      {u.attendance.lowest.percent}%
                    </div>
                    <div className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                      {u.attendance.lowest.name}
                    </div>
                  </div>
                )}
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 6, fontSize: '0.875rem', marginTop: 12 }}>
              <span>Appeals open / accepted / rejected</span>
              <span className="mono" style={{ fontWeight: 700 }}>
                {u.appeals.OPEN ?? 0} / {u.appeals.ACCEPTED ?? 0} / {u.appeals.REJECTED ?? 0}
              </span>
              <span>Marked “review” this month</span>
              <span className="mono" style={{ fontWeight: 700 }}>
                {u.attendance.reviewThisMonth}
              </span>
            </div>
          </section>
        )}

        <section className="card" style={{ overflow: 'hidden' }}>
          <div className="label" style={{ padding: '22px 22px 6px' }}>
            History for this person
          </div>
          {u.history.length === 0 ? (
            <p className="muted" style={{ padding: '10px 22px 22px' }}>
              Nothing logged yet.
            </p>
          ) : (
            <ul>
              {u.history.map((h, i) => (
                <li key={i} className="row" style={{ display: 'flex', gap: 10, padding: '10px 22px', fontSize: '0.875rem' }}>
                  <span className="mono muted" style={{ width: 70, flex: 'none', fontSize: 'var(--fs-2xs)' }}>
                    {timeAgo(h.at)}
                  </span>
                  <span>{h.summary}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {credentials && <CredentialsDialog credentials={credentials} title="New temporary password" onClose={() => setCredentials(null)} />}

      <Dialog open={blockOpen} onClose={() => setBlockOpen(false)} title={`Block ${u.name}?`} labelledBy="block-dlg" width={460}>
        <p style={{ color: 'var(--ink-2)', marginBottom: 12 }}>They are signed out now and cannot sign in, chat or join classes until unblocked.</p>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Reason (logged)
          </span>
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. abusive messages in chat" maxLength={300} />
        </label>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" className="btn btn-g" onClick={() => setBlockOpen(false)}>
            Cancel
          </button>
          <button type="button" className="btn btn-d" disabled={reason.trim().length < 3 || block.isPending} onClick={() => block.mutate()}>
            Block user
          </button>
        </div>
      </Dialog>
    </>
  );
}

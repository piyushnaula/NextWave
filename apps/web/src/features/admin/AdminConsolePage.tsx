import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useOverlay } from '../../components/overlay';
import { EmptyState, ErrorBox, fmtDate, fmtTime, PageHeader, Spinner, TabPills } from '../../components/ui';
import { api } from '../../lib/api';
import { courseOptions, nf, sectionOptions, useTree } from './adminApi';
import { UsersTab } from './UsersTab';
import { stackTable } from '../../lib/stackTable';

type Tab = 'pending' | 'users' | 'mismatch';

interface Stats {
  users: number;
  students: number;
  pending: number;
  mismatches: number;
  sections: number;
  courses: number;
  liveMeetings: number;
  online: number;
}

/** AdminConsole.html — approvals, users & roles, ID mismatches. */
export function AdminConsolePage() {
  const [params, setParams] = useSearchParams();
  // Old links may still say ?tab=devices (removed in M11): fall back to approvals.
  const raw = params.get('tab');
  const tab: Tab = raw === 'users' || raw === 'mismatch' ? raw : 'pending';
  const stats = useQuery({ queryKey: ['admin', 'stats'], queryFn: () => api<Stats>('/admin/stats'), refetchInterval: 30_000 });
  const s = stats.data;
  const tile = (label: string, value: string | number | undefined, caption: string, color?: string) => (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="num" style={color ? { color } : undefined}>
        {value ?? '—'}
      </div>
      <div className="mono muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 4 }}>
        {caption}
      </div>
    </div>
  );

  return (
    <>
      <PageHeader
        before="Admin "
        highlight="console"
        subtitle="Who gets in, what role they have, and where they belong. Every change is logged."
        actions={
          <>
            <Link to="/admin/audit" className="btn btn-g">
              Audit log
            </Link>
            <Link to="/admin/roster" className="btn btn-p">
              Import roster
            </Link>
          </>
        }
      />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))', gap: 16 }}>
        {tile('Users', s && nf(s.users), s ? `${nf(s.students)} students` : '')}
        {tile('Pending', s?.pending, 'not in roster', 'var(--danger)')}
        {tile('ID mismatch', s?.mismatches, 'email vs roster', 'var(--warn)')}
        {tile('Sections', s?.sections, s ? `in ${s.courses} courses` : '')}
        {tile('Live now', s?.liveMeetings, 'meetings')}
        {tile('Online', s && nf(s.online), 'connections')}
      </div>
      <TabPills
        label="Console sections"
        value={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        style={{ margin: '26px 0 18px' }}
        options={[
          { value: 'pending', label: 'Pending approvals' },
          { value: 'users', label: 'Users & roles' },
          { value: 'mismatch', label: 'ID mismatches' },
        ]}
      />
      {tab === 'pending' && <PendingTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'mismatch' && <MismatchTab />}
    </>
  );
}

interface PendingRow {
  id: string;
  name: string;
  email: string;
  requestedAt: string | null;
  emailEnrollmentId: string | null;
  staffPattern: boolean;
  hint: string | null;
}

function PendingTab() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'approvals'], queryFn: () => api<PendingRow[]>('/admin/approvals') });
  if (q.isLoading) return <section className="card"><Spinner /></section>;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  const rows = q.data!;
  return (
    <section className="card" style={{ overflow: 'hidden' }}>
      {rows.length === 0 ? (
        <div style={{ padding: 36, textAlign: 'center' }}>
          <div className="disp" style={{ fontSize: 'var(--fs-section-title)', fontWeight: 600 }}>
            No one waiting
          </div>
          <p className="muted" style={{ marginTop: 4 }}>
            New sign-ups not in the roster show here.
          </p>
        </div>
      ) : (
        <ul>
          {rows.map((p) => (
            <PendingItem key={p.id} p={p} onDone={() => void qc.invalidateQueries({ queryKey: ['admin'] })} />
          ))}
        </ul>
      )}
    </section>
  );
}

function PendingItem({ p, onDone }: { p: PendingRow; onDone: () => void }) {
  const tree = useTree();
  const { toast, confirm } = useOverlay();
  const sections = sectionOptions(tree.data);
  const courses = courseOptions(tree.data);
  const [role, setRole] = useState<'STUDENT' | 'FACULTY' | 'HEAD' | 'ADMIN'>(p.staffPattern ? 'FACULTY' : 'STUDENT');
  const [place, setPlace] = useState('');
  const navigate = useNavigate();
  const decide = useMutation({
    // `setTeaching` is ours (where to go next), not part of the request.
    mutationFn: ({ setTeaching: _next, ...body }: Record<string, unknown>) => api(`/admin/approvals/${p.id}`, { body }),
    onSuccess: (_d, vars) => {
      toast(vars.decision === 'APPROVE' ? `${p.name} approved.` : `${p.name} rejected.`);
      onDone();
      // Teachers: straight on to branches, can-teach subjects and classes.
      if (vars.setTeaching) navigate(`/admin/users/${p.id}#teaching`);
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  const teaches = role === 'FACULTY' || role === 'HEAD';
  const note = [
    p.requestedAt ? `signed up ${fmtDate(p.requestedAt)} ${fmtTime(p.requestedAt)}` : null,
    'email verified by OTP',
    p.staffPattern ? 'no enrollment ID (staff pattern)' : p.emailEnrollmentId ? `ID ${p.emailEnrollmentId}` : null,
    p.hint,
  ]
    .filter(Boolean)
    .join(' · ');
  const placeOptions = role === 'STUDENT' ? sections : role === 'HEAD' ? courses : [];

  return (
    <li className="row pop" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '14px 20px' }}>
      <div style={{ flex: '1 1 260px', minWidth: 0 }}>
        <div style={{ fontWeight: 600 }}>{p.name}</div>
        <div className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
          {p.email}
        </div>
        <div className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
          {note}
        </div>
      </div>
      <select className="sel" aria-label="Role" value={role} onChange={(e) => (setRole(e.target.value as typeof role), setPlace(''))}>
        <option value="STUDENT">Student</option>
        <option value="FACULTY">Faculty</option>
        <option value="HEAD">Head</option>
        <option value="ADMIN">Admin</option>
      </select>
      {placeOptions.length > 0 && (
        <select className="sel" aria-label={role === 'HEAD' ? 'Course' : 'Section'} value={place} onChange={(e) => setPlace(e.target.value)}>
          <option value="">{role === 'STUDENT' ? 'Choose section…' : 'Choose course…'}</option>
          {placeOptions.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      )}
      {teaches && (
        <button
          type="button"
          className="btn btn-p btn-sm"
          disabled={decide.isPending || (role === 'HEAD' && !place)}
          onClick={() => decide.mutate({ decision: 'APPROVE', role, ...(role === 'HEAD' ? { courseId: place } : {}), setTeaching: true })}
        >
          Approve &amp; set teaching
        </button>
      )}
      <button
        type="button"
        className="btn btn-m btn-sm"
        disabled={decide.isPending || (role === 'STUDENT' && !place) || (role === 'HEAD' && !place)}
        onClick={async () => {
          if (role === 'ADMIN' && !(await confirm({ title: `Make ${p.name} an admin?`, body: 'Admins can change every user, the roster and the policies.', confirmLabel: 'Approve as admin', danger: true })))
            return;
          decide.mutate({ decision: 'APPROVE', role, ...(role === 'STUDENT' ? { sectionId: place } : role === 'HEAD' ? { courseId: place } : {}) });
        }}
      >
        Approve
      </button>
      <button
        type="button"
        className="btn btn-g btn-sm"
        disabled={decide.isPending}
        onClick={async () => {
          if (await confirm({ title: `Reject ${p.name}?`, body: 'Their sign-up is removed. They can sign up again after the roster is fixed.', confirmLabel: 'Reject', danger: true }))
            decide.mutate({ decision: 'REJECT' });
        }}
      >
        Reject
      </button>
    </li>
  );
}

interface FlagRow {
  id: string;
  createdAt: string;
  data: { fromEmail?: string; fromRoster?: string };
  user: { id: string; name: string; email: string; enrollmentId: string | null; emailEnrollmentId: string | null };
}

function MismatchTab() {
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const q = useQuery({ queryKey: ['admin', 'flags', 'ID_MISMATCH'], queryFn: () => api<FlagRow[]>('/admin/flags', { query: { type: 'ID_MISMATCH' } }) });
  const resolve = useMutation({
    mutationFn: ({ id, resolution }: { id: string; resolution: string }) => api(`/admin/flags/${id}/resolve`, { body: { resolution } }),
    onSuccess: () => {
      toast('Fixed. The enrollment ID is saved.');
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  if (q.isLoading) return <section className="card"><Spinner /></section>;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <section className="card" style={{ overflow: 'hidden' }}>
      {q.data!.length === 0 ? (
        <EmptyState title="No mismatches">Every enrollment ID matches its email.</EmptyState>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl-stack" ref={stackTable} style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', fontSize: '0.875rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'left' }}>
                <th className="label" data-nolabel style={{ padding: '12px 20px' }}>
                  Student
                </th>
                <th className="label">From email</th>
                <th className="label">From roster</th>
                <th className="label" style={{ paddingRight: 20 }}>
                  Fix
                </th>
              </tr>
            </thead>
            <tbody>
              {q.data!.map((f) => (
                <tr key={f.id} className="row">
                  <td style={{ padding: '12px 20px', fontWeight: 600 }}>
                    <Link to={`/admin/users/${f.user.id}`} style={{ textUnderlineOffset: 4 }}>
                      {f.user.name}
                    </Link>
                  </td>
                  <td className="mono">{f.user.emailEnrollmentId ?? f.data.fromEmail ?? '—'}</td>
                  <td className="mono" style={{ color: 'var(--danger)', fontWeight: 700 }}>
                    {f.user.enrollmentId ?? f.data.fromRoster ?? '—'}
                  </td>
                  <td style={{ paddingRight: 20 }}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" className="btn btn-g btn-sm" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: f.id, resolution: 'USE_EMAIL' })}>
                        Use email ID
                      </button>
                      <button type="button" className="btn btn-g btn-sm" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: f.id, resolution: 'USE_ROSTER' })}>
                        Use roster ID
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted" style={{ padding: '12px 20px', fontSize: 'var(--fs-xs)', borderTop: '1px solid var(--line)' }}>
        Until fixed, these students see a “check needed” notice. Teachers still mark them in roll call.
      </p>
    </section>
  );
}

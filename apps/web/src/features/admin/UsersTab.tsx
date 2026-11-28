import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog, useOverlay } from '../../components/overlay';
import { Badge, EmptyState, ErrorBox, fmtDate, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { AdminUserRow, courseOptions, isStaff, ROLE_BADGE, useTree } from './adminApi';
import { AddStaffDialog, STAFF_ROLE_OPTIONS } from './StaffDialogs';

const ROLES = ['STUDENT', 'FACULTY', 'HEAD', 'ADMIN'] as const;
const label = (r: string) => r.charAt(0) + r.slice(1).toLowerCase();

function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

/** AdminConsole "Users & roles" tab (also the /admin/users page). Server-side search + keyset paging. */
export function UsersTab() {
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const dq = useDebounced(q);
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const [editing, setEditing] = useState<AdminUserRow | null>(null);
  const [adding, setAdding] = useState(false);

  const list = useInfiniteQuery({
    queryKey: ['admin', 'users', dq, role],
    queryFn: ({ pageParam }) => api<{ items: AdminUserRow[]; nextCursor: string | null }>('/admin/users', { query: { q: dq, role, cursor: pageParam, status: undefined } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const unblock = useMutation({
    mutationFn: (id: string) => api(`/admin/users/${id}/unblock`, { method: 'POST' }),
    onSuccess: () => {
      toast('Unblocked.');
      void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 200px auto', gap: 12, marginBottom: 14 }}>
        <input className="input" placeholder="Search name, email or enrollment ID" aria-label="Search users" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" aria-label="Role filter" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">Any role</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {label(r)}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-p" onClick={() => setAdding(true)}>
          Add staff
        </button>
      </div>
      <p className="muted" style={{ fontSize: 'var(--fs-xs)', margin: '-6px 0 12px' }}>
        Students join by signing up with their university email (roster or approval). Faculty, heads and office staff are added here with a temporary password. A student account never becomes a staff
        account.
      </p>
      <section className="card" style={{ overflow: 'hidden' }}>
        {list.isLoading ? (
          <Spinner />
        ) : list.error ? (
          <div style={{ padding: 16 }}>
            <ErrorBox error={list.error} onRetry={() => void list.refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title="No one found">Try another name, email or enrollment ID.</EmptyState>
        ) : (
          <ul>
            {rows.map((u) => (
              <li key={u.id} className="row" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', padding: '7px 20px', fontSize: '0.875rem' }}>
                <Link to={`/admin/users/${u.id}`} style={{ fontWeight: 600, textUnderlineOffset: 4 }}>
                  {u.name}
                </Link>
                <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                  {u.email}
                </span>
                {u.status === 'BLOCKED' ? <Badge tone="bad">blocked</Badge> : <Badge tone={ROLE_BADGE[u.role]}>{u.role.toLowerCase()}</Badge>}
                {u.mustChangePassword && u.status !== 'BLOCKED' && <Badge tone="warn">temporary password</Badge>}
                <span className="muted" style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)' }}>
                  {u.status === 'BLOCKED' ? `blocked ${fmtDate(u.updatedAt)}${u.blockedReason ? ` · ${u.blockedReason}` : ''}` : u.context}
                </span>
                {u.status === 'BLOCKED' ? (
                  <button type="button" className="btn btn-g btn-xs" onClick={() => unblock.mutate(u.id)} disabled={unblock.isPending}>
                    Unblock
                  </button>
                ) : isStaff(u.role) ? (
                  <button type="button" className="btn btn-g btn-xs" onClick={() => setEditing(u)}>
                    Change role
                  </button>
                ) : (
                  <Link to={`/admin/users/${u.id}`} className="btn btn-g btn-xs">
                    Open
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {list.hasNextPage && (
        <div style={{ textAlign: 'center', marginTop: 14 }}>
          <button type="button" className="btn btn-g btn-sm" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>
            {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
      {editing && <ChangeRoleDialog user={editing} onClose={() => setEditing(null)} />}
      {adding && <AddStaffDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

/** Staff only: faculty ↔ head ↔ admin. Students are not offered here and the server refuses them. */
export function ChangeRoleDialog({ user, onClose }: { user: Pick<AdminUserRow, 'id' | 'name' | 'role'>; onClose: () => void }) {
  const tree = useTree();
  const qc = useQueryClient();
  const { toast } = useOverlay();
  const [role, setRole] = useState(user.role);
  const [courseId, setCourseId] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api(`/admin/users/${user.id}`, {
        method: 'PATCH',
        body: { role, ...(role === 'HEAD' && courseId ? { courseId } : {}) },
      }),
    onSuccess: () => {
      toast('Role saved. The change is in the audit log.');
      void qc.invalidateQueries({ queryKey: ['admin'] });
      onClose();
    },
    onError: (e) => toast(e.message, 'bad'),
  });
  return (
    <Dialog open onClose={onClose} title={`Change role · ${user.name}`} labelledBy="role-dlg">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Role
          </span>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
            {STAFF_ROLE_OPTIONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        {role === 'HEAD' && (
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Head of course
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
        <p className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
          Staff roles only: a staff account cannot become a student account. Saving a new role signs the person out on every device; they sign in again with the new role.
          {role === 'HEAD' ? ' A head has one course: the course chosen here replaces any course they head now.' : user.role === 'HEAD' ? ' They stop being head of their course.' : ''}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-g" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-p" disabled={save.isPending || role === user.role || (role === 'HEAD' && !courseId)} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : 'Save role'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

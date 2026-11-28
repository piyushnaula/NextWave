import { StaffCredentials, suggestStaffEmail } from '@nextwave/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { Dialog, useOverlay } from '../../components/overlay';
import { fmtDate } from '../../components/ui';
import { api } from '../../lib/api';
import { courseOptions, useTree } from './adminApi';

export const STAFF_ROLE_OPTIONS = [
  { value: 'FACULTY', label: 'Faculty' },
  { value: 'HEAD', label: 'Head (HOD)' },
  { value: 'ADMIN', label: 'Admin / office staff' },
] as const;
type StaffRoleValue = (typeof STAFF_ROLE_OPTIONS)[number]['value'];

/**
 * Admin › Users › "Add staff". Staff (faculty, head, admin) never sign up: the admin creates the
 * account here and hands over the email and a temporary password. Students are not created
 * here; they sign up with their university email and are placed by the roster.
 */
export function AddStaffDialog({ onClose }: { onClose: () => void }) {
  const tree = useTree();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [role, setRole] = useState<StaffRoleValue>('FACULTY');
  const [courseId, setCourseId] = useState('');
  // The email follows the name until the admin types in the email box.
  const [emailTyped, setEmailTyped] = useState<string | null>(null);
  const [created, setCreated] = useState<StaffCredentials | null>(null);

  const suggested = suggestStaffEmail(name) ?? '';
  const email = emailTyped ?? suggested;
  const create = useMutation({
    mutationFn: () => api<StaffCredentials>('/admin/staff', { body: { name: name.trim(), role, email: email.trim().toLowerCase(), ...(role === 'HEAD' ? { courseId } : {}) } }),
    onSuccess: (c) => {
      setCreated(c);
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
  });
  const ready = name.trim().length >= 2 && email.trim().length > 0 && (role !== 'HEAD' || !!courseId);

  if (created) return <CredentialsDialog credentials={created} title="Staff account created" onClose={onClose} />;

  function submit(ev: FormEvent) {
    ev.preventDefault();
    if (ready && !create.isPending) create.mutate();
  }

  return (
    <Dialog open onClose={onClose} title="Add staff account" labelledBy="add-staff-dlg" width={500}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Full name
          </span>
          <input className="input" required minLength={2} maxLength={100} placeholder="Dr. Meera Joshi" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Role
          </span>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value as StaffRoleValue)}>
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
            <select className="input" required value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">Choose a course…</option>
              {courseOptions(tree.data).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          <span className="label" style={{ display: 'block', marginBottom: 6 }}>
            Staff email (sign-in ID)
          </span>
          <input
            className="input mono"
            type="email"
            required
            maxLength={254}
            placeholder="meera.joshi@gehu.ac.in"
            value={email}
            onChange={(e) => setEmailTyped(e.target.value)}
          />
          <span className="muted" style={{ display: 'block', marginTop: 4, fontSize: 'var(--fs-xs)' }}>
            {emailTyped === null ? 'Generated from the name. Edit it if the university mailbox is different.' : 'Typed by you. '}
            {emailTyped !== null && suggested && (
              <button type="button" onClick={() => setEmailTyped(null)} style={{ border: 0, background: 'none', padding: 0, font: 'inherit', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', color: 'var(--ink)' }}>
                Use {suggested}
              </button>
            )}
          </span>
        </label>
        {role === 'ADMIN' && (
          <div className="callout bad" style={{ fontSize: 'var(--fs-xs)' }}>
            Admins can change every user, the roster and the policies.
          </div>
        )}
        {create.error && (
          <div className="callout bad" role="alert">
            {create.error.message}
          </div>
        )}
        <p className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
          NextWave generates a temporary password and shows it once on the next screen. The person must choose their own password at first sign-in.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-g" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-p" disabled={!ready || create.isPending}>
            {create.isPending ? 'Creating…' : 'Create account'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Shows the sign-in email and the temporary password exactly once (the server keeps only a hash). */
export function CredentialsDialog({ credentials: c, title, onClose }: { credentials: StaffCredentials; title: string; onClose: () => void }) {
  const { toast } = useOverlay();
  const teaches = c.role === 'FACULTY' || c.role === 'HEAD';
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${what} copied.`);
    } catch {
      toast('Could not copy. Select the text and copy it by hand.', 'bad');
    }
  };
  const field = (label: string, value: string, what: string) => (
    <div>
      <div className="label" style={{ marginBottom: 6 }}>
        {label}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <code
          className="mono"
          data-testid={what === 'Password' ? 'temp-password' : 'staff-email'}
          style={{ flex: 1, minWidth: 0, padding: '10px 12px', borderRadius: 12, background: 'var(--paper)', border: '1.5px solid rgba(21,22,28,.14)', fontSize: '0.95rem', fontWeight: 700, wordBreak: 'break-all', userSelect: 'all' }}
        >
          {value}
        </code>
        <button type="button" className="btn btn-g btn-sm" onClick={() => void copy(value, what)}>
          Copy
        </button>
      </div>
    </div>
  );
  return (
    // Not dismissible: the password is shown exactly once, so a stray Esc or a click outside
    // must not throw it away. It closes through "Done" / "Set teaching" only.
    <Dialog open onClose={onClose} title={title} labelledBy="staff-credentials-dlg" width={500} dismissible={false}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ color: 'var(--ink-2)' }}>
          Give these to <strong>{c.name}</strong> in person or over a channel you trust.
        </p>
        {field('Sign-in email', c.email, 'Email')}
        {field('Temporary password', c.temporaryPassword, 'Password')}
        <div className="callout" style={{ fontSize: 'var(--fs-xs)', fontWeight: 600 }}>
          This password is shown only now and is not stored in readable form. It works until {fmtDate(c.expiresAt)}; at first sign-in the person must choose their own. If it is lost, open the person and
          use “New temporary password”.
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-g" onClick={() => void copy(`NextWave sign-in\nEmail: ${c.email}\nTemporary password: ${c.temporaryPassword}`, 'Email and password')}>
            Copy both
          </button>
          {teaches && (
            <Link to={`/admin/users/${c.id}#teaching`} className="btn btn-g" onClick={onClose}>
              Set teaching
            </Link>
          )}
          <button type="button" className="btn btn-p" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Dialog>
  );
}

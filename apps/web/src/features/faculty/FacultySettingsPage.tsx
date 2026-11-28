import type { FacultyDefaults, SettingsResponse } from '@nextwave/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ReactNode, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, useMe } from '../../app/auth';
import { useOverlay } from '../../components/overlay';
import { ErrorBox, PageHeader, Spinner, timeAgo } from '../../components/ui';
import { api } from '../../lib/api';
import { ChangePasswordCard, EnablePushControl, signOutEverywhere, useSettings } from '../settings/SettingsPage';
import type { Teaching } from './sessionApi';

const grid2 = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 } as const;

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 0', fontSize: '0.875rem', fontWeight: 600 }}>
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} style={{ width: 18, height: 18, accentColor: 'var(--ink)' }} />
    </label>
  );
}
const F = ({ label, children }: { label: string; children: ReactNode }) => (
  <label style={{ display: 'block' }}>
    <span className="label" style={{ display: 'block', marginBottom: 6 }}>
      {label}
    </span>
    {children}
  </label>
);

/** FacultySettings.html — defaults, alerts, account, signed-in devices. */
export function FacultySettingsPage() {
  const me = useMe();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast, confirm } = useOverlay();
  const { q: settings, save } = useSettings();
  const teaching = useQuery({ queryKey: ['att', 'teaching'], queryFn: () => api<Teaching>('/attendance/teaching') });
  const sessions = useQuery({ queryKey: ['me', 'sessions'], queryFn: () => api<{ id: string; device: string; lastUsedAt: string; isCurrent: boolean }[]>('/me/sessions') });
  const [newNote, setNewNote] = useState('');
  const revoke = useMutation({ mutationFn: (id: string) => api(`/me/sessions/${id}`, { method: 'DELETE' }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['me', 'sessions'] }), onError: (e) => toast(e.message, 'bad') });

  if (settings.isLoading) return <Spinner />;
  if (settings.error || !settings.data) return <ErrorBox error={settings.error} />;
  const s = settings.data;
  const d = s.facultyDefaults;
  // Only the changed key goes to the server (it merges partial objects). Sending the whole
  // object let two quick toggles overwrite each other. useSettings updates the cache at once,
  // rolls back and shows the error if the save fails.
  const setD = (patch: Partial<FacultyDefaults>) => save.mutate({ facultyDefaults: patch });
  const setN = (k: keyof SettingsResponse['notifyPrefs'], v: boolean) => save.mutate({ notifyPrefs: { [k]: v } });

  // "DBMS 2023 A, B · DBMS Lab 2024 C"
  const teaches = (() => {
    const map = new Map<string, Map<string, string[]>>();
    for (const sec of teaching.data?.sections ?? []) {
      const [, year, letter] = sec.label.split(' · ');
      for (const sub of sec.subjects) {
        const byYear = map.get(sub.shortName) ?? new Map<string, string[]>();
        byYear.set(year!, [...(byYear.get(year!) ?? []), letter!]);
        map.set(sub.shortName, byYear);
      }
    }
    return [...map].map(([sub, years]) => [...years].map(([y, l]) => `${sub} ${y} ${l.sort().join(', ')}`).join(' · ')).join(' · ');
  })();

  return (
    <>
      <PageHeader before="Settings" subtitle="Your defaults, your alerts, your account." />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: 24 }}>
        <section className="card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="label">Attendance defaults</div>
          <div>
            <Toggle label="Fill from today’s timetable" checked={d.timetablePrefill} onChange={(v) => setD({ timetablePrefill: v })} />
          </div>
          <div>
            <div className="label" style={{ marginBottom: 8 }}>
              Quick notes for changes
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {d.notePresets.map((n) => (
                <span key={n} className="chip">
                  {n}
                  <button type="button" aria-label={`Remove ${n}`} onClick={() => setD({ notePresets: d.notePresets.filter((x) => x !== n) })} style={{ background: 'none', border: 0, cursor: 'pointer', fontWeight: 700, minWidth: 24, minHeight: 24, margin: '-4px -6px -4px 0', padding: 0 }}>
                    ×
                  </button>
                </span>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = newNote.trim();
                  if (v && !d.notePresets.includes(v) && d.notePresets.length < 12) setD({ notePresets: [...d.notePresets, v] });
                  setNewNote('');
                }}
              >
                <input className="sel" placeholder="+ add" value={newNote} onChange={(e) => setNewNote(e.target.value)} maxLength={60} style={{ borderStyle: 'dashed', width: 120 }} aria-label="Add a quick note" />
              </form>
            </div>
          </div>
        </section>

        <section className="card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="label">Meeting defaults</div>
          <F label="Canvas mode at start">
            <select className="input" value={d.canvasMode} onChange={(e) => setD({ canvasMode: e.target.value as FacultyDefaults['canvasMode'] })}>
              <option value="DRAW_ALL_EDIT_OWN">Everyone draws, edit own only</option>
              <option value="HOST_ONLY">Host only</option>
              <option value="ALL_FULL">Everyone full</option>
            </select>
          </F>
          <div>
            <Toggle label="Presence check when taking attendance" checked={d.presenceCheck} onChange={(v) => setD({ presenceCheck: v })} />
            <Toggle label="Post recap to section chat" checked={d.postRecapToChat} onChange={(v) => setD({ postRecapToChat: v })} />
            <Toggle label="Student cameras off at join" checked={d.camerasOffAtJoin} onChange={(v) => setD({ camerasOffAtJoin: v })} />
          </div>
        </section>

        <section className="card" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="label">Alerts</div>
          <div>
            <Toggle label="New appeal from a student" checked={s.notifyPrefs.appealNew} onChange={(v) => setN('appealNew', v)} />
            <Toggle label="Session waiting for review over 1 day" checked={s.notifyPrefs.reviewWaiting} onChange={(v) => setN('reviewWaiting', v)} />
            <Toggle label="Reported message in my sections" checked={s.notifyPrefs.reportedMessage} onChange={(v) => setN('reportedMessage', v)} />
            <Toggle label="Chat messages" checked={s.notifyPrefs.chat} onChange={(v) => setN('chat', v)} />
          </div>
          <EnablePushControl />
          {/* Uncontrolled inputs saved on blur; `key` re-creates them when the saved value
              changes, so a failed save snaps back. An emptied field is not sent (the API
              rejects it), it just keeps the saved time. */}
          <div style={grid2}>
            <F label="Quiet from">
              <input key={s.quietStart} className="input" type="time" defaultValue={s.quietStart} onBlur={(e) => e.target.value && e.target.value !== s.quietStart && save.mutate({ quietStart: e.target.value })} />
            </F>
            <F label="Quiet until">
              <input key={s.quietEnd} className="input" type="time" defaultValue={s.quietEnd} onBlur={(e) => e.target.value && e.target.value !== s.quietEnd && save.mutate({ quietEnd: e.target.value })} />
            </F>
          </div>
        </section>

        <section className="card" style={{ padding: 22 }}>
          <div className="label" style={{ marginBottom: 12 }}>
            Account · from the roster
          </div>
          <dl style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: '10px 12px', fontSize: '0.875rem' }}>
            <dt className="muted">Name</dt>
            <dd style={{ fontWeight: 600 }}>{me.name}</dd>
            <dt className="muted">Email</dt>
            <dd className="mono" style={{ wordBreak: 'break-all' }}>
              {me.email}
            </dd>
            <dt className="muted">Role</dt>
            <dd className="mono">
              {me.role.charAt(0) + me.role.slice(1).toLowerCase()} · {me.headOf[0]?.name ?? me.department ?? 'GEHU'}
            </dd>
            <dt className="muted">Teaches</dt>
            <dd className="mono">{teaches || '—'}</dd>
          </dl>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-d"
              onClick={async () => {
                if (!(await confirm({ title: 'Sign out everywhere?', body: 'Every browser signed in to your account will be signed out, including this one.', confirmLabel: 'Sign out everywhere', danger: true }))) return;
                const done = await signOutEverywhere(logout);
                if (done.ok) navigate('/login');
                else toast(done.message, 'bad');
              }}
            >
              Sign out everywhere
            </button>
          </div>
        </section>

        <section className="card" style={{ overflow: 'hidden' }}>
          <div className="label" style={{ padding: '20px 20px 8px' }}>
            Signed-in devices
          </div>
          <ul>
            {sessions.data?.map((x) => (
              <li key={x.id} className="row" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', padding: '12px 20px', fontSize: '0.875rem' }}>
                <span style={{ fontWeight: 600, flex: 1 }}>{x.device}</span>
                {x.isCurrent ? (
                  <span className="badge b-ok">this device</span>
                ) : (
                  <>
                    <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                      {timeAgo(x.lastUsedAt)}
                    </span>
                    <button type="button" className="btn btn-g btn-sm" onClick={() => revoke.mutate(x.id)}>
                      Sign out
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>

        <ChangePasswordCard />
      </div>
    </>
  );
}

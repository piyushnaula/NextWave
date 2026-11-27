import { ANNOUNCEMENT_LIMITS, createAnnouncementSchema, PosterTreeNode, Priority } from '@nextwave/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DragEvent, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorBox, FieldError, PageHeader, Spinner } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { fmtSize, UploadState, uploadFile, useReach, useScope } from './announcementsApi';
import { effectiveTargets, impliedIds, isAllSelected, toggleNode } from './composeTree';

const istDate = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
/** A date picked in the form means "until the end of that day" on campus. */
const endOfDayIst = (ymd: string) => new Date(`${ymd}T23:59:59+05:30`).toISOString();
const dueAtIst = (ymd: string) => new Date(`${ymd}T23:59:00+05:30`).toISOString();

const segStyle = (on: boolean) => ({
  height: 32,
  border: 0,
  borderRadius: 8,
  padding: '0 14px',
  fontSize: 'var(--fs-xs)',
  fontWeight: 700,
  cursor: 'pointer',
  background: on ? 'var(--ink)' : 'transparent',
  color: on ? 'var(--lime)' : 'var(--ink)',
});

/** ComposeAnnouncement.html — faculty / head / admin. The server re-checks every target. */
export function ComposeAnnouncementPage() {
  const scope = useScope();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState<Priority>('NORMAL');
  const [showUntil, setShowUntil] = useState(() => istDate(new Date(Date.now() + 7 * 86_400_000)));
  const [due, setDue] = useState('');
  const [requiresAck, setRequiresAck] = useState(false);
  const [sender, setSender] = useState<string | null>(null);
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState(false);

  const nodes = useMemo(() => scope.data?.nodes ?? [], [scope.data]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  // A selected ancestor already covers its subtree: show those rows as included, not separately chosen.
  const implied = useMemo(() => impliedIds(nodes, selected), [selected, nodes]);
  const targets = useMemo(() => effectiveTargets(nodes, selected), [selected, nodes]);
  const reach = useReach(targets);
  const today = istDate(new Date());

  const toggle = (n: PosterTreeNode) => setSelected((prev) => toggleNode(nodes, prev, n));

  const draft = {
    title,
    body,
    priority,
    requiresAck,
    targetUnitIds: targets,
    attachmentIds: uploads.filter((u) => u.media?.status === 'READY').map((u) => u.media!.id),
    expiresAt: showUntil ? endOfDayIst(showUntil) : undefined,
    dueAt: due ? dueAtIst(due) : undefined,
    senderLabel: scope.data?.canSetSender && sender && sender.trim() !== scope.data.defaultSender ? sender.trim() : undefined,
  };
  const parsed = createAnnouncementSchema.safeParse(draft);
  const fieldError = (k: string) => (touched && !parsed.success ? parsed.error.issues.find((i) => i.path[0] === k)?.message : undefined);
  const uploading = uploads.some((u) => !u.media && !u.error);

  const post = useMutation({
    mutationFn: () => api<{ id: string; recipientCount: number }>('/announcements', { method: 'POST', body: draft as unknown as Record<string, unknown> }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['ann'] });
      navigate(`/announcements/${r.id}/stats`, { replace: true });
    },
  });

  const addFiles = (files: FileList | File[]) => {
    for (const file of [...files].slice(0, ANNOUNCEMENT_LIMITS.attachmentsMax - uploads.length)) {
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`;
      setUploads((u) => [...u, { key, file, progress: 0 }]);
      const set = (patch: Partial<UploadState>) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...patch } : x)));
      uploadFile(file, 'ANNOUNCEMENT', (progress) => set({ progress }))
        .then((media) => set({ media, progress: 100 }))
        .catch((e: Error) => set({ error: e.message }));
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  };

  if (scope.isLoading) return <Spinner />;
  if (scope.error || !scope.data) return <ErrorBox error={scope.error} onRetry={() => void scope.refetch()} />;
  const s = scope.data;
  const postable = nodes.some((n) => n.canPost);
  const chips = targets.map((id) => byId.get(id)?.label ?? '');
  const important = priority === 'IMPORTANT';
  const scopeHint =
    s.canSetSender && nodes[0]?.canPost ? 'You can post to the whole university or any group below it.' : s.canSetSender ? 'You can post to your course and any group in it.' : 'You can post only to sections you teach. The server checks this too.';
  const checks: { ok: boolean; text: string }[] = [
    targets.length ? { ok: true, text: 'You may post to every target' } : { ok: false, text: 'Pick at least one group' },
    { ok: true, text: 'Push notification to all receivers' },
    important ? { ok: false, text: 'Quiet hours are skipped for “important”' } : { ok: true, text: 'Normal notices wait until quiet hours end' },
    ...(uploading ? [{ ok: false, text: 'Wait for attachments to finish uploading' }] : []),
  ];
  const submit = () => {
    setTouched(true);
    if (!parsed.success || uploading) return;
    post.mutate();
  };
  const serverError = post.error as ApiError | null;

  return (
    <div>
      <PageHeader
        before="New "
        highlight="announcement"
        subtitle="Pick exactly who should get it. Groups below a target get it too."
        actions={
          <Link to="/announcements/mine" className="btn btn-g">
            My past notices
          </Link>
        }
      />

      {/* Stretch: both columns are the form's height; the preview takes the spare space. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'stretch' }}>
        <section className="card" style={{ padding: 26, flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div>
            <div className="label" style={{ marginBottom: 8 }} id="send-to">
              Send to
            </div>
            <div role="group" aria-labelledby="send-to" style={{ borderRadius: 14, border: '2px solid var(--ink)', background: '#fff', padding: 8 }}>
              {nodes.map((n) => {
                const enabled = (n.canPost || n.selectAll) && !implied.has(n.id);
                const checked = implied.has(n.id) || selected.has(n.id) || (n.selectAll && isAllSelected(nodes, selected, n));
                const locked = !n.canPost && !n.selectAll;
                return (
                  <div key={n.id} style={{ paddingLeft: n.depth * 22 }}>
                    <label className={`node${locked ? ' lock' : ''}`} style={{ cursor: enabled ? 'pointer' : 'default' }}>
                      <input type="checkbox" checked={checked} disabled={!enabled} onChange={() => toggle(n)} aria-label={n.label} />
                      {n.type === 'SECTION' ? n.name : <strong>{n.name}</strong>}
                      {n.note && (
                        <span className="mono muted" style={{ fontSize: 'var(--fs-2xs)' }}>
                          {implied.has(n.id) ? 'included' : n.note}
                        </span>
                      )}
                    </label>
                  </div>
                );
              })}
            </div>
            <p className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 6 }}>
              {postable ? scopeHint : 'You do not teach any section yet, so there is nobody you can post to. Ask the admin to assign your classes.'}
            </p>
            <FieldError>{fieldError('targetUnitIds')}</FieldError>
          </div>

          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Title
            </span>
            <input className="input" value={title} maxLength={ANNOUNCEMENT_LIMITS.titleMax} onChange={(e) => setTitle(e.target.value)} placeholder="Quiz 2 on Monday — SQL joins" />
            <FieldError>{fieldError('title')}</FieldError>
          </label>
          <label>
            <span className="label" style={{ display: 'block', marginBottom: 6 }}>
              Message
            </span>
            <textarea className="input" rows={5} value={body} maxLength={ANNOUNCEMENT_LIMITS.bodyMax} onChange={(e) => setBody(e.target.value)} style={{ resize: 'vertical' }} />
            <FieldError>{fieldError('body')}</FieldError>
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 16 }}>
            <div>
              <div className="label" style={{ marginBottom: 8 }}>
                Priority
              </div>
              <div role="radiogroup" aria-label="Priority" style={{ display: 'inline-flex', border: '2px solid var(--ink)', borderRadius: 12, background: '#fff', padding: 2 }}>
                <button type="button" role="radio" aria-checked={!important} className="mono" style={segStyle(!important)} onClick={() => setPriority('NORMAL')}>
                  Normal
                </button>
                <button type="button" role="radio" aria-checked={important} className="mono" style={segStyle(important)} onClick={() => setPriority('IMPORTANT')}>
                  Important
                </button>
              </div>
            </div>
            <label>
              <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                Show until
              </span>
              <input className="input" type="date" min={today} value={showUntil} onChange={(e) => setShowUntil(e.target.value)} />
              <FieldError>{fieldError('expiresAt')}</FieldError>
            </label>
            <label>
              <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                Due date (optional)
              </span>
              <input className="input" type="date" min={today} max={showUntil || undefined} value={due} onChange={(e) => setDue(e.target.value)} />
              <FieldError>{fieldError('dueAt')}</FieldError>
            </label>
            {s.canSetSender && (
              <label>
                <span className="label" style={{ display: 'block', marginBottom: 6 }}>
                  Post as
                </span>
                <input className="input" value={sender ?? s.defaultSender} maxLength={ANNOUNCEMENT_LIMITS.senderLabelMax} onChange={(e) => setSender(e.target.value)} placeholder="HOD Office" />
              </label>
            )}
          </div>

          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', borderRadius: 12, border: '1px solid var(--line)', background: '#fff', padding: 12, fontSize: '0.875rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={requiresAck} onChange={(e) => setRequiresAck(e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--ink)', marginTop: 1 }} />
            <span>
              <strong>Students must acknowledge</strong>
              <br />
              <span className="muted" style={{ fontSize: 'var(--fs-xs)' }}>
                They tap “I have read this”. You see who has not.
              </span>
            </span>
          </label>

          <div>
            <div className="label" style={{ marginBottom: 8 }}>
              Attachments
            </div>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              className="muted"
              style={{ border: `2px dashed ${dragOver ? 'var(--ink)' : 'rgba(21,22,28,.3)'}`, background: dragOver ? 'var(--tint)' : undefined, borderRadius: 14, padding: 18, textAlign: 'center', fontSize: '0.875rem' }}
            >
              Drop files here or{' '}
              <button
                type="button"
                className="mono"
                onClick={() => fileInput.current?.click()}
                style={{ border: 0, background: 'none', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', color: 'var(--ink)', padding: '4px 2px', margin: '-4px -2px' }}
              >
                choose
              </button>{' '}
              · up to 25 MB each
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                accept=".pdf,.jpg,.jpeg,.png,.docx,.pptx,.zip,.mp4"
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
            {uploads.length > 0 && (
              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                {uploads.map((u) => (
                  <span key={u.key} className="chip" style={u.error ? { borderColor: 'var(--coral)', background: '#fff0ec' } : undefined} title={u.error}>
                    <span className="badge" style={{ background: 'var(--ink)', borderColor: 'var(--ink)', color: 'var(--lime)' }}>
                      {u.media?.kind ?? u.file.name.split('.').pop()?.toLowerCase() ?? 'file'}
                    </span>
                    {u.file.name} · {u.error ? <span style={{ color: 'var(--danger)' }}>{u.error}</span> : u.media ? fmtSize(u.file.size) : `${u.progress}%`}
                    <button
                      type="button"
                      aria-label={`Remove ${u.file.name}`}
                      onClick={() => setUploads((list) => list.filter((x) => x.key !== u.key))}
                      style={{ border: 0, background: 'none', cursor: 'pointer', fontWeight: 700, padding: '0 2px' }}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        <aside style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="card" style={{ padding: 18 }}>
            <div className="label" style={{ marginBottom: 6 }}>
              Will reach
            </div>
            <div className="disp" style={{ fontSize: 'var(--fs-stat)', fontWeight: 600 }}>
              {targets.length ? (reach.data?.recipients ?? '…') : 0}{' '}
              <span style={{ fontSize: '1.125rem', fontWeight: 500 }}>{reach.data && reach.data.recipients !== reach.data.students ? 'people' : 'students'}</span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {(chips.length ? chips : ['nobody yet']).map((t) => (
                <span key={t} className="chip" style={{ background: 'var(--lime)', borderColor: 'var(--ink)' }}>
                  {t}
                </span>
              ))}
            </div>
          </section>
          <section className="card" style={{ padding: 18, flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div className="label" style={{ marginBottom: 10 }}>
              Preview
            </div>
            <div style={{ borderRadius: 14, border: '2px solid var(--ink)', padding: 14, background: '#fff', flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span
                  className="badge"
                  style={important ? { background: '#fff0ec', borderColor: 'rgba(255,91,58,.5)', color: '#c63b20' } : { background: '#fff', borderColor: 'var(--line)', color: 'var(--muted)' }}
                >
                  {important ? 'important' : 'normal'}
                </span>
                {requiresAck && (
                  <span className="badge" style={{ background: 'var(--ink)', borderColor: 'var(--ink)', color: 'var(--lime)' }}>
                    must acknowledge
                  </span>
                )}
              </div>
              <div className="disp" style={{ fontSize: '1.25rem', fontWeight: 600, marginTop: 8, overflowWrap: 'anywhere' }}>
                {title || 'Your title'}
              </div>
              <div className="muted" style={{ fontSize: 'var(--fs-xs)', marginTop: 2 }}>
                {(s.canSetSender && sender?.trim()) || s.defaultSender} · now
              </div>
              {/* The message as students will read it; fills the card and scrolls when long. */}
              <div className="fill-scroll" style={{ marginTop: 10, fontSize: '0.875rem', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: body.trim() ? 'var(--ink-2)' : 'var(--muted)' }}>
                {body.trim() || 'Your message shows here as you type.'}
              </div>
              {(due || uploads.length > 0) && (
                <div className="mono muted" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--line)', fontSize: 'var(--fs-2xs)' }}>
                  {due && <span>due {new Date(`${due}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>}
                  {uploads.length > 0 && (
                    <span>
                      {uploads.length} attachment{uploads.length === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
              )}
            </div>
          </section>
          <section className="card" style={{ padding: 18 }}>
            <div className="label" style={{ marginBottom: 10 }}>
              Checks
            </div>
            <ul style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.875rem' }}>
              {checks.map((c) => (
                <li key={c.text} style={{ display: 'flex', gap: 8, color: c.ok ? 'var(--ok)' : 'var(--warn)' }}>
                  <span style={{ fontWeight: 700 }}>{c.ok ? '✓' : '!'}</span>
                  {c.text}
                </li>
              ))}
            </ul>
          </section>
          {serverError && (
            <div role="alert" style={{ borderRadius: 12, border: '1px solid rgba(255,91,58,.5)', background: '#fff0ec', color: '#c63b20', padding: '10px 14px', fontSize: '0.875rem', fontWeight: 600 }}>
              {serverError.message}
            </div>
          )}
          <button type="button" className="btn btn-p btn-lg btn-block" disabled={post.isPending || !targets.length || uploading} onClick={submit}>
            {post.isPending ? 'Posting…' : 'Post announcement'}
          </button>
        </aside>
      </div>
    </div>
  );
}

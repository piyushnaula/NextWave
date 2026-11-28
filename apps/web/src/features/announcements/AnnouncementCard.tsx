import type { AnnouncementItem } from '@nextwave/shared';
import { forwardRef } from 'react';
import { Link } from 'react-router-dom';
import { useOverlay } from '../../components/overlay';
import { timeAgo } from '../../components/ui';
import { dueLabel, fmtDayMonth, fmtHm, openAttachment } from './announcementsApi';

const KIND_BADGE: Record<string, string> = { pdf: 'b-ink', img: 'b-mute' };

/** Announcements.html feed card: badges + audience chip + meta, title, body, files, footer. */
export const AnnouncementCard = forwardRef<HTMLElement, { a: AnnouncementItem; onAck?: (id: string) => void; acking?: boolean; highlight?: boolean }>(
  function AnnouncementCard({ a, onAck, acking, highlight }, ref) {
    const { toast } = useOverlay();
    const meta = `${a.sender} · ${timeAgo(a.createdAt)}`;

    if (a.expired) {
      return (
        <article ref={ref} id={`a-${a.id}`} className="soft" style={{ padding: 20, opacity: 0.65 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span className="badge b-mute">expired</span>
            {a.audience.map((l) => (
              <span key={l} className="chip">
                {l}
              </span>
            ))}
            <span className="mono muted" style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)' }}>
              {a.sender} · {fmtDayMonth(a.createdAt)}
            </span>
          </div>
          <h2 style={{ fontSize: 'var(--fs-card-title)', fontWeight: 600, marginTop: 10 }}>{a.title}</h2>
        </article>
      );
    }

    const important = a.priority === 'IMPORTANT';
    const needsAck = a.requiresAck && !a.me.ackAt && !a.canManage;
    const footer = a.requiresAck || a.expiresAt || a.dueAt;
    return (
      <article
        ref={ref}
        id={`a-${a.id}`}
        className="card"
        style={{ padding: 22, ...(highlight ? { boxShadow: '0 0 0 3px var(--lime), var(--shadow)' } : {}) }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span className={`badge ${important ? 'b-bad' : 'b-mute'}`}>{important ? 'important' : 'normal'}</span>
          {a.requiresAck && <span className="badge b-ink">must acknowledge</span>}
          {a.audience.map((l) => (
            <span key={l} className="chip">
              {l}
            </span>
          ))}
          <span className="mono muted" style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)' }}>
            {meta}
            {a.editedAt && ' · edited'}
          </span>
        </div>
        <h2 style={{ fontSize: 'var(--fs-card-title)', fontWeight: 600, marginTop: 12 }}>{a.title}</h2>
        <p style={{ marginTop: 8, color: 'var(--ink-2)', lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.body}</p>
        {a.attachments.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
            {a.attachments.map((f) => (
              <button
                key={f.id}
                type="button"
                className="file"
                onClick={() => void openAttachment(f.id).catch((e: Error) => toast(e.message, 'bad'))}
              >
                <span className={`badge ${KIND_BADGE[f.kind] ?? 'b-mute'}`}>{f.kind}</span>
                {f.fileName}
              </button>
            ))}
          </div>
        )}
        {footer ? (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 12,
              marginTop: a.requiresAck ? 18 : 14,
              ...(a.requiresAck ? { paddingTop: 14, borderTop: '1px solid var(--line)' } : {}),
            }}
          >
            {a.expiresAt && (
              <span className="mono muted" style={{ fontSize: 'var(--fs-xs)' }}>
                Shows until {fmtDayMonth(a.expiresAt)}
              </span>
            )}
            {a.dueAt && (
              <span className="mono" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
                {dueLabel(a.dueAt)}
              </span>
            )}
            {needsAck && onAck && (
              <button type="button" className="btn btn-m" style={{ marginLeft: 'auto' }} disabled={acking} onClick={() => onAck(a.id)}>
                {acking ? 'Saving…' : 'I have read this'}
              </button>
            )}
            {a.requiresAck && a.me.ackAt && (
              <span className="badge b-ok" style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)', padding: '6px 10px' }}>
                ✓ acknowledged · {fmtHm(a.me.ackAt)}
              </span>
            )}
            {a.canManage && (
              <Link to={`/announcements/${a.id}/stats`} className="mono" style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
                See who has read it →
              </Link>
            )}
          </div>
        ) : null}
        {!a.requiresAck && a.me.seenAt && !a.canManage && (
          <div className="mono" style={{ fontSize: 'var(--fs-xs)', marginTop: 14, color: 'var(--ok)', fontWeight: 700 }}>
            ✓ seen
          </div>
        )}
        {!footer && a.canManage && (
          <Link to={`/announcements/${a.id}/stats`} className="mono" style={{ display: 'inline-block', marginTop: 14, fontSize: 'var(--fs-xs)', fontWeight: 700 }}>
            See who has read it →
          </Link>
        )}
      </article>
    );
  },
);

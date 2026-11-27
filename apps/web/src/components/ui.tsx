import type { RecordStatus } from '@nextwave/shared';
import { CSSProperties, Fragment, ReactNode, useEffect, useRef, useState } from 'react';

/** H1 with one highlighted word + italic subtitle + right-aligned actions (every desktop page). */
export function PageHeader({
  before,
  highlight,
  after,
  subtitle,
  actions,
  size,
  top,
}: {
  before?: ReactNode;
  highlight?: ReactNode;
  after?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  size?: number;
  top?: ReactNode;
}) {
  return (
    <div className="page-head" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, marginBottom: 24 }}>
      <div className="page-head-text" style={{ minWidth: 0 }}>
        {top}
        <h1 style={{ fontSize: size ? `clamp(1.75rem, 6vw, ${size / 16}rem)` : 'var(--fs-title)', fontWeight: 600, lineHeight: 1.05 }}>
          {before}
          {highlight != null && <span className="hl">{highlight}</span>}
          {after}
        </h1>
        {subtitle && (
          <p className="disp" style={{ marginTop: 8, fontSize: '1.125rem', fontStyle: 'italic', color: 'var(--ink-2)' }}>
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="page-head-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {actions}
        </div>
      )}
    </div>
  );
}

export function StatTile({
  label,
  value,
  sub,
  subTone = 'ok',
  valueColor,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  subTone?: 'ok' | 'muted' | 'bad' | 'warn';
  valueColor?: string;
}) {
  const color = { ok: 'var(--ok)', muted: 'var(--muted)', bad: 'var(--danger)', warn: 'var(--warn)' }[subTone];
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="num" style={valueColor ? { color: valueColor } : undefined}>
        {value}
      </div>
      {sub != null && (
        <div className="sub" style={{ color }}>
          {sub}
        </div>
      )}
    </div>
  );
}

export type BadgeTone = 'ok' | 'warn' | 'bad' | 'mute' | 'ink' | 'blue';
export function Badge({ tone, children, style }: { tone: BadgeTone; children: ReactNode; style?: CSSProperties }) {
  return (
    <span className={`badge b-${tone}`} style={style}>
      {children}
    </span>
  );
}

const RECORD_TONE: Record<RecordStatus, BadgeTone> = {
  NOT_MARKED: 'mute',
  PRESENT: 'ok',
  REVIEW: 'warn',
  ABSENT: 'bad',
  EXCUSED: 'mute',
};
const RECORD_TEXT: Record<RecordStatus, string> = {
  NOT_MARKED: 'waiting',
  PRESENT: 'present',
  REVIEW: 'review',
  ABSENT: 'absent',
  EXCUSED: 'excused',
};
export function RecordBadge({ status, long = false }: { status: RecordStatus; long?: boolean }) {
  return <Badge tone={RECORD_TONE[status]}>{long && status === 'REVIEW' ? 'under review' : RECORD_TEXT[status]}</Badge>;
}

/** Ink-bordered segmented control (selected = ink with lime text). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'var(--ctl)',
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  label: string;
  /** Outer height, border included, so it lines up with inputs and buttons in the same row. */
  size?: number | string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      // max-width + overflow: on a narrow screen a long group scrolls inside itself, never the page.
      className="seg-scroll"
      style={{ display: 'inline-flex', boxSizing: 'border-box', height: size, maxWidth: '100%', overflowX: 'auto', border: '2px solid var(--ink)', borderRadius: 12, background: '#fff', padding: 2 }}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            className="mono"
            onClick={(e) => {
              onChange(o.value);
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }}
            style={{
              flex: 'none',
              whiteSpace: 'nowrap',
              height: '100%',
              border: 0,
              borderRadius: 8,
              padding: '0 12px',
              fontSize: 'var(--fs-xs)',
              fontWeight: 700,
              cursor: 'pointer',
              background: on ? 'var(--ink)' : 'transparent',
              color: on ? 'var(--lime)' : 'var(--ink)',
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Pill tabs (selected = lime + border + shadow, like the active nav item) — AdminConsole/Review style. */
export function TabPills<T extends string>({
  value,
  onChange,
  options,
  label,
  style,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; count?: number }[];
  label: string;
  style?: CSSProperties;
}) {
  return (
    <div role="tablist" aria-label={label} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, ...style }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(o.value)}
            style={{
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              height: 'var(--ctl)',
              borderRadius: 12,
              padding: '0 16px',
              font: '600 0.875rem var(--font-body)',
              color: 'var(--ink)',
              border: `2px solid ${on ? 'var(--ink)' : 'transparent'}`,
              background: on ? 'var(--lime)' : 'transparent',
              boxShadow: on ? 'var(--shadow)' : 'none',
            }}
          >
            {o.label}
            {o.count != null && <span className="mono" style={{ marginLeft: 6, fontSize: 'var(--fs-xs)' }}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Numbered step indicator used by sign-up and onboarding (Signup.html markup). */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18, flexWrap: 'wrap' }} aria-label={`Step ${current} of ${steps.length}`}>
      {steps.map((s, i) => {
        const n = i + 1;
        return (
          <Fragment key={s}>
            {i > 0 && <div aria-hidden="true" style={{ height: 2, width: 28, background: 'rgba(21,22,28,.3)' }} />}
            <div className="step" style={{ color: n === current ? 'var(--ink)' : 'var(--muted)' }} aria-current={n === current ? 'step' : undefined}>
              <i style={{ background: current >= n ? 'var(--lime)' : '#fff' }}>{n}</i>
              {s}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

export function ProgressBar({ pct, danger = false, height = 10 }: { pct: number; danger?: boolean; height?: number }) {
  const w = Math.max(0, Math.min(100, pct));
  return (
    <div className="bar" style={{ height }} role="progressbar" aria-valuenow={Math.round(w)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${w}%`, background: danger ? 'var(--coral)' : undefined }} />
    </div>
  );
}

export function ToggleRow({
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  label: ReactNode;
  checked: boolean;
  onChange?: (v: boolean) => void;
  disabled?: boolean;
  hint?: ReactNode;
}) {
  return (
    <label className="tg" style={{ opacity: disabled ? 0.7 : 1 }}>
      <span>
        {label}
        {hint && (
          <span className="muted" style={{ display: 'block', fontSize: 'var(--fs-xs)', fontWeight: 500 }}>
            {hint}
          </span>
        )}
      </span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} />
    </label>
  );
}

export function Avatar({ name, highlight = false, size = 36 }: { name: string; highlight?: boolean; size?: number }) {
  return (
    <span
      className="mono"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        flex: 'none',
        borderRadius: 10,
        border: '2px solid var(--ink)',
        background: highlight ? 'var(--lime)' : '#fff',
        display: 'grid',
        placeItems: 'center',
        fontWeight: 700,
        fontSize: size > 30 ? 'var(--fs-sm)' : 'var(--fs-2xs)',
      }}
    >
      {initials(name)}
    </span>
  );
}

export function initials(name: string): string {
  const parts = name
    .replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s+/i, '')
    .split(/[\s·]+/)
    .filter(Boolean);
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

/**
 * Footer for long lists that open short: "Showing x of y" plus Show less / Show all / Show N more.
 * A button appears only when its handler is given; callers decide whether "more" is a client
 * slice or a server page.
 */
export function ShowMoreBar({
  shown,
  total,
  noun,
  step,
  onMore,
  onLess,
  onAll,
  busy = false,
  note,
}: {
  shown: number;
  total: number;
  /** plural noun, e.g. "sessions" */
  noun: string;
  step: number;
  onMore?: () => void;
  onLess?: () => void;
  onAll?: () => void;
  busy?: boolean;
  note?: ReactNode;
}) {
  const left = Math.max(0, total - shown);
  return (
    <div className="mono muted" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 16px', fontSize: 'var(--fs-xs)', borderTop: '1px solid var(--line)' }}>
      <span aria-live="polite">
        Showing {Math.min(shown, total)} of {total} {noun}
        {note}
      </span>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
        {onLess && shown > step && (
          <button type="button" className="btn btn-g btn-xs" onClick={onLess}>
            Show less
          </button>
        )}
        {onAll && left > step && (
          <button type="button" className="btn btn-g btn-xs" onClick={onAll}>
            Show all
          </button>
        )}
        {onMore && left > 0 && (
          <button type="button" className="btn btn-p btn-xs" disabled={busy} onClick={onMore}>
            {busy ? 'Loading…' : `Show ${Math.min(step, left)} more`}
          </button>
        )}
      </span>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div style={{ textAlign: 'center', padding: '40px 16px' }}>
      <div className="disp" style={{ fontSize: 'var(--fs-section-title)', fontWeight: 600 }}>
        {title}
      </div>
      {children && (
        <p className="muted" style={{ marginTop: 6 }}>
          {children}
        </p>
      )}
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="mono muted" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 24, fontSize: 'var(--fs-sm)' }}>
      <span
        aria-hidden="true"
        style={{ width: 16, height: 16, borderRadius: '50%', border: '2px solid var(--ink)', borderTopColor: 'transparent', animation: 'nw-spin .8s linear infinite' }}
      />
      {label}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <div className="callout bad" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <span style={{ flex: 1 }}>{message}</span>
      {onRetry && (
        <button type="button" className="btn btn-g btn-sm" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function FieldError({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <span role="alert" style={{ display: 'block', marginTop: 4, fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--danger)' }}>
      {children}
    </span>
  );
}

/**
 * Six single-digit boxes with auto-advance, backspace and paste-all.
 * Keeps its own per-box array (in a ref, updated synchronously) so fast typing never reads
 * stale state and an empty earlier box never shifts later digits.
 */
export function OtpInput({ value, onChange, autoFocus = true }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const cells = useRef<string[]>(Array.from({ length: 6 }, (_, i) => value[i] ?? ''));
  const [, rerender] = useState(0);
  // Parent reset (e.g. after a wrong code) clears the boxes.
  useEffect(() => {
    if (value === '' && cells.current.some(Boolean)) {
      cells.current = Array(6).fill('');
      rerender((n) => n + 1);
      refs.current[0]?.focus();
    }
  }, [value]);
  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
    // focus only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const commit = () => {
    rerender((n) => n + 1);
    onChange(cells.current.join(''));
  };
  const fill = (from: number, digits: string) => {
    let i = from;
    for (const d of digits) {
      if (i > 5) break;
      cells.current[i++] = d;
    }
    commit();
    refs.current[Math.min(i, 5)]?.focus();
  };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8 }}>
      {cells.current.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          aria-label={`Digit ${i + 1}`}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          value={d}
          className="otp"
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '');
            if (!v) {
              cells.current[i] = '';
              return commit();
            }
            // A single box can receive several digits (autofill / fast typing): spread them forward.
            fill(i, v.length > 1 && v.startsWith(d) ? v.slice(d.length) || v : v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !cells.current[i] && i > 0) {
              cells.current[i - 1] = '';
              commit();
              refs.current[i - 1]?.focus();
            }
          }}
          onPaste={(e) => {
            const v = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
            if (v) {
              e.preventDefault();
              fill(0, v);
            }
          }}
        />
      ))}
    </div>
  );
}

/** Small "x ago" formatter used across lists ("2h ago", "yesterday"). */
export function timeAgo(iso: string | Date, now = Date.now()): string {
  const t = typeof iso === 'string' ? new Date(iso).getTime() : iso.getTime();
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d}d ago`;
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export const fmtTime = (iso: string | Date) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
export const fmtDate = (iso: string | Date) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export const fmtDay = (iso: string | Date) =>
  new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

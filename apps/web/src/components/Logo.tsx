import { Link } from 'react-router-dom';

/** The NextWave wave mark (ink tile, lime wave) — inverted for the dark projector page. */
export function WaveMark({ size = 30, inverted = false }: { size?: number; inverted?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill={inverted ? '#ddf75b' : '#15161c'} />
      <path
        d="M8 36 C 16 20, 24 20, 32 34 S 48 50, 56 26"
        fill="none"
        stroke={inverted ? '#15161c' : '#ddf75b'}
        strokeWidth="5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Wordmark({ to, size = 30, className = '' }: { to?: string; size?: number; className?: string }) {
  const inner = (
    <>
      <WaveMark size={size} />
      <span style={{ fontSize: '0.875rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.18em' }}>NextWave</span>
    </>
  );
  const style = { display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none' } as const;
  return to ? (
    <Link to={to} className={`mono ${className}`} style={style}>
      {inner}
    </Link>
  ) : (
    <span className={`mono ${className}`} style={style}>
      {inner}
    </span>
  );
}

/** Auth-page header: logo + wordmark + right chip ("GEHU" / "first login"). */
export function BrandHeader({ chip = 'GEHU' }: { chip?: string }) {
  return (
    <div className="mono" style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 24 }}>
      <WaveMark size={34} />
      <span style={{ fontSize: '0.875rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.18em' }}>NextWave</span>
      <span className="chip" style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)' }}>
        {chip}
      </span>
    </div>
  );
}

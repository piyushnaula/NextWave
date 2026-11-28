import { useEffect, useRef, useState } from 'react';

const COLORS = ['#15161c', '#7a8a1f', '#3d44f0', '#c63b20', '#0f9d77', '#8a4dff'];
const H = 220;
const PAD = { l: 44, r: 16, t: 14, b: 28 };
const Y_DEFAULT_MIN = 50;

/**
 * Bottom of the y axis: 50% normally (keeps the usual 60–100 band readable), lowered in steps
 * of 10 when a week or the limit is below it, so a 35% week is drawn at 35 and not at "50".
 */
export function axisFloor(values: readonly (number | null)[], limit: number): number {
  let low = Math.min(limit, Y_DEFAULT_MIN);
  for (const v of values) if (v != null && Number.isFinite(v)) low = Math.min(low, v);
  return Math.max(0, Math.floor(low / 10) * 10);
}

/** Grid lines every 20% from 100 down to the floor (plus the floor itself). */
export function gridLines(floor: number): number[] {
  const out: number[] = [];
  for (let g = 100; g > floor; g -= 20) out.push(g);
  // 50 sits too close to 60 to label; any other floor gets its own line.
  if (floor !== Y_DEFAULT_MIN && out.at(-1)! - floor >= 20) out.push(floor);
  return out;
}

/** Weekly attendance per section with the limit as a dashed line (Reports design). */
export function WeeklyChart({
  weeks,
  series,
  limit,
}: {
  weeks: string[];
  series: { sectionId: string; label: string; points: (number | null)[] }[];
  limit: number;
}) {
  // Draw at the container's real width (1 SVG unit = 1px). A fixed viewBox stretched to a wide
  // card scaled everything up: ~300px tall with oversized axis labels.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(800);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const x = (i: number) =>
    PAD.l + (weeks.length > 1 ? (i / (weeks.length - 1)) * (W - PAD.l - PAD.r) : 0);
  const yMin = axisFloor(series.flatMap((s) => s.points), limit);
  // Clamping stays only as a guard for bad input (>100); real values are inside the axis now.
  const y = (v: number) =>
    PAD.t + ((100 - Math.min(100, Math.max(yMin, v))) / (100 - yMin)) * (H - PAD.t - PAD.b);
  // A missing week breaks the line instead of drawing a fake slope.
  const paths = series.map((s) => {
    let d = '';
    let pen = false;
    s.points.forEach((p, i) => {
      if (p == null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p).toFixed(1)} `;
      pen = true;
    });
    return d;
  });
  const hasData = series.some((s) => s.points.some((p) => p != null));
  return (
    <div ref={box}>
      <div
        style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 'var(--fs-xs)', marginBottom: 8 }}
        className="mono"
      >
        {series.map((s, i) => (
          <span key={s.sectionId} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 16, height: 3, background: COLORS[i % COLORS.length] }} />
            {s.label}
          </span>
        ))}
        <span
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--danger)' }}
        >
          <span style={{ width: 16, borderTop: '2px dashed var(--danger)' }} />
          limit
        </span>
      </div>
      {!hasData ? (
        <p className="muted" style={{ padding: '24px 0' }}>
          No finalized classes in the last 8 weeks for this selection.
        </p>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          height={H}
          role="img"
          aria-label={`Weekly attendance for ${series.map((s) => s.label).join(', ')}`}
          style={{ display: 'block' }}
        >
          {gridLines(yMin).map((g) => (
            <g key={g}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(g)} y2={y(g)} stroke="rgba(21,22,28,.12)" />
              <text
                x={PAD.l - 8}
                y={y(g) + 4}
                textAnchor="end"
                fontSize="11"
                fontFamily="JetBrains Mono, monospace"
                fill="#6f6c62"
              >
                {g}%
              </text>
            </g>
          ))}
          <line
            x1={PAD.l}
            x2={W - PAD.r}
            y1={y(limit)}
            y2={y(limit)}
            stroke="#c63b20"
            strokeDasharray="6 5"
            strokeWidth="2"
          />
          {weeks.map((w, i) => (
            <text
              key={w}
              x={x(i)}
              y={H - 8}
              textAnchor="middle"
              fontSize="11"
              fontFamily="JetBrains Mono, monospace"
              fill="#6f6c62"
            >
              {w}
            </text>
          ))}
          {paths.map((d, i) => (
            <path
              key={series[i]!.sectionId}
              d={d}
              fill="none"
              stroke={COLORS[i % COLORS.length]}
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {series.map((s, si) =>
            s.points.map((p, i) =>
              p == null ? null : (
                <circle
                  key={`${s.sectionId}-${i}`}
                  cx={x(i)}
                  cy={y(p)}
                  r="3.5"
                  fill={COLORS[si % COLORS.length]}
                />
              ),
            ),
          )}
        </svg>
      )}
    </div>
  );
}

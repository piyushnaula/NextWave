/**
 * Rolling p95 of recent samples, per process. prom-client histograms are cumulative since boot,
 * so a p95 read from them on Admin › System would still reflect last week's slow morning; this
 * keeps only the last `windowMs` (bounded memory: a fixed ring of `capacity` samples).
 */
export class LatencyWindow {
  private readonly at: Float64Array;
  private readonly ms: Float64Array;
  private next = 0;
  private size = 0;

  constructor(
    private readonly capacity = 2000,
    private readonly windowMs = 15 * 60_000,
  ) {
    this.at = new Float64Array(capacity);
    this.ms = new Float64Array(capacity);
  }

  record(ms: number, now = Date.now()) {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.at[this.next] = now;
    this.ms[this.next] = ms;
    this.next = (this.next + 1) % this.capacity;
    this.size = Math.min(this.size + 1, this.capacity);
  }

  private recent(now: number): number[] {
    const from = now - this.windowMs;
    const out: number[] = [];
    for (let i = 0; i < this.size; i++) if (this.at[i]! >= from) out.push(this.ms[i]!);
    return out;
  }

  /** Nearest-rank p95 in ms over the window; null when nothing happened recently. */
  p95(now = Date.now()): number | null {
    const xs = this.recent(now).sort((a, b) => a - b);
    if (!xs.length) return null;
    return Math.round(xs[Math.ceil(0.95 * xs.length) - 1]!);
  }

  count(now = Date.now()): number {
    return this.recent(now).length;
  }
}

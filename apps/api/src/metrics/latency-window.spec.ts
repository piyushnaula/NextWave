import { LatencyWindow } from './latency-window';

describe('LatencyWindow', () => {
  it('nearest-rank p95 over recent samples', () => {
    const w = new LatencyWindow(1000, 60_000);
    for (let i = 1; i <= 100; i++) w.record(i, 1_000);
    expect(w.p95(1_000)).toBe(95);
    expect(w.count(1_000)).toBe(100);
  });

  it('forgets samples older than the window and is null when idle', () => {
    const w = new LatencyWindow(1000, 60_000);
    w.record(900, 0); // a slow request long ago
    w.record(20, 70_000);
    expect(w.p95(70_000)).toBe(20);
    expect(new LatencyWindow().p95()).toBeNull();
    expect(w.p95(200_000)).toBeNull();
  });

  it('keeps a bounded ring (oldest samples overwritten) and ignores bad values', () => {
    const w = new LatencyWindow(3, 60_000);
    for (const ms of [500, 500, 500, 10, 10, 10]) w.record(ms, 1);
    w.record(Number.NaN, 1);
    w.record(-5, 1);
    expect(w.count(1)).toBe(3);
    expect(w.p95(1)).toBe(10);
  });
});

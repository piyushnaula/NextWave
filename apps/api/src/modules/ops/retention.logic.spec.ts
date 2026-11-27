import { DEFAULT_POLICY } from '@nextwave/shared';
import { minusMonths, retentionCutoffs } from './retention.logic';

const now = new Date('2026-10-22T03:00:00Z');

describe('retention cutoffs', () => {
  it('defaults: chat 2 years, boards 6 months', () => {
    const c = retentionCutoffs(DEFAULT_POLICY.retention, now);
    expect(c.chat).toEqual(new Date('2024-10-22T03:00:00Z'));
    expect(c.canvas).toEqual(new Date('2026-04-22T03:00:00Z'));
  });

  it('shorter options follow the policy', () => {
    const c = retentionCutoffs({ appealWindowDays: 14, chatMessages: '1y', canvasBoards: '1y' }, now);
    expect(c.chat).toEqual(new Date('2025-10-22T03:00:00Z'));
    expect(c.canvas).toEqual(new Date('2025-10-22T03:00:00Z'));
  });

  it('calendar months clamp to the last day and cross years', () => {
    expect(minusMonths(new Date('2026-08-31T10:00:00Z'), 6)).toEqual(
      new Date('2026-02-28T10:00:00Z'),
    );
    expect(minusMonths(new Date('2028-08-31T10:00:00Z'), 6)).toEqual(
      new Date('2028-02-29T10:00:00Z'),
    );
    expect(minusMonths(new Date('2026-03-15T00:00:00Z'), 24)).toEqual(
      new Date('2024-03-15T00:00:00Z'),
    );
  });
});

import { policyQuietHours, quietDelayMs } from './quiet-hours';

/** Builds the UTC instant for an IST wall-clock time on 22 Oct 2026. */
const ist = (hhmm: string, day = 22) => new Date(`2026-10-${day}T${hhmm}:00+05:30`);
const night = { enabled: true, start: '22:00', end: '07:00' };
const MIN = 60_000;

describe('quietDelayMs', () => {
  it('sends immediately outside the window', () => {
    expect(quietDelayMs(ist('07:00'), night)).toBe(0);
    expect(quietDelayMs(ist('12:30'), night)).toBe(0);
    expect(quietDelayMs(ist('21:59'), night)).toBe(0);
  });

  it('delays until the window ends (wrapping past midnight)', () => {
    expect(quietDelayMs(ist('22:00'), night)).toBe(9 * 60 * MIN);
    expect(quietDelayMs(ist('23:30'), night)).toBe(7.5 * 60 * MIN);
    expect(quietDelayMs(ist('00:00'), night)).toBe(7 * 60 * MIN);
    expect(quietDelayMs(ist('06:59'), night)).toBe(MIN);
  });

  it('handles same-day windows', () => {
    const lunch = { enabled: true, start: '13:00', end: '14:00' };
    expect(quietDelayMs(ist('12:59'), lunch)).toBe(0);
    expect(quietDelayMs(ist('13:15'), lunch)).toBe(45 * MIN);
    expect(quietDelayMs(ist('14:00'), lunch)).toBe(0);
  });

  it('disabled or empty window never delays', () => {
    expect(quietDelayMs(ist('23:00'), { ...night, enabled: false })).toBe(0);
    expect(quietDelayMs(ist('23:00'), { enabled: true, start: '22:00', end: '22:00' })).toBe(0);
  });

  it('is computed in campus time, not server time (UTC 17:00 = IST 22:30)', () => {
    expect(quietDelayMs(new Date('2026-10-22T17:00:00Z'), night)).toBe(8.5 * 60 * MIN);
  });
});

describe('policyQuietHours', () => {
  it('parses presets', () => {
    expect(policyQuietHours('23:00-06:00')).toEqual({ enabled: true, start: '23:00', end: '06:00' });
    expect(policyQuietHours('off').enabled).toBe(false);
  });
});

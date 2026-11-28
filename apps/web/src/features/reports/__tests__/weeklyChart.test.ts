import { axisFloor, gridLines } from '../WeeklyChart';

describe('WeeklyChart axis', () => {
  it('keeps the 50% floor when every week and the limit are above it', () => {
    expect(axisFloor([82, null, 61, 100], 75)).toBe(50);
    expect(gridLines(50)).toEqual([100, 80, 60]);
  });

  it('lowers the floor to the ten below the worst week instead of clipping it to 50', () => {
    expect(axisFloor([82, 35, null], 75)).toBe(30);
    expect(axisFloor([49], 75)).toBe(40);
    expect(axisFloor([0, 90], 75)).toBe(0);
  });

  it('ignores missing weeks and never goes below zero', () => {
    expect(axisFloor([null, null], 75)).toBe(50);
    expect(axisFloor([-5], 75)).toBe(0);
  });

  it('labels a lowered axis down to the floor without crowding', () => {
    expect(gridLines(30)).toEqual([100, 80, 60, 40]);
    expect(gridLines(40)).toEqual([100, 80, 60, 40]);
    expect(gridLines(0)).toEqual([100, 80, 60, 40, 20, 0]);
  });
});

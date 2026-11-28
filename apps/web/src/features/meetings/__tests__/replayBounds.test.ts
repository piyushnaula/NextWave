import { describe, expect, it } from 'vitest';
import { replayBounds } from '../replayBounds';

describe('replayBounds', () => {
  it('an empty replay is 0 / 0 and cannot be played or scrubbed', () => {
    expect(replayBounds(0, null)).toEqual({ last: 0, at: 0, empty: true, canPlay: false });
  });

  it('a single step shows that step and has nothing to play', () => {
    expect(replayBounds(1, null)).toEqual({ last: 0, at: 0, empty: false, canPlay: false });
  });

  it('starts on the final board and follows the chosen step', () => {
    expect(replayBounds(5, null)).toMatchObject({ last: 4, at: 4, canPlay: true });
    expect(replayBounds(5, 2)).toMatchObject({ last: 4, at: 2 });
  });

  it('clamps a position that is out of range (the replay got shorter after a refetch)', () => {
    expect(replayBounds(3, 9).at).toBe(2);
    expect(replayBounds(3, -4).at).toBe(0);
  });
});

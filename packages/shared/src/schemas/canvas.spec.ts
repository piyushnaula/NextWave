import { hasUsableIndex, isFractionalIndexKey, withUsableIndex } from './canvas';

describe('isFractionalIndexKey', () => {
  it('accepts the keys Excalidraw 0.18 generates', () => {
    // a0..az / Zz.. are 2-char integers, b00../Y00.. 3-char ones, then any non-zero-ending fraction.
    for (const k of [
      'a0',
      'a1',
      'az',
      'aV',
      'a0V',
      'a0G0V',
      'Zz',
      'Z0',
      'Y00',
      'b00',
      'b00V',
      'zzzzzzzzzzzzzzzzzzzzzzzzzzz',
    ])
      expect(isFractionalIndexKey(k)).toBe(true);
  });

  it('rejects keys fractional-indexing would throw on', () => {
    for (const k of [
      'b0', // 'b' heads a 3-char integer part: too short (the reported board-breaker)
      'Y0', // same on the negative side
      'a', // no integer digits
      'a10', // trailing zero in the fraction
      'a0V0',
      `A${'0'.repeat(26)}`, // reserved smallest key
      '0a', // head must be a letter
      'a-1', // outside base 62
      'a 1',
      'ä0',
      '',
    ])
      expect(isFractionalIndexKey(k)).toBe(false);
  });

  it('rejects non-strings', () => {
    for (const k of [null, undefined, 0, 42, {}, ['a0'], true])
      expect(isFractionalIndexKey(k)).toBe(false);
  });
});

describe('hasUsableIndex / withUsableIndex', () => {
  it('treats null and missing as usable (Excalidraw regenerates them)', () => {
    expect(hasUsableIndex({})).toBe(true);
    expect(hasUsableIndex({ index: null })).toBe(true);
    expect(hasUsableIndex({ index: 'a0' })).toBe(true);
    expect(hasUsableIndex({ index: 'b0' })).toBe(false);
  });

  it('nulls only a malformed index and leaves good elements untouched', () => {
    const good = { id: 'x', index: 'a1' };
    expect(withUsableIndex(good)).toBe(good);
    const bad = { id: 'y', index: 'b0', x: 5 };
    expect(withUsableIndex(bad)).toEqual({ id: 'y', index: null, x: 5 });
    expect(bad.index).toBe('b0'); // input not mutated
  });
});

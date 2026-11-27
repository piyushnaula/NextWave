import { changedSince, detectGap, mergeRemote, orderByIndex } from './sync';

describe('changedSince', () => {
  it('returns only elements whose version grew', () => {
    const known = new Map([
      ['a', 3],
      ['b', 1],
    ]);
    const els = [
      { id: 'a', version: 3 },
      { id: 'b', version: 2 },
      { id: 'c', version: 1 },
    ];
    expect(changedSince(els, known).map((e) => e.id)).toEqual(['b', 'c']);
  });
});

describe('mergeRemote', () => {
  const local = [
    { id: 'a', version: 2, v: 'local-a' },
    { id: 'b', version: 5, v: 'local-b' },
  ];

  it('applies only newer remote versions and appends new elements', () => {
    const remote = [
      { id: 'a', version: 3, v: 'remote-a' },
      { id: 'b', version: 4, v: 'old-b' },
      { id: 'c', version: 1, v: 'remote-c' },
    ];
    const { elements, applied } = mergeRemote(local, remote);
    expect(elements.map((e) => e.v)).toEqual(['remote-a', 'local-b', 'remote-c']);
    expect(applied.map((e) => e.id)).toEqual(['a', 'c']);
  });

  it('never replaces the element being edited, unless forced (server revert)', () => {
    const remote = [{ id: 'a', version: 9, v: 'remote-a' }];
    expect(mergeRemote(local, remote, { editingId: 'a' }).applied).toHaveLength(0);
    expect(mergeRemote(local, remote, { editingId: 'a', force: true }).elements[0]!.v).toBe(
      'remote-a',
    );
  });

  it('force applies even an older server copy (revert)', () => {
    const remote = [{ id: 'b', version: 4, v: 'server-b' }];
    expect(mergeRemote(local, remote, { force: true }).elements[1]!.v).toBe('server-b');
  });
});

describe('detectGap', () => {
  it('detects a jump in seq', () => {
    expect(detectGap(120, 123)).toEqual({ gap: true, from: 121, to: 122 });
    expect(detectGap(120, 121).gap).toBe(false);
  });
});

describe('orderByIndex (no phantom index repairs in Excalidraw)', () => {
  it('a remote element lands at its fractional index, not at the end', () => {
    const local = [
      { id: 'a', version: 1, index: 'a0' },
      { id: 'c', version: 1, index: 'a2' },
    ];
    const { elements } = mergeRemote(local, [{ id: 'b', version: 1, index: 'a1' }]);
    expect(elements.map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('equal indices (two people drew at once) are ordered by id on every client', () => {
    const one = orderByIndex([
      { id: 'y', version: 1, index: 'a1' },
      { id: 'x', version: 1, index: 'a1' },
    ]);
    const two = orderByIndex([
      { id: 'x', version: 1, index: 'a1' },
      { id: 'y', version: 1, index: 'a1' },
    ]);
    expect(one.map((e) => e.id)).toEqual(['x', 'y']);
    expect(two.map((e) => e.id)).toEqual(['x', 'y']);
  });

  it('elements without an index keep their order after the indexed ones', () => {
    const out = orderByIndex([
      { id: 'n1', version: 1 },
      { id: 'b', version: 1, index: 'a1' },
      { id: 'n2', version: 1, index: null },
      { id: 'a', version: 1, index: 'a0' },
    ]);
    expect(out.map((e) => e.id)).toEqual(['a', 'b', 'n1', 'n2']);
  });
});

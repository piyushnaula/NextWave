import { describe, expect, it } from 'vitest';
import type { CanvasElement } from '@nextwave/shared';
import {
  absorbAsBaseline,
  backoffMs,
  colorFor,
  isUserAction,
  keepOnRejoin,
  prepareChanges,
  revertMessage,
  splitSupported,
} from '../canvasSync';

const el = (id: string, version: number, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'arrow',
  version,
  isDeleted: false,
  ...extra,
});
const server = new Map<string, CanvasElement>([
  ['a1', el('a1', 3, { customData: { authorId: 'aman' } }) as CanvasElement],
]);
const owners = new Map([['a1', 'aman']]);
const ctx = { me: 'neha', hostId: 'host', mode: 'DRAW_ALL_EDIT_OWN' as const, blocked: false };

describe('prepareChanges', () => {
  it('claims new elements for me and sends them', () => {
    const p = prepareChanges([el('n1', 1)], server, owners, ctx);
    expect(p.send).toEqual([
      expect.objectContaining({ id: 'n1', customData: { authorId: 'neha' } }),
    ]);
    expect(p.revert).toEqual([]);
  });

  it('reverts a forbidden edit to someone else’s element straight away (server copy back)', () => {
    const p = prepareChanges([el('a1', 4, { x: 99 })], server, owners, ctx);
    expect(p.send).toEqual([]);
    expect(p.revert[0]).toMatchObject({
      reason: 'NO_PERMISSION',
      ownerId: 'aman',
      element: { id: 'a1', version: 3 },
    });
  });

  it('keeps the server-known owner even if the scene object lost or faked customData', () => {
    const p = prepareChanges([el('a1', 4, { customData: { authorId: 'neha' } })], server, owners, {
      ...ctx,
      me: 'aman',
    });
    expect(p.send[0]).toMatchObject({ customData: { authorId: 'aman' } });
  });

  it('blocked or host-only: new drawings are taken back; created-then-erased locals are ignored', () => {
    const blocked = prepareChanges([el('n2', 1)], server, owners, { ...ctx, blocked: true });
    expect(blocked.revert[0]).toMatchObject({
      reason: 'BLOCKED',
      element: { id: 'n2', isDeleted: true },
    });
    const host = prepareChanges([el('n3', 1)], server, owners, { ...ctx, mode: 'HOST_ONLY' });
    expect(host.revert[0]!.reason).toBe('NO_DRAW_PERMISSION');
    expect(prepareChanges([el('n4', 2, { isDeleted: true })], server, owners, ctx)).toEqual({
      send: [],
      revert: [],
    });
  });

  it('a locally stale version is still sent: the server is the judge', () => {
    expect(prepareChanges([el('a1', 3)], server, owners, { ...ctx, me: 'aman' }).send).toHaveLength(
      1,
    );
  });
});

describe('copy and colours', () => {
  it('toast copy matches the designs', () => {
    expect(revertMessage('NO_PERMISSION', 'Aman Rawat', 'arrow', { isHostView: false })).toBe(
      'This is Aman’s arrow. Only the owner or host can change it.',
    );
    expect(
      revertMessage('NO_PERMISSION', 'Aman Rawat', 'arrow', {
        isHostView: true,
        actorName: 'Neha Bhatt',
      }),
    ).toBe('Neha tried to change Aman’s arrow. Only the owner or host can change it.');
    expect(revertMessage('BLOCKED', null, 'rectangle', { isHostView: false })).toBe(
      'You cannot change the board right now.',
    );
  });
  it('host is ink; others get a stable colour', () => {
    expect(colorFor('host', 'host')).toBe('#15161c');
    expect(colorFor('u-123', 'host')).toBe(colorFor('u-123', 'host'));
  });
});

describe('splitSupported', () => {
  it('keeps the seven board types and splits off frames, embeds and images', () => {
    const r = splitSupported([
      el('a', 1, { type: 'freedraw' }),
      el('b', 1, { type: 'frame' }),
      el('c', 1, { type: 'text' }),
      el('d', 1, { type: 'image' }),
    ]);
    expect(r.ok.map((e) => e.id)).toEqual(['a', 'c']);
    expect(r.unsupported.map((e) => e.id)).toEqual(['b', 'd']);
  });
});

describe('isUserAction', () => {
  const ui = { selected: {} as Record<string, boolean>, editingId: null };
  it('a background change (text re-measured) to an unselected element is not the user', () => {
    expect(isUserAction({ id: 't1', isDeleted: false }, { isDeleted: false }, ui)).toBe(false);
  });
  it('new drawings, erases and restores, and edits to the selection are the user', () => {
    expect(isUserAction({ id: 'n1', isDeleted: false }, null, ui)).toBe(true);
    expect(isUserAction({ id: 't1', isDeleted: true }, { isDeleted: false }, ui)).toBe(true);
    expect(isUserAction({ id: 't1', isDeleted: false }, { isDeleted: true }, ui)).toBe(true);
    expect(
      isUserAction(
        { id: 't1', isDeleted: false },
        { isDeleted: false },
        { selected: { t1: true }, editingId: null },
      ),
    ).toBe(true);
    expect(
      isUserAction(
        { id: 't1', isDeleted: false },
        { isDeleted: false },
        { selected: {}, editingId: 't1' },
      ),
    ).toBe(true);
  });
});

describe('keepOnRejoin', () => {
  const mine = (id: string, version: number) =>
    el(id, version, { customData: { authorId: 'neha' } }) as CanvasElement;
  const before = new Map<string, CanvasElement>([
    ['a1', el('a1', 3, { customData: { authorId: 'aman' } }) as CanvasElement],
    ['m1', mine('m1', 2)],
    ['gone', mine('gone', 1)],
  ]);
  const fresh = new Map<string, CanvasElement>([
    ['a1', el('a1', 4, { customData: { authorId: 'aman' } }) as CanvasElement],
    ['m1', mine('m1', 2)],
  ]);
  const keep = (local: { id: string; version: number }[]) =>
    keepOnRejoin(local, fresh, before, 'neha').map((e) => e.id);

  it('keeps what was drawn offline (the server never saw it)', () => {
    expect(keep([el('new1', 1), el('a1', 3)])).toEqual(['new1']);
  });

  it('keeps my own newer edit, but not an edit of someone else’s drawing', () => {
    expect(keep([el('m1', 5), el('a1', 9)])).toEqual(['m1']);
  });

  it('takes the server copy when mine is not newer', () => {
    expect(keep([el('m1', 2)])).toEqual([]);
  });

  it('does not bring back an element the server had and no longer lists', () => {
    expect(keep([el('gone', 7)])).toEqual([]);
  });
});

describe('backoffMs', () => {
  it('doubles and stops at the cap', () => {
    expect([1, 2, 3, 4, 5, 9].map((n) => backoffMs(n, 1000, 15_000))).toEqual([
      1000, 2000, 4000, 8000, 15_000, 15_000,
    ]);
  });
});

describe('absorbAsBaseline', () => {
  it('absorbs only before the first input and only for a few seconds after a load', () => {
    expect(absorbAsBaseline(1000, 0, 1500)).toBe(true);
    expect(absorbAsBaseline(1000, 1200, 1500)).toBe(false); // the user touched the board
    expect(absorbAsBaseline(1000, 0, 1000 + 5000)).toBe(false); // settle window over
    expect(absorbAsBaseline(1000, 900, 1500)).toBe(true); // input before the (re)load does not count
  });
});

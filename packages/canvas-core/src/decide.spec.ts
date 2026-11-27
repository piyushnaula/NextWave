import { CanvasMode } from '@nextwave/shared';
import { decide, detectAction, IncomingElement, StoredElementMeta } from './decide';

const HOST = 'host';
const OWNER = 'owner';
const OTHER = 'other';

const stored = (over: Partial<StoredElementMeta> = {}): StoredElementMeta => ({
  ownerId: OWNER,
  version: 5,
  isDeleted: false,
  ...over,
});
const el = (over: Partial<IncomingElement> = {}, author: string = OWNER): IncomingElement => ({
  id: 'e1',
  version: 6,
  isDeleted: false,
  customData: { authorId: author },
  ...over,
});
const ctx = (actorId: string, mode: CanvasMode, blocked = false) => ({
  actorId,
  hostId: HOST,
  mode,
  blocked,
});

/**
 * Expected outcomes written out literally from the spec table (not derived from the code under test).
 * Key: mode → actor → action → allowed?
 */
const TABLE: Record<
  CanvasMode,
  Record<'host' | 'owner' | 'other', Record<'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE', boolean>>
> = {
  HOST_ONLY: {
    host: { CREATE: true, UPDATE: true, DELETE: true, RESTORE: true },
    owner: { CREATE: false, UPDATE: false, DELETE: false, RESTORE: false },
    other: { CREATE: false, UPDATE: false, DELETE: false, RESTORE: false },
  },
  DRAW_ALL_EDIT_OWN: {
    host: { CREATE: true, UPDATE: true, DELETE: true, RESTORE: true },
    owner: { CREATE: true, UPDATE: true, DELETE: true, RESTORE: true },
    other: { CREATE: true, UPDATE: false, DELETE: false, RESTORE: false },
  },
  ALL_FULL: {
    host: { CREATE: true, UPDATE: true, DELETE: true, RESTORE: true },
    owner: { CREATE: true, UPDATE: true, DELETE: true, RESTORE: true },
    other: { CREATE: true, UPDATE: true, DELETE: true, RESTORE: false },
  },
};

const actorId = { host: HOST, owner: OWNER, other: OTHER } as const;

describe('canvas decide() — full permission matrix', () => {
  for (const mode of Object.keys(TABLE) as CanvasMode[]) {
    for (const who of ['host', 'owner', 'other'] as const) {
      const id = actorId[who];
      const t = TABLE[mode][who];

      it(`${mode} · ${who} · CREATE → ${t.CREATE ? 'accept' : 'reject'}`, () => {
        const d = decide(null, el({}, id), ctx(id, mode));
        expect(d.accept).toBe(t.CREATE);
        if (!d.accept) expect(d.reason).toBe('NO_DRAW_PERMISSION');
      });
      it(`${mode} · ${who} · UPDATE → ${t.UPDATE ? 'accept' : 'reject'}`, () => {
        const d = decide(stored(), el(), ctx(id, mode));
        expect(d).toEqual(
          t.UPDATE
            ? { accept: true, action: 'UPDATE' }
            : { accept: false, reason: 'NO_PERMISSION', action: 'UPDATE' },
        );
      });
      it(`${mode} · ${who} · DELETE → ${t.DELETE ? 'accept' : 'reject'}`, () => {
        const d = decide(stored(), el({ isDeleted: true }), ctx(id, mode));
        expect(d.accept).toBe(t.DELETE);
        expect(d.action).toBe('DELETE');
      });
      it(`${mode} · ${who} · RESTORE → ${t.RESTORE ? 'accept' : 'reject'}`, () => {
        const d = decide(stored({ isDeleted: true }), el({ isDeleted: false }), ctx(id, mode));
        expect(d.accept).toBe(t.RESTORE);
        expect(d.action).toBe('RESTORE');
      });
    }
  }
});

describe('canvas decide() — ordering and integrity rules', () => {
  it('blocked user is reverted before anything else, in every mode', () => {
    for (const mode of Object.values(CanvasMode)) {
      expect(decide(null, el({}, OTHER), ctx(OTHER, mode, true))).toEqual({
        accept: false,
        reason: 'BLOCKED',
      });
      expect(decide(stored({ ownerId: OTHER }), el({}, OTHER), ctx(OTHER, mode, true))).toEqual({
        accept: false,
        reason: 'BLOCKED',
      });
    }
  });

  it('the host can never be blocked out of their own board', () => {
    expect(decide(null, el({}, HOST), ctx(HOST, CanvasMode.DRAW_ALL_EDIT_OWN, true)).accept).toBe(
      true,
    );
  });

  it('new element with a fake authorId is rejected (BAD_AUTHOR)', () => {
    expect(decide(null, el({}, OWNER), ctx(OTHER, CanvasMode.ALL_FULL))).toEqual({
      accept: false,
      reason: 'BAD_AUTHOR',
      action: 'CREATE',
    });
  });

  it('new element with no customData is rejected', () => {
    expect(decide(null, el({ customData: null }), ctx(OTHER, CanvasMode.ALL_FULL)).accept).toBe(
      false,
    );
  });

  it('equal or lower version is STALE (first writer wins)', () => {
    expect(
      decide(stored({ version: 6 }), el({ version: 6 }), ctx(OWNER, CanvasMode.ALL_FULL)),
    ).toEqual({ accept: false, reason: 'STALE' });
    expect(
      decide(stored({ version: 9 }), el({ version: 7 }), ctx(HOST, CanvasMode.ALL_FULL)),
    ).toEqual({ accept: false, reason: 'STALE' });
  });

  it('STALE is checked before permission (a stale edit by a non-owner reports STALE)', () => {
    expect(
      decide(stored({ version: 6 }), el({ version: 6 }), ctx(OTHER, CanvasMode.DRAW_ALL_EDIT_OWN))
        .accept,
    ).toBe(false);
    expect(
      (
        decide(
          stored({ version: 6 }),
          el({ version: 6 }),
          ctx(OTHER, CanvasMode.DRAW_ALL_EDIT_OWN),
        ) as { reason: string }
      ).reason,
    ).toBe('STALE');
  });

  it('ownership cannot be rewritten, even by the host or in ALL_FULL', () => {
    expect(decide(stored(), el({}, OTHER), ctx(OTHER, CanvasMode.ALL_FULL))).toEqual({
      accept: false,
      reason: 'BAD_AUTHOR',
    });
    expect(decide(stored(), el({}, HOST), ctx(HOST, CanvasMode.ALL_FULL))).toEqual({
      accept: false,
      reason: 'BAD_AUTHOR',
    });
  });

  it('two concurrent moves of the same element: the second one is STALE', () => {
    const s = stored({ version: 5 });
    const a = el({ version: 6 }, OWNER);
    const first = decide(s, a, ctx(HOST, CanvasMode.ALL_FULL));
    expect(first.accept).toBe(true);
    const afterFirst = { ...s, version: 6 };
    const second = decide(afterFirst, el({ version: 6 }, OWNER), ctx(OWNER, CanvasMode.ALL_FULL));
    expect(second).toEqual({ accept: false, reason: 'STALE' });
  });
});

describe('detectAction', () => {
  it('maps isDeleted transitions', () => {
    expect(detectAction(null, el())).toBe('CREATE');
    expect(detectAction(stored(), el({ isDeleted: true }))).toBe('DELETE');
    expect(detectAction(stored({ isDeleted: true }), el({ isDeleted: false }))).toBe('RESTORE');
    expect(detectAction(stored({ isDeleted: true }), el({ isDeleted: true }))).toBe('UPDATE');
    expect(detectAction(stored(), el())).toBe('UPDATE');
  });
});

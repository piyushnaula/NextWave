import type { CanvasElement } from '@nextwave/shared';
import {
  compactLog,
  elementLabel,
  groupErased,
  LogRow,
  renderActivity,
  sanitizeElement,
} from './canvas.logic';

const names = (id: string | null | undefined) =>
  ({ host: 'Dr. Meera Joshi', aman: 'Aman Rawat', neha: 'Neha Bhatt', rahul: 'Rahul Negi' })[
    id as string
  ] ?? 'Someone';
const at = (s: number) => new Date(Date.UTC(2026, 9, 22, 5, 50, s));
const row = (
  seq: number,
  action: string,
  actorId: string,
  extra: Partial<LogRow> = {},
): LogRow => ({
  seq,
  at: at(seq),
  action,
  actorId,
  elementId: 'e1',
  version: null,
  reason: null,
  data: null,
  ...extra,
});

describe('sanitizeElement', () => {
  const base = { id: 'e1', type: 'rectangle' as const, version: 3, isDeleted: false };
  /** The stored copy, or a failed test when the element was refused. */
  const kept = (el: CanvasElement) => {
    const r = sanitizeElement(el, 'a');
    if (!r.ok) throw new Error(`refused: ${r.reason}`);
    return r.element as CanvasElement & { link?: string | null; index?: string | null };
  };
  it('stamps the server-known owner over whatever the client claimed', () => {
    const r = sanitizeElement({ ...base, customData: { authorId: 'mallory', note: 'x' } }, 'aman');
    expect(r.ok && r.element.customData).toEqual({ authorId: 'aman', note: 'x' });
  });
  it('keeps http(s) links and drops script / data links and image file ids', () => {
    expect(kept({ ...base, link: 'https://gehu.ac.in' }).link).toBe('https://gehu.ac.in');
    expect(kept({ ...base, link: 'javascript:alert(1)' }).link).toBeNull();
    expect(kept({ ...base, link: 'data:text/html,<b>' }).link).toBeNull();
    expect('fileId' in kept({ ...base, fileId: 'f' })).toBe(false);
  });
  it('refuses oversized elements', () => {
    expect(
      sanitizeElement({ ...base, points: Array.from({ length: 20000 }, (_, i) => [i, i]) }, 'a'),
    ).toEqual({ ok: false, reason: 'TOO_LARGE' });
  });
  it('keeps well-formed z-order keys as they are', () => {
    for (const index of ['a0', 'a1', 'aV', 'a0V', 'Zz', 'b00V', 'a7Zx3']) {
      expect(kept({ ...base, index }).index).toBe(index);
    }
  });
  it('keeps a null or missing index (Excalidraw generates one)', () => {
    expect(kept({ ...base, index: null }).index).toBeNull();
    expect('index' in kept(base)).toBe(false);
  });
  it('refuses a malformed index instead of storing it (the "b0" board-breaker)', () => {
    for (const index of [
      'b0',
      'a',
      'a10',
      'Y0',
      '',
      '0a',
      'a!',
      'a 1',
      `A${'0'.repeat(26)}`,
      42,
      {},
    ]) {
      expect(sanitizeElement({ ...base, index }, 'a')).toEqual({ ok: false, reason: 'BAD_INDEX' });
    }
  });
});

describe('elementLabel', () => {
  it('quotes text, names shapes', () => {
    expect(elementLabel({ type: 'text', text: '  2NF?\n' })).toBe('text “2NF?”');
    expect(elementLabel({ type: 'arrow' })).toBe('arrow');
  });
});

describe('renderActivity', () => {
  it('writes the sentences the activity page shows, newest first, "You" for the viewer', () => {
    const rows = [
      row(1, 'MODE_CHANGE', 'host', { elementId: null, data: { mode: 'DRAW_ALL_EDIT_OWN' } }),
      row(2, 'UPDATE', 'aman', {
        version: 14,
        data: { type: 'arrow', ownerId: 'aman', fromVersion: 13 },
      }),
      row(3, 'REJECTED', 'neha', {
        reason: 'NO_PERMISSION',
        data: { action: 'UPDATE', type: 'arrow', ownerId: 'aman' },
      }),
      row(4, 'BLOCK_USER', 'host', { elementId: null, data: { userId: 'neha' } }),
      row(5, 'REJECTED', 'aman', { reason: 'STALE', data: { type: 'rectangle', ownerId: 'host' } }),
    ];
    const out = renderActivity(rows, names, 'host');
    expect(out.map((r) => [r.seq, r.badge, r.text])).toEqual([
      [5, 'undone', 'Two people changed your box at once — Aman Rawat came second (stale)'],
      [4, 'block', 'You stopped Neha Bhatt from drawing'],
      [3, 'undone', 'Neha Bhatt tried to change Aman Rawat’s arrow — no permission'],
      [2, 'update', 'Aman Rawat changed their own arrow (v13 → v14)'],
      [1, 'mode', 'You set mode to Everyone draws, edit own only'],
    ]);
  });

  it('names a refused malformed layer order', () => {
    const out = renderActivity(
      [
        row(1, 'REJECTED', 'neha', {
          reason: 'BAD_INDEX',
          data: { type: 'rectangle', ownerId: null },
        }),
      ],
      names,
      'host',
    );
    expect(out[0]!.text).toBe('Neha Bhatt sent a box with a broken layer order — ignored');
  });

  it('collapses an erase burst by one person within a minute', () => {
    const rows = [1, 2, 3].map((s) =>
      row(s, 'DELETE', 'rahul', {
        elementId: `e${s}`,
        data: { type: 'freedraw', ownerId: 'rahul' },
      }),
    );
    rows.push(
      row(70, 'DELETE', 'rahul', { elementId: 'e9', data: { type: 'arrow', ownerId: 'aman' } }),
    );
    const out = renderActivity(rows, names, 'host');
    expect(out.map((r) => r.text)).toEqual([
      'Rahul Negi erased Aman Rawat’s arrow',
      'Rahul Negi erased 3 of their own elements',
    ]);
  });
});

describe('groupErased', () => {
  it('groups per owner + eraser + minute and labels the group', () => {
    const items = [
      {
        id: 'a',
        type: 'freedraw',
        ownerId: 'rahul',
        deletedBy: 'rahul',
        at: '2026-10-22T05:52:10.000Z',
      },
      {
        id: 'b',
        type: 'freedraw',
        ownerId: 'rahul',
        deletedBy: 'rahul',
        at: '2026-10-22T05:52:40.000Z',
      },
      {
        id: 'c',
        type: 'text',
        text: '2NF?',
        ownerId: 'host',
        deletedBy: 'host',
        at: '2026-10-22T05:45:00.000Z',
      },
    ];
    const g = groupErased(items, names, 'host');
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({
      elementIds: ['a', 'b'],
      what: '2 freehand strokes',
      meta: 'by Rahul Negi · erased by Rahul · 11:22',
    });
    expect(g[1]).toMatchObject({ what: 'Text “2NF?”', meta: 'by you · erased by you · 11:15' });
  });
});

describe('compactLog', () => {
  it('keeps only the last of a fast drag, never drops other actions', () => {
    const e = (seq: number, ms: number, action = 'UPDATE', actorId = 'aman', elementId = 'e1') => ({
      seq,
      action,
      actorId,
      elementId,
      at: new Date(1_000_000 + ms).toISOString(),
    });
    const out = compactLog([
      e(1, 0),
      e(2, 100),
      e(3, 200),
      e(4, 300, 'REJECTED'),
      e(5, 400),
      e(6, 2000),
      e(7, 2100, 'UPDATE', 'neha'),
      e(8, 2150, 'UPDATE', 'aman', 'e2'),
    ]);
    expect(out.map((x) => x.seq)).toEqual([3, 4, 5, 6, 7, 8]);
  });
});

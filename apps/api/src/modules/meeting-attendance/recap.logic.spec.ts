import { buildReplay, highlightsFrom, ReplayRow } from './recap.logic';

const els = new Map([
  ['course', { type: 'rectangle' }],
  ['arrow', { type: 'arrow' }],
  ['note', { type: 'text', text: 'weak entity?' }],
]);
const names = (id: string) => ({ aman: 'Aman Rawat', riya: 'Riya Chauhan' })[id] ?? 'Someone';
const row = (
  seq: number,
  action: string,
  actorId: string,
  elementId: string | null = null,
): ReplayRow => ({ seq, action, actorId, elementId, data: null });

describe('buildReplay', () => {
  it('steps through creates, erases, clear and undo; labels match the design', () => {
    const { steps, truncated, usedIds } = buildReplay(
      [
        row(14, 'CREATE', 'me', 'course'),
        row(20, 'UPDATE', 'me', 'course'), // moves are not steps
        row(61, 'CREATE', 'aman', 'arrow'),
        row(97, 'CREATE', 'riya', 'note'),
        row(99, 'REJECTED', 'riya', 'course'),
        row(120, 'DELETE', 'aman', 'arrow'),
        row(130, 'CLEAR', 'me'),
        row(131, 'UNDO_CLEAR', 'me'),
        row(140, 'RESTORE', 'me', 'arrow'),
      ],
      els,
      names,
      'me',
    );
    expect(truncated).toBe(false);
    expect(steps.map((s) => s.label)).toEqual([
      'Empty board',
      '#14 You drew a box',
      '#61 Aman Rawat drew an arrow',
      '#97 Riya Chauhan wrote text “weak entity?”',
      '#120 Aman Rawat erased an arrow',
      '#130 You cleared the board',
      '#131 You undid the clear',
      '#140 You brought back an arrow',
    ]);
    expect(steps[5]).toMatchObject({ hide: expect.arrayContaining(['course', 'note']), show: [] });
    expect(steps[6]!.show.sort()).toEqual(['course', 'note']);
    expect(usedIds.sort()).toEqual(['arrow', 'course', 'note']);
  });

  it('a long class is merged into buckets that keep the same end state', () => {
    const many = new Map(Array.from({ length: 50 }, (_, i) => [`e${i}`, { type: 'freedraw' }]));
    const rows = Array.from({ length: 50 }, (_, i) => row(i + 1, 'CREATE', 'me', `e${i}`));
    rows.push(row(51, 'DELETE', 'me', 'e0'));
    const { steps, truncated } = buildReplay(rows, many, names, 'me', 10);
    expect(truncated).toBe(true);
    expect(steps.length).toBeLessThanOrEqual(11);
    const end = new Set<string>();
    for (const s of steps) {
      s.show.forEach((id) => end.add(id));
      s.hide.forEach((id) => end.delete(id));
    }
    expect(end.size).toBe(49);
    expect(end.has('e0')).toBe(false);
    expect(steps.at(-1)!.label).toMatch(/\(\+\d+ more\)$/);
  });
});

describe('highlightsFrom', () => {
  it('host words first, at most three, trimmed', () => {
    expect(
      highlightsFrom([
        { text: 'weak entity?', byHost: false },
        { text: 'Course–Faculty example', byHost: true },
        { text: '  total   participation ', byHost: true },
        { text: 'x', byHost: false },
      ]),
    ).toBe('Course–Faculty example, total participation, weak entity?');
    expect(highlightsFrom([])).toBeNull();
  });
});

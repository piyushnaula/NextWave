import type { MeetingRecapStep } from '@nextwave/shared';
import { elementLabel, typeWord } from '../canvas/canvas.logic';

/**
 * Canvas replay for the after-class pack. The change log keeps who did what and when (not every
 * intermediate shape), so the replay steps through creates, erases, restores and clears and draws
 * each element in its last saved shape. Pure, unit-tested.
 */

export interface ReplayRow {
  seq: number;
  action: string;
  actorId: string;
  elementId: string | null;
  data: Record<string, unknown> | null;
}

export interface ReplayElement {
  type: string;
  text?: unknown;
}

/** More steps than this are merged into buckets so the slider stays usable. */
export const MAX_REPLAY_STEPS = 300;

const SHOWN_ACTIONS = new Set(['CREATE', 'DELETE', 'RESTORE', 'CLEAR', 'UNDO_CLEAR']);
const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a');

function verbFor(el: ReplayElement): string {
  if (el.type === 'text') return `wrote ${elementLabel(el)}`;
  const w = typeWord(el.type);
  return `drew ${article(w)} ${w}`;
}

export function buildReplay(
  rows: readonly ReplayRow[],
  elements: ReadonlyMap<string, ReplayElement>,
  nameOf: (id: string) => string,
  viewerId: string,
  maxSteps = MAX_REPLAY_STEPS,
): { steps: MeetingRecapStep[]; truncated: boolean; usedIds: string[] } {
  const who = (id: string) => (id === viewerId ? 'You' : nameOf(id));
  const visible = new Set<string>();
  let lastClear: string[] = [];
  const raw: MeetingRecapStep[] = [];
  const used = new Set<string>();

  for (const r of [...rows]
    .filter((x) => SHOWN_ACTIONS.has(x.action))
    .sort((a, b) => a.seq - b.seq)) {
    const el = r.elementId ? elements.get(r.elementId) : undefined;
    let show: string[] = [];
    let hide: string[] = [];
    let text = '';
    switch (r.action) {
      case 'CREATE':
        if (el && r.elementId && !visible.has(r.elementId)) show = [r.elementId];
        text = el ? `${who(r.actorId)} ${verbFor(el)}` : '';
        break;
      case 'RESTORE':
        if (el && r.elementId && !visible.has(r.elementId)) show = [r.elementId];
        text = el
          ? `${who(r.actorId)} brought back ${article(typeWord(el.type))} ${typeWord(el.type)}`
          : '';
        break;
      case 'DELETE':
        if (r.elementId && visible.has(r.elementId)) hide = [r.elementId];
        text = `${who(r.actorId)} erased ${article(typeWord(String(r.data?.type ?? el?.type ?? '')))} ${typeWord(String(r.data?.type ?? el?.type ?? ''))}`;
        break;
      case 'CLEAR':
        hide = [...visible];
        lastClear = hide;
        text = `${who(r.actorId)} cleared the board`;
        break;
      case 'UNDO_CLEAR':
        show = lastClear.filter((id) => !visible.has(id));
        lastClear = [];
        text = `${who(r.actorId)} undid the clear`;
        break;
    }
    if (!show.length && !hide.length) continue;
    for (const id of show) {
      visible.add(id);
      used.add(id);
    }
    for (const id of hide) visible.delete(id);
    raw.push({ seq: r.seq, label: `#${r.seq} ${text}`, show, hide });
  }

  const empty: MeetingRecapStep = { seq: 0, label: 'Empty board', show: [], hide: [] };
  if (raw.length <= maxSteps)
    return { steps: [empty, ...raw], truncated: false, usedIds: [...used] };

  // Merge consecutive steps: each bucket shows/hides the net change across it.
  const size = Math.ceil(raw.length / maxSteps);
  const steps: MeetingRecapStep[] = [empty];
  const state = new Set<string>();
  for (let i = 0; i < raw.length; i += size) {
    const chunk = raw.slice(i, i + size);
    const before = new Set(state);
    for (const s of chunk) {
      for (const id of s.show) state.add(id);
      for (const id of s.hide) state.delete(id);
    }
    const last = chunk.at(-1)!;
    steps.push({
      seq: last.seq,
      label: chunk.length > 1 ? `${last.label} (+${chunk.length - 1} more)` : last.label,
      show: [...state].filter((id) => !before.has(id)),
      hide: [...before].filter((id) => !state.has(id)),
    });
  }
  return { steps, truncated: true, usedIds: [...used] };
}

/** "Highlights" for the chat post: the board's own words (host's first), no AI. */
export function highlightsFrom(
  texts: readonly { text: string; byHost: boolean }[],
  max = 3,
): string | null {
  const picked = [...texts]
    .filter((t) => t.text.trim())
    .sort((a, b) => Number(b.byHost) - Number(a.byHost))
    .slice(0, max)
    .map((t) => {
      const one = t.text.trim().replace(/\s+/g, ' ');
      return one.length > 40 ? `${one.slice(0, 39)}…` : one;
    });
  return picked.length ? picked.join(', ') : null;
}

import { withUsableIndex } from '@nextwave/shared';

// Excalidraw probes a 2D canvas context while its modules load; jsdom has none.
vi.hoisted(() => {
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
});
const { restoreElements } = await import('@excalidraw/excalidraw');

/**
 * Regression: one element with a malformed z-order key ("b0") stored on the server kept every
 * client on Excalidraw's "Loading scene…" overlay, because `restore` throws on it. The board now
 * nulls such keys before handing elements to Excalidraw (CanvasBoard / RecapReplay).
 */
const rect = (id: string, index: string | null) => ({
  id,
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 40,
  height: 40,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  index,
});

describe('malformed fractional index on the board', () => {
  const board = [rect('a', 'a0'), rect('bad', 'b0'), rect('c', 'a2')];

  it('makes Excalidraw restore throw when passed through untouched (the reported crash)', () => {
    expect(() => restoreElements(board as never, null)).toThrow(/invalid order key/);
  });

  it('restores cleanly once the bad key is nulled, keeping the good keys and order', () => {
    const restored = restoreElements(board.map(withUsableIndex) as never, null);
    expect(restored.map((e) => e.id)).toEqual(['a', 'bad', 'c']);
    expect(restored[0]!.index).toBe('a0');
    expect(restored[2]!.index).toBe('a2');
    // Regenerated between its neighbours.
    expect(restored[1]!.index! > 'a0' && restored[1]!.index! < 'a2').toBe(true);
  });
});

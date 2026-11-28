/**
 * Where the recap replay slider stands. A class where nobody drew has no steps: without the clamp
 * the page showed "-1 / -1" next to a Play button that did nothing.
 * `step` is the position the person chose (null = not touched yet, show the final board).
 */
export function replayBounds(stepCount: number, step: number | null) {
  const last = Math.max(0, stepCount - 1);
  const at = Math.min(Math.max(0, step ?? last), last);
  return {
    last,
    at,
    /** Nothing to step through: no steps at all. */
    empty: stepCount <= 0,
    /** Playing needs at least two steps. */
    canPlay: stepCount > 1,
  };
}

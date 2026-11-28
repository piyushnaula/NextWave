/** Paging for the "below the limit" list of the course report (GET /reports/course?offset=). */

interface BelowPage<T> {
  belowList: T[];
  belowTotal: number;
}

/**
 * All loaded pages as one list, each student once. The list is recomputed between requests, so
 * a student who moves up a place can come back on the next page; the first copy wins.
 */
export function mergeBelowPages<T extends { studentId: string }>(pages: readonly BelowPage<T>[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const p of pages)
    for (const b of p.belowList) {
      if (seen.has(b.studentId)) continue;
      seen.add(b.studentId);
      out.push(b);
    }
  return out;
}

/**
 * Offset of the next page, or undefined when everything is loaded. The server slices by index,
 * so the offset counts the rows it has sent (not the de-duplicated ones). An empty page ends
 * the paging even if the total says otherwise, so "Show more" can never loop.
 */
export function nextBelowOffset(pages: readonly BelowPage<unknown>[]): number | undefined {
  const last = pages.at(-1);
  if (!last || last.belowList.length === 0) return undefined;
  const sent = pages.reduce((n, p) => n + p.belowList.length, 0);
  return sent < last.belowTotal ? sent : undefined;
}

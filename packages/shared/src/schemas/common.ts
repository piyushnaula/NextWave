import { z } from 'zod';

export const uuid = z.string().uuid();
export const idParam = z.object({ id: uuid });

export const cursorQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type CursorQuery = z.infer<typeof cursorQuery>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Trimmed, bounded free text (notes, reasons). */
export const shortText = (max = 280) => z.string().trim().min(1).max(max);

/**
 * Receipt status of one of my messages, from the other members' cursors.
 * Direct chat: sent → delivered → read (the one other person).
 * Groups: delivered once anyone has it; "read by N" once anyone has read it.
 */
export type ReceiptStatus = { kind: 'sent' } | { kind: 'delivered' } | { kind: 'read'; by: number; of: number };

export function receiptStatus(
  seq: number,
  myId: string,
  members: readonly { id: string; lastReadSeq: number; lastDeliveredSeq: number }[],
): ReceiptStatus {
  const others = members.filter((m) => m.id !== myId);
  if (!others.length) return { kind: 'sent' };
  const readBy = others.filter((m) => m.lastReadSeq >= seq).length;
  if (readBy > 0) return { kind: 'read', by: readBy, of: others.length };
  if (others.some((m) => m.lastDeliveredSeq >= seq)) return { kind: 'delivered' };
  return { kind: 'sent' };
}

/** "· ✓ sent" / "· ✓✓ delivered" / "· ✓✓ read" (direct) / "· ✓✓ read by 41" (group). */
export function receiptLabel(s: ReceiptStatus, direct: boolean): string {
  if (s.kind === 'sent') return '✓ sent';
  if (s.kind === 'delivered') return '✓✓ delivered';
  return direct || s.of === 1 ? '✓✓ read' : `✓✓ read by ${s.by}`;
}

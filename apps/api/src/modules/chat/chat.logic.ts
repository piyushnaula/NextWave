/** Pure chat helpers (no I/O, unit-tested). */

/** One DIRECT conversation per pair, whoever starts it: the key is order-independent. */
export function directKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export function initials(name: string): string {
  const words = name
    .replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, '')
    .split(/[\s·]+/)
    .filter((w) => /[a-z0-9]/i.test(w));
  if (!words.length) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase();
}

/** Section chats show the section letter as their avatar ("B"), like the design. */
export function conversationInitials(type: string, title: string): string {
  if (type === 'SECTION') {
    const m = /Section\s+([A-Z0-9]+)$/i.exec(title) ?? /Sec\s+([A-Z0-9]+)$/i.exec(title);
    if (m) return m[1]!.toUpperCase();
  }
  if (type === 'BROADCAST') return 'CS';
  return initials(title);
}

export interface PreviewInput {
  type: string;
  body: string | null;
  removed: boolean;
  fileName?: string | null;
}

/** One-line list preview for a message. */
export function messagePreview(m: PreviewInput, max = 80): string {
  if (m.removed) return 'Message removed';
  const text = m.type === 'TEXT' || m.type === 'SYSTEM' ? (m.body ?? '') : m.fileName ? `${m.fileName}${m.body ? ` · ${m.body}` : ''}` : (m.body ?? '');
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

const FOREVER = new Date('9999-12-31T00:00:00Z');

/** Until when my notifications for a conversation are silenced (null = not muted). */
export function notifyMuteUntil(duration: '1h' | '8h' | '1w' | 'forever' | 'off', now = new Date()): Date | null {
  const h = 3600_000;
  switch (duration) {
    case '1h':
      return new Date(now.getTime() + h);
    case '8h':
      return new Date(now.getTime() + 8 * h);
    case '1w':
      return new Date(now.getTime() + 7 * 24 * h);
    case 'forever':
      return FOREVER;
    case 'off':
      return null;
  }
}

/** Title of the single, collapsed inbox row for unread chat messages in one conversation. */
export function chatNotificationTitle(count: number, direct: boolean, conversationTitle: string, senderName: string): string {
  if (direct) return count <= 1 ? `New message from ${senderName}` : `${count} new messages from ${senderName}`;
  return count <= 1 ? `New message in ${conversationTitle}` : `${count} new messages in ${conversationTitle}`;
}

export const firstName = (name: string) => name.replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, '').split(/\s+/)[0] ?? name;

import { receiptLabel, receiptStatus } from '@nextwave/shared';
import { chatNotificationTitle, conversationInitials, directKey, initials, messagePreview, notifyMuteUntil } from './chat.logic';

describe('directKey', () => {
  it('is the same whoever starts the chat', () => {
    expect(directKey('b-id', 'a-id')).toBe(directKey('a-id', 'b-id'));
    expect(directKey('a', 'b')).toBe('a:b');
  });
});

describe('initials', () => {
  it('skips titles and uses first + last word', () => {
    expect(initials('Dr. Meera Joshi')).toBe('MJ');
    expect(initials('Aman Rawat')).toBe('AR');
    expect(initials('PBL Group · NextWave')).toBe('PN');
    expect(initials('Coding')).toBe('CO');
  });
  it('section chats use the section letter', () => {
    expect(conversationInitials('SECTION', 'B.Tech 2023 · Sec B')).toBe('B');
    expect(conversationInitials('BROADCAST', 'B.Tech CSE · All years')).toBe('CS');
  });
});

describe('messagePreview', () => {
  it('handles text, files, removed and long text', () => {
    expect(messagePreview({ type: 'TEXT', body: 'Is the lab\n moved?', removed: false })).toBe('Is the lab moved?');
    expect(messagePreview({ type: 'FILE', body: null, removed: false, fileName: 'report-v2.pdf' })).toBe('report-v2.pdf');
    expect(messagePreview({ type: 'IMAGE', body: 'new timetable', removed: false, fileName: 'lab.jpg' })).toBe('lab.jpg · new timetable');
    expect(messagePreview({ type: 'TEXT', body: 'secret', removed: true })).toBe('Message removed');
    expect(messagePreview({ type: 'TEXT', body: 'x'.repeat(100), removed: false }, 10)).toBe(`${'x'.repeat(9)}…`);
  });
});

describe('notifyMuteUntil', () => {
  const now = new Date('2026-10-22T10:00:00Z');
  it('maps durations', () => {
    expect(notifyMuteUntil('1h', now)?.toISOString()).toBe('2026-10-22T11:00:00.000Z');
    expect(notifyMuteUntil('1w', now)?.toISOString()).toBe('2026-10-29T10:00:00.000Z');
    expect(notifyMuteUntil('forever', now)!.getUTCFullYear()).toBe(9999);
    expect(notifyMuteUntil('off', now)).toBeNull();
  });
});

describe('chatNotificationTitle', () => {
  it('collapses per conversation', () => {
    expect(chatNotificationTitle(1, false, 'B.Tech 2023 · Sec B', 'Neha Bhatt')).toBe('New message in B.Tech 2023 · Sec B');
    expect(chatNotificationTitle(4, false, 'B.Tech 2023 · Sec B', 'Neha Bhatt')).toBe('4 new messages in B.Tech 2023 · Sec B');
    expect(chatNotificationTitle(2, true, '', 'Aman Rawat')).toBe('2 new messages from Aman Rawat');
  });
});

describe('receiptStatus', () => {
  const me = { id: 'me', lastReadSeq: 10, lastDeliveredSeq: 10 };
  it('direct: sent → delivered → read', () => {
    expect(receiptStatus(5, 'me', [me, { id: 'p', lastReadSeq: 4, lastDeliveredSeq: 4 }])).toEqual({ kind: 'sent' });
    expect(receiptStatus(5, 'me', [me, { id: 'p', lastReadSeq: 4, lastDeliveredSeq: 5 }])).toEqual({ kind: 'delivered' });
    const read = receiptStatus(5, 'me', [me, { id: 'p', lastReadSeq: 5, lastDeliveredSeq: 5 }]);
    expect(read).toEqual({ kind: 'read', by: 1, of: 1 });
    expect(receiptLabel(read, true)).toBe('✓✓ read');
  });
  it('group: read by N of others; my own cursor never counts', () => {
    const s = receiptStatus(7, 'me', [me, { id: 'a', lastReadSeq: 7, lastDeliveredSeq: 7 }, { id: 'b', lastReadSeq: 9, lastDeliveredSeq: 9 }, { id: 'c', lastReadSeq: 2, lastDeliveredSeq: 7 }]);
    expect(s).toEqual({ kind: 'read', by: 2, of: 3 });
    expect(receiptLabel(s, false)).toBe('✓✓ read by 2');
    expect(receiptStatus(7, 'me', [me])).toEqual({ kind: 'sent' });
  });
});

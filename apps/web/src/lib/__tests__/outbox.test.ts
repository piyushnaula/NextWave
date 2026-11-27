import { describe, expect, it } from 'vitest';
import { outbox } from '../outbox';

describe('chat outbox', () => {
  it("never hands one user's unsent messages to another account on the same browser", async () => {
    await outbox.clear();
    await outbox.put({ clientMsgId: 'a1', userId: 'user-a', conversationId: 'c1', body: 'from A', createdAt: '2026-10-22T10:00:01Z' });
    await outbox.put({ clientMsgId: 'a0', userId: 'user-a', conversationId: 'c1', body: 'earlier', createdAt: '2026-10-22T10:00:00Z' });
    expect(await outbox.all('user-b')).toEqual([]);
    expect((await outbox.all('user-a')).map((i) => i.clientMsgId)).toEqual(['a0', 'a1']); // oldest first
  });

  it('remove and clear', async () => {
    await outbox.remove('a0');
    expect((await outbox.all('user-a')).map((i) => i.clientMsgId)).toEqual(['a1']);
    await outbox.clear();
    expect(await outbox.all('user-a')).toEqual([]);
  });
});

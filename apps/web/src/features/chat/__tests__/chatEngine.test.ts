import { describe, expect, it } from 'vitest';
import { outbox } from '../../../lib/outbox';
import { chatEngine } from '../chatEngine';

describe('chat engine', () => {
  // Regression: the meeting room is outside AppShell, where the engine used to be started only.
  // send() returned without queuing and the room cleared the box, so the message vanished.
  it('reports that nothing was queued when it has not been started for a user', async () => {
    await outbox.clear();
    chatEngine.stop();
    expect(await chatEngine.send({ conversationId: 'c1', body: 'hello' })).toBe(false);
    expect(chatEngine.getState().pending).toEqual([]);
  });
});

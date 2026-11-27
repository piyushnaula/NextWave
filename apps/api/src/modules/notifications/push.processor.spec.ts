import { DEFAULT_POLICY } from '@nextwave/shared';
import type { Job } from 'bullmq';
import webpush, { WebPushError } from 'web-push';
import type { PushJob } from './notifications.service';
import { PushProcessor } from './push.processor';

jest.mock('web-push', () => {
  class WebPushError extends Error {
    constructor(
      message: string,
      public statusCode: number,
    ) {
      super(message);
    }
  }
  return { __esModule: true, default: { setVapidDetails: jest.fn(), sendNotification: jest.fn() }, WebPushError };
});

const send = webpush.sendNotification as jest.Mock;
const sub = (id: string, userId: string, endpoint = `https://fcm.googleapis.com/fcm/send/${id}`) => ({ id, userId, endpoint, p256dh: 'p'.repeat(20), auth: 'a'.repeat(10) });

function setup(opts: { settings?: Record<string, unknown>[]; subs?: ReturnType<typeof sub>[]; flagOn?: boolean } = {}) {
  const prisma = {
    pushSubscription: { findMany: jest.fn().mockResolvedValue(opts.subs ?? [sub('s1', 'u1'), sub('s2', 'u2')]), deleteMany: jest.fn() },
    userSettings: { findMany: jest.fn().mockResolvedValue(opts.settings ?? []) },
    user: { findMany: jest.fn().mockImplementation(({ where }) => Promise.resolve(where.id.in.map((id: string) => ({ id, orgId: 'o1' })))) },
  };
  const queue = { add: jest.fn() };
  const flags = { isOn: jest.fn().mockResolvedValue(opts.flagOn ?? true) };
  const policy = { get: jest.fn().mockResolvedValue(DEFAULT_POLICY) };
  const config = { env: { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:a@b.c' } };
  const stats = { add: jest.fn().mockResolvedValue(undefined) };
  const p = new PushProcessor(prisma as never, flags as never, policy as never, config as never, queue as never, stats as never);
  return { p, prisma, queue, stats };
}

const job = (data: Partial<PushJob>) =>
  ({ name: 'push', data: { userIds: ['u1', 'u2'], title: 'T', body: 'B', link: '/x', tag: null, pref: null, urgent: false, ...data } }) as Job<PushJob>;

// 12:00 IST — outside the default 22:00–07:00 quiet window.
const NOON = new Date('2026-10-22T06:30:00Z');
const NIGHT = new Date('2026-10-22T18:00:00Z'); // 23:30 IST

beforeEach(() => {
  send.mockReset().mockResolvedValue({ statusCode: 201 });
  jest.useFakeTimers({ now: NOON, doNotFake: ['nextTick', 'setImmediate', 'setTimeout'] });
});
afterEach(() => jest.useRealTimers());

it('sends to every subscribed browser outside quiet hours', async () => {
  const { p } = setup();
  const r = await p.process(job({}));
  expect(r).toMatchObject({ sent: 2, deferred: 0 });
  expect(JSON.parse(send.mock.calls[0][1])).toEqual({ title: 'T', body: 'B', link: '/x' });
});

it('respects the per-user preference switch', async () => {
  const { p } = setup({ settings: [{ userId: 'u1', notifyPrefs: { announcements: false }, quietEnabled: true, quietStart: '22:00', quietEnd: '07:00' }] });
  const r = await p.process(job({ pref: 'announcements' }));
  expect(r).toMatchObject({ sent: 1 });
  expect(send.mock.calls[0][0].endpoint).toBe('https://fcm.googleapis.com/fcm/send/s2');
});

it('defers non-urgent pushes until quiet hours end (policy default for users without settings)', async () => {
  jest.setSystemTime(NIGHT);
  const { p, queue } = setup();
  const r = await p.process(job({}));
  expect(r).toMatchObject({ sent: 0, deferred: 2 });
  expect(queue.add).toHaveBeenCalledWith('push', expect.objectContaining({ userIds: ['u1', 'u2'], deferred: true }), expect.objectContaining({ delay: 7.5 * 3600_000 + 1000 }));
});

it('urgent alerts and already-deferred jobs ignore quiet hours', async () => {
  jest.setSystemTime(NIGHT);
  const { p, queue } = setup();
  expect(await p.process(job({ urgent: true }))).toMatchObject({ sent: 2 });
  expect(await p.process(job({ deferred: true }))).toMatchObject({ sent: 2 });
  expect(queue.add).not.toHaveBeenCalled();
});

it('a user who switched quiet hours off gets it at night', async () => {
  jest.setSystemTime(NIGHT);
  const { p } = setup({ settings: [{ userId: 'u1', notifyPrefs: {}, quietEnabled: false, quietStart: '22:00', quietEnd: '07:00' }] });
  expect(await p.process(job({}))).toMatchObject({ sent: 1, deferred: 1 });
});

it('removes subscriptions the push service reports gone, and never throws for one bad browser', async () => {
  const pushError = (status: number) => Object.assign(Object.create(WebPushError.prototype) as WebPushError, { statusCode: status });
  send.mockImplementation((s: { endpoint: string }) => Promise.reject(pushError(s.endpoint.endsWith('s1') ? 410 : 503)));
  const { p, prisma } = setup();
  await expect(p.process(job({}))).resolves.toMatchObject({ sent: 0, removed: 1 });
  expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['s1'] } } });
});

it('does nothing when the push feature is switched off', async () => {
  const { p } = setup({ flagOn: false });
  expect(await p.process(job({}))).toMatchObject({ sent: 0, reason: 'flag_off' });
  expect(send).not.toHaveBeenCalled();
});

it('never posts to a non-push-service host (SSRF guard) and deletes such subscriptions', async () => {
  const { p, prisma } = setup({ subs: [sub('s1', 'u1', 'http://169.254.169.254/latest/meta-data'), sub('s2', 'u2', 'https://fcm.googleapis.com.evil.io/x'), sub('s3', 'u2')] });
  expect(await p.process(job({}))).toMatchObject({ sent: 1 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['s1', 's2'] } } });
});

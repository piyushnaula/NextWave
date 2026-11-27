import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp } from './helpers';

describe('health (integration)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(async () => app.close());

  it('GET /health is public', async () => {
    await request(app.getHttpServer()).get('/api/v1/health').expect(200, { ok: true });
  });

  it('GET /health/ready reports postgres and redis', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    const names = res.body.services.map((s: { name: string }) => s.name);
    expect(names).toEqual(expect.arrayContaining(['postgres', 'redis']));
  });
});

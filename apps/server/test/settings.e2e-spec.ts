import { PasswordHasher } from '@nestjs/authentication';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SettingsService } from '../src/settings/settings.service.js';
import { resetDatabaseBeforeStart } from './database.js';
import { type SignedIn, signIn, testHasher } from './realtime-client.js';

describe('settings (e2e)', () => {
  let app: NestExpressApplication;
  let session: SignedIn;

  const call = (method: 'get' | 'put', path: string) =>
    request(session.origin)
      [method](`/api${path}`)
      .set('Origin', session.origin)
      .set('Cookie', session.cookie);

  const start = async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(testHasher)
      .compile();
    return configureApp(moduleRef.createNestApplication<NestExpressApplication>());
  };

  beforeEach(async () => {
    await resetDatabaseBeforeStart(); // the stored setting is read when the app starts
    app = await start();
    session = await signIn(app);
  });

  afterEach(() => app.close());
  // Later suites read the stored setting when their app starts.
  afterAll(() => resetDatabaseBeforeStart());

  it('needs a session on both routes', async () => {
    const anonymous = (method: 'get' | 'put', path: string) =>
      request(session.origin)[method](`/api${path}`).set('Origin', session.origin);
    await anonymous('get', '/settings').expect(401);
    await anonymous('put', '/settings/live-interval').send({ liveIntervalMs: 500 }).expect(401);
  });

  it('starts at 2 s, saves a change, applies it at once and keeps it across a restart', async () => {
    expect((await call('get', '/settings').expect(200)).body).toEqual({ liveIntervalMs: 2_000 });
    const saved = await call('put', '/settings/live-interval')
      .send({ liveIntervalMs: 5_000 })
      .expect(200);
    expect(saved.body).toEqual({ liveIntervalMs: 5_000 });
    expect(app.get(SettingsService).liveIntervalMs()).toBe(5_000);

    await app.close();
    app = await start();
    await app.init();
    expect(app.get(SettingsService).liveIntervalMs()).toBe(5_000);
  });

  it('refuses anything but the choices, and changes nothing', async () => {
    for (const body of [{ liveIntervalMs: 3_000 }, { liveIntervalMs: '500' }, {}]) {
      const answer = await call('put', '/settings/live-interval').send(body).expect(400);
      expect(answer.body.errors?.[0]).toMatchObject({
        field: 'liveIntervalMs',
        message: 'validation.optionInvalid',
      });
    }
    expect((await call('get', '/settings').expect(200)).body).toEqual({ liveIntervalMs: 2_000 });
  });

  it('records the change with its values', async () => {
    await call('put', '/settings/live-interval').send({ liveIntervalMs: 500 }).expect(200);
    const entries = await app.get(PrismaService).auditEvent.findMany({
      where: { action: 'settings.live_interval.update' },
      orderBy: { id: 'asc' },
    });
    expect(entries.map((e) => [e.outcome, e.details])).toEqual([
      ['requested', { from: 2_000, to: 500 }],
      ['success', { from: 2_000, to: 500 }],
    ]);
  });
});

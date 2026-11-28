import { readFileSync } from 'node:fs';
import { PasswordHasher } from '@nestjs/authentication';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { APP_ICON_LIMITS, appIconEntrySchema, appIconsListSchema } from '@ilex/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { DockerService } from '../src/docker/docker.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { type SignedIn, signIn, testHasher } from './realtime-client.js';

const picture = (name: string) =>
  readFileSync(new URL(`../src/common/testdata/${name}`, import.meta.url));

describe('app icons (e2e)', () => {
  let app: NestExpressApplication;
  let session: SignedIn;
  let containers: { composeProject: string; protected: boolean }[];

  const call = (method: 'get' | 'put' | 'delete', path: string) =>
    request(session.origin)
      [method](`/api${path}`)
      .set('Origin', session.origin)
      .set('Cookie', session.cookie);
  const list = async () =>
    appIconsListSchema.parse((await call('get', '/app-icons').expect(200)).body).icons;

  beforeEach(async () => {
    containers = [
      { composeProject: 'music', protected: false },
      { composeProject: 'ilex', protected: true },
    ];
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(testHasher)
      .overrideProvider(DockerService)
      .useValue({ listContainers: async () => containers })
      .compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    session = await signIn(app);
  });

  afterEach(() => app.close());

  it('needs a session on every route', async () => {
    const anonymous = (method: 'get' | 'put' | 'delete', path: string) =>
      request(session.origin)[method](`/api${path}`).set('Origin', session.origin);
    await anonymous('get', '/app-icons').expect(401);
    await anonymous('get', '/app-icons/music').expect(401);
    await anonymous('put', '/app-icons/music').send(picture('canvas-256.webp')).expect(401);
    await anonymous('delete', '/app-icons/music').expect(401);
  });

  it('keeps an icon, lists it, serves it only as that image, and removes it', async () => {
    expect(await list()).toEqual([]);
    const bytes = picture('canvas-256.webp');
    const saved = await call('put', '/app-icons/music')
      .set('Content-Type', 'image/svg+xml') // what the browser says doesn't count
      .send(bytes)
      .expect(200);
    const entry = appIconEntrySchema.parse(saved.body);
    expect(await list()).toEqual([entry]);

    const version = new Date(entry.updatedAt).getTime();
    const served = await call('get', `/app-icons/music?v=${version}`).expect(200);
    expect(Buffer.compare(served.body as Buffer, bytes)).toBe(0);
    expect(served.headers['content-type']).toBe('image/webp');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(served.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(served.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    const old = await call('get', '/app-icons/music?v=1').expect(200);
    expect(old.headers['cache-control']).toBe('private, no-cache');
    await call('get', '/app-icons/music?v=abc').expect(400);

    const [audited] = await app.get(PrismaService).auditEvent.findMany({
      where: { action: 'app.icon' },
    });
    expect(audited.details).toEqual({
      name: 'music',
      change: 'set',
      type: 'image/webp',
      bytes: bytes.length,
    });

    await call('delete', '/app-icons/music').expect(204);
    await call('delete', '/app-icons/music').expect(204);
    expect(await list()).toEqual([]);
    await call('get', '/app-icons/music').expect(404);
  });

  it('refuses what is not a 256×256 WebP, JPEG or PNG, and too much', async () => {
    for (const name of ['canvas-255x256.webp', 'canvas-600.webp', 'red-600.gif']) {
      const answer = await call('put', '/app-icons/music').send(picture(name)).expect(400);
      expect(answer.body.code).toBe('invalid_picture');
    }
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>');
    await call('put', '/app-icons/music').set('Content-Type', 'image/png').send(svg).expect(400);
    const tooMuch = await call('put', '/app-icons/music')
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.alloc(APP_ICON_LIMITS.maxBytes + 1))
      .expect(413);
    expect(tooMuch.body.code).toBe('picture_too_large');
    expect(await list()).toEqual([]);
  });

  it("refuses an app Docker doesn't run, the platform's own and a bad name", async () => {
    const icon = picture('canvas-256.webp');
    for (const name of ['photos', 'ilex']) {
      const answer = await call('put', `/app-icons/${name}`).send(icon).expect(404);
      expect(answer.body.code).toBe('app_not_in_docker');
    }
    await call('put', '/app-icons/..%2Fetc').send(icon).expect(400);
    await call('put', '/app-icons/Music').send(icon).expect(400);
    expect(await list()).toEqual([]);
  });
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';

// The built web app served by the app itself (production, WEB_ROOT): its files, index.html for
// every page address, never for /api.

describe('web app (e2e)', () => {
  let app: NestExpressApplication;
  let origin: string;
  let dir: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'web-root-'));
    const root = join(dir, 'browser');
    mkdirSync(root);
    writeFileSync(
      join(root, 'index.html'),
      '<!doctype html><title>ilex</title><ilex-root></ilex-root>',
    );
    writeFileSync(join(root, 'main-ABCDEFGH.js'), 'console.log(1);');
    writeFileSync(join(root, '.secret'), 'never');
    writeFileSync(join(dir, 'outside.txt'), 'never');
    // Read when the config module loads: set before the app is imported.
    process.env.WEB_ROOT = root;
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0, '127.0.0.1');
    origin = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  }, 60_000);

  afterAll(async () => {
    delete process.env.WEB_ROOT;
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves the page at / and at any page address (links into the app)', async () => {
    for (const path of ['/', '/backups', '/containers/web/logs', '/settings/notifications?x=1']) {
      const res = await request(origin).get(path).expect(200);
      expect(res.text, path).toContain('<ilex-root>');
      expect(res.headers['cache-control'], path).toBe('no-cache');
    }
  });

  it('serves its built files, the hashed ones cached for a year', async () => {
    const res = await request(origin).get('/main-ABCDEFGH.js').expect(200);
    expect(res.text).toBe('console.log(1);');
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.headers['cache-control']).toContain('immutable');
  });

  it('never answers /api with the page, in any case: unknown API routes stay JSON 404s', async () => {
    for (const path of ['/api/nothing-here', '/API/nothing-here', '/Api']) {
      const res = await request(origin).get(path).expect(404);
      expect(res.headers['content-type'], path).toMatch(/json/);
    }
    await request(origin).get('/api/health').expect(200);
  });

  it('answers a missing file with a 404, not the page (an old chunk after an update)', async () => {
    for (const path of ['/chunk-OLDHASH12.js', '/favicon.ico', '/assets/missing.svg']) {
      const res = await request(origin).get(path).expect(404);
      expect(res.text, path).not.toContain('<ilex-root>');
    }
  });

  it('serves no hidden files and nothing outside its folder', async () => {
    const hidden = await request(origin).get('/.secret');
    expect(hidden.text).not.toContain('never');
    for (const path of ['/../outside.txt', '/%2e%2e/outside.txt', '/..%2Foutside.txt']) {
      const res = await request(origin).get(path);
      expect(res.text, path).not.toContain('never');
    }
  });

  it('sends the security headers with the page, its files and the API', async () => {
    const policy =
      "default-src 'self';script-src 'self';style-src 'self' 'unsafe-inline';" +
      "img-src 'self' data: blob:;media-src 'self';font-src 'self';connect-src 'self';object-src 'none';" +
      "base-uri 'self';form-action 'self';frame-ancestors 'none'";
    for (const path of ['/', '/backups', '/main-ABCDEFGH.js', '/api/health']) {
      const res = await request(origin).get(path);
      expect(res.headers['content-security-policy'], path).toBe(policy);
      expect(res.headers['x-frame-options'], path).toBe('DENY');
      expect(res.headers['x-content-type-options'], path).toBe('nosniff');
      // Not `no-referrer`: it turns the app's own writes' Origin into "null" (CSRF check: 403).
      expect(res.headers['referrer-policy'], path).toBe('same-origin');
      expect(res.headers['cross-origin-opener-policy'], path).toBe('same-origin');
      expect(res.headers['cross-origin-resource-policy'], path).toBe('same-origin');
      expect(res.headers['x-powered-by'], path).toBeUndefined();
      // HTTPS is the front's job: the app sends no HSTS of its own.
      expect(res.headers['strict-transport-security'], path).toBeUndefined();
    }
  });
});

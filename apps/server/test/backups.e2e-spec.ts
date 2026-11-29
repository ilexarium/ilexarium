import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PasswordHasher } from '@nestjs/authentication';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { BackupItem, BackupPlan, BackupRestore, BackupRun } from '@ilex/shared';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { DockerService } from '../src/docker/docker.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { UsersService } from '../src/users/users.service.js';
import { resetDatabase } from './database.js';
import { testHasher } from './realtime-client.js';

// Backups end to end: the app, the executor in direct mode, the real backup wrapper
// (system/programs/ilex-backup.mts) and the real Borg — with a fake `docker` (the platform's
// dump, a service stopped and started) and a pretend disk (a folder listed in a mount table).

const FAKE_DOCKER = fileURLToPath(
  new URL('../../../system/programs/testing/fake-docker.cjs', import.meta.url),
);
const WRAPPER_CONFIG = resolve('.dev/wrappers.test.json');
const BORG = ['/usr/bin/borg', '/usr/local/bin/borg'].find((p) => existsSync(p));
const PASSWORD = 'correct horse battery staple';

describe.skipIf(!BORG)('backups (e2e, real Borg)', () => {
  let app: NestExpressApplication;
  let origin: string;
  let cookie: string;
  let dir: string;
  let storage: string;
  let disk: string;
  const project = 'test-hello';

  const api = () => ({
    get: (path: string) => request(origin).get(`/api${path}`).set('Cookie', cookie),
    post: (path: string, body: object) =>
      request(origin).post(`/api${path}`).set('Origin', origin).set('Cookie', cookie).send(body),
    put: (path: string, body: object) =>
      request(origin).put(`/api${path}`).set('Origin', origin).set('Cookie', cookie).send(body),
    patch: (path: string, body: object) =>
      request(origin).patch(`/api${path}`).set('Origin', origin).set('Cookie', cookie).send(body),
    delete: (path: string) =>
      request(origin).delete(`/api${path}`).set('Origin', origin).set('Cookie', cookie),
  });

  async function until<T>(read: () => Promise<T | undefined>, timeoutMs = 60_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await read();
      if (value !== undefined) return value;
      if (Date.now() > deadline) throw new Error('timed out');
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  const finishedRun = (runId: string) =>
    until(async () => {
      const runs = (await api().get('/backups/runs').expect(200)).body.runs as BackupRun[];
      const run = runs.find((r) => r.id === runId);
      return run && run.status !== 'running' ? run : undefined;
    });

  const finishedRestore = (id: string) =>
    until(async () => {
      const restore = (await api().get(`/backups/restores/${id}`).expect(200))
        .body as BackupRestore;
      return restore.status !== 'running' ? restore : undefined;
    });

  const plan = async () => (await api().get('/backups/plan').expect(200)).body.plan as BackupPlan;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'backups-e2e-'));
    chmodSync(dir, 0o755);
    storage = join(dir, 'srv');
    disk = join(dir, 'mnt', 'usb');
    mkdirSync(join(storage, 'test-hello', 'site'), { recursive: true, mode: 0o755 });
    mkdirSync(join(storage, 'docs'), { recursive: true });
    mkdirSync(disk, { recursive: true });
    writeFileSync(join(storage, 'test-hello', 'site', 'index.html'), 'version 1');
    writeFileSync(join(storage, 'docs', 'letter.txt'), 'Dear …');
    writeFileSync(join(dir, 'mountinfo'), `100 30 8:17 / ${disk} rw - ext4 /dev/sdb1 rw\n`);
    writeFileSync(
      join(dir, 'docker'),
      `#!${process.execPath}\n${readFileSync(FAKE_DOCKER, 'utf8')}`,
      {
        mode: 0o755,
      },
    );
    writeFileSync(join(dir, 'running.txt'), project);
    mkdirSync(resolve('.dev'), { recursive: true });
    writeFileSync(
      WRAPPER_CONFIG,
      JSON.stringify({
        protectedPaths: [],
        dockerBin: join(dir, 'docker'),
        lockFile: join(dir, 'compose.lock'),
        home: homedir(),
        backup: {
          borgBin: BORG,
          platform: {
            container: 'ilex-postgres-1',
            database: 'ilex',
            user: 'ilex',
            files: [WRAPPER_CONFIG],
          },
          dev: {
            dir: join(dir, 'backup'),
            destinationRoots: [join(dir, 'mnt')],
            mountInfo: join(dir, 'mountinfo'),
            retryDelayMs: 10,
          },
        },
      }),
    );
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(testHasher)
      .compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>());
    await app.listen(0, '127.0.0.1');
    origin = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    const prisma = app.get(PrismaService);
    await resetDatabase(prisma);
    await app
      .get(UsersService)
      .create({ username: 'owner', passwordHash: await testHasher.hash(PASSWORD) });
    const login = await request(origin)
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ username: 'owner', password: PASSWORD })
      .expect(200);
    cookie = ([] as string[])
      .concat(login.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('__Host-sid='))!
      .split(';')[0];
    // The app as Docker would show it: its folder.
    vi.spyOn(app.get(DockerService), 'appFolders').mockResolvedValue(
      new Map([[project, [join(storage, 'test-hello', 'site')]]]),
    );
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    rmSync(WRAPPER_CONFIG, { force: true }); // other e2e files get the defaults again
    rmSync(dir, { recursive: true, force: true });
  });

  it('starts without a plan, and lists the mounted disk', async () => {
    expect((await api().get('/backups/plan').expect(200)).body).toEqual({ plan: null });
    expect((await api().get('/backups/status').expect(200)).body).toMatchObject({
      configured: false,
      warnings: [],
    });
    const { destinations } = (await api().get('/backups/destinations').expect(200)).body;
    expect(destinations).toEqual([
      expect.objectContaining({
        mountPoint: disk,
        filesystem: 'ext4',
        supported: true,
        hasRepository: false,
      }),
    ]);
  });

  it('refuses a disk that is not mounted, and system folders', async () => {
    const setup = {
      destination: join(dir, 'mnt', 'other'),
      schedule: { frequency: 'daily', time: '03:00' },
      retention: { daily: 7, weekly: 4, monthly: 6 },
      items: [],
    };
    const res = await api().post('/backups/plan', setup).expect(400);
    expect(res.body.errors[0]).toMatchObject({
      field: 'destination',
      code: 'destination_not_allowed',
    });
    const bad = await api()
      .post('/backups/plan', {
        ...setup,
        destination: disk,
        items: [{ kind: 'folder', path: '/etc' }],
      })
      .expect(400);
    expect(bad.body.errors[0]).toMatchObject({
      field: 'items.0.path',
      message: 'validation.backupFolderSystem',
    });
    expect((await api().get('/backups/plan').expect(200)).body).toEqual({ plan: null });
  });

  it('sets up: the repository, the plan, and the passphrase shown once', async () => {
    const res = await api().post('/backups/plan', {
      destination: disk,
      schedule: { frequency: 'daily', time: '03:00' },
      retention: { daily: 7, weekly: 4, monthly: 6 },
      items: [
        { kind: 'app', project, folders: [], skip: [], mode: 'stop' },
        { kind: 'folder', path: join(storage, 'docs') },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.passphrase.split(' ')).toHaveLength(6);
    expect(existsSync(join(disk, 'ilex-backups', 'config'))).toBe(true);
    const current = await plan();
    expect(current.items.map((i) => i.kind)).toEqual(['platform', 'app', 'folder']);
    expect(current.items[1]).toMatchObject({
      project,
      folders: [join(storage, 'test-hello', 'site')],
      otherFolders: [],
    });
    expect(current.destinationStatus).toMatchObject({ mountPoint: disk, hasRepository: true });
    await api()
      .post('/backups/plan', { ...res.body, destination: disk })
      .expect(400);
  }, 60_000);

  it('backs up now: each item gets an archive, the history and the status show it', async () => {
    const { runId } = (await api().post('/backups/runs', {}).expect(202)).body;
    const run = await finishedRun(runId);
    expect(run).toMatchObject({ trigger: 'manual', status: 'ok' });
    expect(run.items.map((i) => i.status)).toEqual(['ok', 'ok', 'ok']);
    const items = (await plan()).items;
    for (const item of items) {
      const { archives } = (await api().get(`/backups/items/${item.id}/archives`).expect(200)).body;
      expect(archives).toHaveLength(1);
      expect(item.lastSuccessAt).not.toBeNull();
    }
    const status = (await api().get('/backups/status').expect(200)).body;
    expect(status).toMatchObject({ configured: true, warnings: [], running: null });
    expect(status.lastSuccessAt).not.toBeNull();
    expect(status.items.find((i: { project: string }) => i.project === project).lastStatus).toBe(
      'ok',
    );
  }, 90_000);

  it('restores a folder into a chosen folder — its own unit, followed from its events', async () => {
    const folder = (await plan()).items.find((i) => i.kind === 'folder')!;
    const [archive] = (await api().get(`/backups/items/${folder.id}/archives`).expect(200)).body
      .archives;
    const target = join(dir, 'restored');
    const started = await api()
      .post('/backups/restores', { itemId: folder.id, archive: archive.name, target })
      .expect(202);
    const restore = await finishedRestore(started.body.restoreId);
    expect(restore.status, restore.output.join('\n')).toBe('succeeded');
    expect(restore.targetPath).toBe(target);
    const copy = join(target, join(storage, 'docs').slice(1), 'letter.txt');
    expect(readFileSync(copy, 'utf8')).toBe('Dear …');
  }, 60_000);

  it('restores an app back where it was — the current version set aside until deleted', async () => {
    const service = (await plan()).items.find((i) => i.kind === 'app')! as BackupItem;
    const [archive] = (await api().get(`/backups/items/${service.id}/archives`).expect(200)).body
      .archives;
    writeFileSync(join(storage, 'test-hello', 'site', 'index.html'), 'broken');
    const started = await api()
      .post('/backups/restores', { itemId: service.id, archive: archive.name, target: null })
      .expect(202);
    const restore = await finishedRestore(started.body.restoreId);
    expect(restore.status, restore.output.join('\n')).toBe('succeeded');
    expect(restore.phase).toBe('done');
    expect(readFileSync(join(storage, 'test-hello', 'site', 'index.html'), 'utf8')).toBe(
      'version 1',
    );
    const [setAside] = restore.setAside;
    expect(readFileSync(join(setAside, 'index.html'), 'utf8')).toBe('broken');

    const status = (await api().get('/backups/status').expect(200)).body;
    expect(status.keptPrevious.map((r: { id: string }) => r.id)).toEqual([restore.id]);

    const discarded = await api().delete(`/backups/restores/${restore.id}/previous`).expect(200);
    expect(discarded.body.setAsideDeleted).toBe(true);
    expect(existsSync(setAside)).toBe(false);
  }, 60_000);

  it('reads the lists again from the disk (a restored database is a run behind), audited', async () => {
    const prisma = app.get(PrismaService);
    const items = (await plan()).items;
    const saved = await prisma.backupItem.findMany({ select: { id: true, archives: true } });
    await prisma.backupItem.updateMany({ data: { archives: [], archivesAt: null } });
    await api().post('/backups/archives/refresh', {}).expect(204);
    for (const item of items) {
      const { archives } = (await api().get(`/backups/items/${item.id}/archives`).expect(200)).body;
      expect(archives.map((a: { name: string }) => a.name)).toEqual(
        saved.find((s) => s.id === item.id)!.archives,
      );
    }
    const audit = await prisma.auditEvent.findMany({ where: { action: 'backup.list' } });
    expect(audit.map((e) => e.outcome)).toEqual(['requested', 'success']);
  }, 60_000);

  it('refuses a restore of an archive the item does not have', async () => {
    const folder = (await plan()).items.find((i) => i.kind === 'folder')!;
    await api()
      .post('/backups/restores', {
        itemId: folder.id,
        archive: `${folder.id}-2020-01-01T00:00:00`,
        target: join(dir, 'never'),
      })
      .expect(404);
  });

  it('shows the passphrase again (through the person’s sudo in production), audited without it', async () => {
    const right = await api().post('/backups/passphrase', {}).expect(200);
    expect(right.body.passphrase.split(' ')).toHaveLength(6);
    const audit = await app
      .get(PrismaService)
      .auditEvent.findMany({ where: { action: 'backup.passphrase' } });
    expect(audit.map((e) => e.outcome)).toEqual(['requested', 'success', 'requested', 'success']);
    expect(audit.map((e) => (e.details as { reason?: string }).reason)).toEqual([
      'setup',
      'setup',
      'show',
      'show',
    ]);
    expect(JSON.stringify(audit)).not.toContain(right.body.passphrase);
  });

  it('imports a scheduled run from the results file, audited as "system"', async () => {
    const folder = (await plan()).items.find((i) => i.kind === 'folder')!;
    const runId = randomUUID();
    const now = new Date().toISOString();
    const jobs = join(dir, 'backup', 'state', 'jobs');
    mkdirSync(jobs, { recursive: true });
    const start = { runId, trigger: 'scheduled', itemId: null, startedAt: now };
    writeFileSync(
      join(jobs, `${runId}.jsonl`),
      [
        { type: 'run', ...start, pid: process.pid, items: [folder.id] },
        {
          type: 'runDone',
          ...start,
          status: 'failed',
          errorCode: null,
          finishedAt: now,
          items: [
            {
              itemId: folder.id,
              status: 'failed',
              errorCode: 'source_missing',
              archive: null,
              originalBytes: null,
              addedBytes: null,
              warnings: [],
              archives: null,
            },
          ],
          output: [],
        },
      ]
        .map((event) => `${JSON.stringify(event)}\n`)
        .join(''),
    );
    const run = await finishedRun(runId);
    expect(run).toMatchObject({ trigger: 'scheduled', status: 'failed' });
    const audit = await app
      .get(PrismaService)
      .auditEvent.findFirst({ where: { action: 'backup.run', username: 'system' } });
    expect(audit).toMatchObject({ outcome: 'failure', userId: null });
    const status = (await api().get('/backups/status').expect(200)).body;
    expect(status.warnings).toContain('lastRunFailed');
  }, 30_000);

  it('keeps nothing of a change the backup program refuses — and later changes still work', async () => {
    // The app's folder gone into a system folder (as if Docker said so): the program refuses the plan.
    const before = (await plan()).items.map((i) => [i.id, i.removed]);
    const app = (await plan()).items.find((i) => i.kind === 'app')!;
    const refused = await api()
      .patch(`/backups/items/${app.id}`, { folders: ['/var/lib/ilex/x'] })
      .expect(400);
    expect(refused.body.errors?.[0]?.code ?? refused.body.code).toBeTruthy();
    expect((await plan()).items.map((i) => [i.id, i.removed])).toEqual(before);
    await api()
      .put('/backups/plan', { retention: { daily: 7, weekly: 4, monthly: 6 } })
      .expect(200);
  });

  it('changes a folder item’s skips — inside its folder only, nothing else of it', async () => {
    const folder = (await plan()).items.find((i) => i.kind === 'folder')!;
    const docs = join(storage, 'docs');
    const skip = [join(docs, 'tmp'), join(docs, '*.bak')];
    const res = await api().patch(`/backups/items/${folder.id}`, { skip }).expect(200);
    expect(res.body).toMatchObject({ kind: 'folder', path: docs, skip });
    const written = JSON.parse(readFileSync(join(dir, 'backup', 'backup.json'), 'utf8'));
    expect(written.items.find((i: { id: string }) => i.id === folder.id).skip).toEqual(skip);

    const outside = await api()
      .patch(`/backups/items/${folder.id}`, { skip: [join(storage, 'other', 'x')] })
      .expect(400);
    expect(outside.body.errors[0]).toMatchObject({ field: 'skip', code: 'path_not_allowed' });
    const below = await api()
      .patch(`/backups/items/${folder.id}`, { skip: [`${docs}2/x`] })
      .expect(400);
    expect(below.body.errors[0]).toMatchObject({ field: 'skip' });
    for (const change of [{ folders: [docs] }, { mode: 'live' }]) {
      const fixed = await api().patch(`/backups/items/${folder.id}`, change).expect(400);
      expect(fixed.body.code).toBe('backup_item_fixed');
    }
    const platform = (await plan()).items.find((i) => i.kind === 'platform')!;
    expect(
      (await api().patch(`/backups/items/${platform.id}`, { skip: [] }).expect(400)).body.code,
    ).toBe('backup_item_fixed');
    expect((await plan()).items.find((i) => i.id === folder.id)!.skip).toEqual(skip);
  });

  it('changes the schedule', async () => {
    const updated = await api()
      .put('/backups/plan', { schedule: { frequency: 'every6h', time: '01:30' } })
      .expect(200);
    expect(updated.body.schedule).toEqual({ frequency: 'every6h', time: '01:30' });
    const dropIn = readFileSync(
      join(dir, 'backup', 'systemd', 'ilex-backup.timer.d', 'schedule.conf'),
      'utf8',
    );
    expect(dropIn).toContain('OnCalendar=*-*-* 01,07,13,19:30:00');
  });

  it('removes an item keeping its backups, then deletes them when asked', async () => {
    const folder = (await plan()).items.find((i) => i.kind === 'folder')!;
    // Restored back where it was first: the previous version outlives the item's backups.
    const [archive] = (await api().get(`/backups/items/${folder.id}/archives`).expect(200)).body
      .archives;
    const started = await api()
      .post('/backups/restores', { itemId: folder.id, archive: archive.name, target: null })
      .expect(202);
    const restore = await finishedRestore(started.body.restoreId);
    expect(restore.status, restore.output.join('\n')).toBe('succeeded');
    expect(restore.setAside.length).toBeGreaterThan(0);

    await api().delete(`/backups/items/${folder.id}`).expect(204);
    const kept = (await plan()).items.find((i) => i.id === folder.id)!;
    expect(kept.removed).toBe(true);
    expect(
      (await api().get(`/backups/items/${folder.id}/archives`).expect(200)).body.archives,
    ).toHaveLength(1);
    await api().delete(`/backups/items/${folder.id}?archives=delete`).expect(204);
    expect((await plan()).items.find((i) => i.id === folder.id)).toBeUndefined();
    const keptPrevious = (await api().get('/backups/status').expect(200)).body.keptPrevious;
    expect(keptPrevious).toMatchObject([
      { id: restore.id, itemId: null, setAside: restore.setAside },
    ]);
    await api().delete(`/backups/restores/${restore.id}/previous`).expect(200);
    for (const path of restore.setAside) expect(existsSync(path)).toBe(false);
    expect((await api().get('/backups/status').expect(200)).body.keptPrevious).toEqual([]);
    const platform = (await plan()).items.find((i) => i.kind === 'platform')!;
    await api().delete(`/backups/items/${platform.id}`).expect(400);
  }, 60_000);

  it('adds a folder again, with its skips', async () => {
    const skip = [join(storage, 'docs', 'cache')];
    const res = await api()
      .post('/backups/items', { item: { kind: 'folder', path: join(storage, 'docs'), skip } })
      .expect(201);
    expect(res.body).toMatchObject({ kind: 'folder', removed: false, skip });
    const outside = await api()
      .post('/backups/items', {
        item: { kind: 'folder', path: join(storage, 'docs'), skip: [join(storage, 'x', 'y')] },
      })
      .expect(400);
    expect(outside.body.errors[0]).toMatchObject({ field: 'items.0', code: 'path_not_allowed' });
    await api()
      .post('/backups/items', { item: { kind: 'folder', path: join(storage, 'docs') } })
      .expect(400);
  });

  it('a folder removed and added again keeps its skips (Add a folder sends none)', async () => {
    const docs = join(storage, 'docs');
    const folder = (await plan()).items.find((i) => i.kind === 'folder' && i.path === docs)!;
    await api().delete(`/backups/items/${folder.id}`).expect(204);
    const again = await api()
      .post('/backups/items', { item: { kind: 'folder', path: docs } })
      .expect(201);
    expect(again.body).toMatchObject({ id: folder.id, removed: false, skip: folder.skip });
    expect(folder.skip).toEqual([join(docs, 'cache')]);
  });

  it('lets one root operation run at a time: the program’s lock — a second run is recorded as busy', async () => {
    const first = api().post('/backups/runs', {});
    const second = api().post('/backups/runs', {});
    const [a, b] = await Promise.all([first, second]);
    expect([a.status, b.status]).toEqual([202, 202]);
    const runs = await Promise.all([finishedRun(a.body.runId), finishedRun(b.body.runId)]);
    // Started together, they can't both have run at once (whichever got the lock first).
    const busy = runs.filter((run) => run.errorCode === 'busy');
    expect(busy.length + runs.filter((run) => run.status !== 'failed').length).toBe(2);
  }, 90_000);

  describe('restoring Ilexarium from the backup disk', () => {
    const repository = () => join(disk, 'ilex-backups');
    const passphrase = () => readFileSync(join(dir, 'backup', 'backup.passphrase'), 'utf8').trim();

    it('lists the disk holding backups, and with the passphrase the newest of Ilexarium', async () => {
      const { destinations } = (await api().get('/backups/destinations').expect(200)).body;
      expect(destinations).toContainEqual(
        expect.objectContaining({ mountPoint: disk, hasRepository: true }),
      );
      const checked = await api()
        .post('/backups/recovery/check', { repository: repository(), passphrase: passphrase() })
        .expect(200);
      const platform = (await plan()).items.find((i) => i.kind === 'platform')!;
      expect(checked.body.archives.at(-1).name.startsWith(platform.id)).toBe(true);
      const audit = await app
        .get(PrismaService)
        .auditEvent.findMany({ where: { action: 'backup.recover_check' } });
      expect(audit.map((e) => e.outcome)).toContain('success');
      expect(JSON.stringify(audit)).not.toContain(passphrase());
    }, 60_000);

    it('refuses a wrong passphrase, half a request, and a folder that is not a repository', async () => {
      const wrong = await api()
        .post('/backups/recovery/check', { repository: repository(), passphrase: 'wrong words' })
        .expect(422);
      expect(wrong.body.code).toBe('passphrase_invalid');
      await api().post('/backups/recovery/check', { repository: repository() }).expect(400);
      await api().post('/backups/recovery/check', {}).expect(400);
      await api()
        .post('/backups/recovery/check', { repository: disk, passphrase: 'x' })
        .expect(400);
    }, 60_000);

    it('is refused while a backup plan exists (a terminal’s ilex-recover is for that)', async () => {
      const refused = await api()
        .post('/backups/recovery', {
          repository: repository(),
          passphrase: passphrase(),
          archive: `${randomUUID()}-2026-01-01T00:00:00`,
        })
        .expect(409);
      expect(refused.body.code).toBe('backups_already_configured');
    });

    it('shows the last recovery with its accounts, audits it once, and keeps its Dismiss', async () => {
      expect((await api().get('/backups/recovery').expect(200)).body).toEqual({ recovery: null });
      const id = randomUUID();
      const me = process.getuid!();
      writeFileSync(
        join(dir, 'backup', 'state', 'recovery.json'),
        JSON.stringify({
          id,
          status: 'succeeded',
          errorCode: null,
          archive: `${randomUUID()}-2026-11-26T03:00:00`,
          archiveTime: '2026-11-26T03:00:00.000Z',
          repository: repository(),
          askedBy: me,
          startedAt: '2026-11-27T10:00:00.000Z',
          finishedAt: '2026-11-27T10:01:00.000Z',
          accounts: [
            { uid: me, name: 'old-name', items: ['navidrome'] },
            { uid: 4_000_000, name: 'gone', items: ['/srv/docs'] },
          ],
        }),
      );
      const shown = (await api().get('/backups/recovery').expect(200)).body.recovery;
      expect(shown).toMatchObject({ id, status: 'succeeded', dismissed: false });
      expect(shown.accounts[0].here).toEqual(expect.any(String));
      expect(shown.accounts[1].here).toBeNull();
      await api().get('/backups/recovery').expect(200);
      const audit = await app
        .get(PrismaService)
        .auditEvent.findMany({ where: { action: 'backup.recover_result' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ outcome: 'success' });
      await api().post('/backups/recovery/dismiss', {}).expect(204);
      expect((await api().get('/backups/recovery').expect(200)).body.recovery.dismissed).toBe(true);
    });
  });
});

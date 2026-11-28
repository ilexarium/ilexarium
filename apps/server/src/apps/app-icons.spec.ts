import { readFileSync } from 'node:fs';
import { APP_ICON_LIMITS, type PublicUser } from '@ilex/shared';
import type { AuditService } from '../audit/audit.service.js';
import type { DockerService } from '../docker/docker.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AppIcons } from './app-icons.js';

const USER = { id: 'u1', username: 'owner' } as PublicUser;
const actor = { user: USER, ip: '127.0.0.1' };
const file = (name: string) => readFileSync(new URL(`../common/testdata/${name}`, import.meta.url));

function setup(containers: unknown[] | 'down' = [{ composeProject: 'music', protected: false }]) {
  const prisma = {
    appIcon: {
      upsert: vi.fn(async () => undefined),
      deleteMany: vi.fn(async () => ({ count: 1 })),
      findMany: vi.fn(async () => [
        { name: 'music', updatedAt: new Date('2026-11-28T12:00:00.000Z') },
      ]),
    },
  };
  const docker = {
    listContainers: async () => {
      if (containers === 'down') throw new Error('ECONNREFUSED');
      return containers;
    },
  };
  const audit = { tryRecord: vi.fn(async () => undefined) };
  const icons = new AppIcons(
    prisma as unknown as PrismaService,
    docker as unknown as DockerService,
    audit as unknown as AuditService,
  );
  return { icons, prisma, audit };
}

const code = (error: unknown) =>
  ((error as { getResponse(): { code: string } }).getResponse?.() ?? {}).code;

describe('AppIcons', () => {
  it.each(['canvas-256.webp', 'canvas-256.png', 'canvas-256.jpg'])(
    'keeps %s, typed by its bytes, and audits the name, the type and the size',
    async (name) => {
      const { icons, prisma, audit } = setup();
      const bytes = file(name);
      const entry = await icons.set('music', bytes, actor);
      const type = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' }[name.split('.')[1]];
      expect(entry.name).toBe('music');
      expect(prisma.appIcon.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { name: 'music' },
          create: expect.objectContaining({ name: 'music', type }),
        }),
      );
      expect(audit.tryRecord).toHaveBeenCalledWith({
        action: 'app.icon',
        outcome: 'success',
        userId: 'u1',
        username: 'owner',
        ip: '127.0.0.1',
        details: { name: 'music', change: 'set', type, bytes: bytes.length },
      });
    },
  );

  it.each([
    ['another size', 'canvas-255x256.webp'],
    ['the profile picture size', 'canvas-600.webp'],
    ['a GIF', 'red-600.gif'],
  ])('refuses %s', async (_what, name) => {
    const { icons, prisma } = setup();
    const error = await icons.set('music', file(name), actor).catch((e: unknown) => e);
    expect(code(error)).toBe('invalid_picture');
    expect(prisma.appIcon.upsert).not.toHaveBeenCalled();
  });

  it('refuses an SVG and anything that only says it is a picture', async () => {
    const { icons } = setup();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>');
    expect(code(await icons.set('music', svg, actor).catch((e: unknown) => e))).toBe(
      'invalid_picture',
    );
  });

  it('refuses more than maxBytes before looking at it', async () => {
    const { icons } = setup();
    const bytes = Buffer.alloc(APP_ICON_LIMITS.maxBytes + 1);
    expect(code(await icons.set('music', bytes, actor).catch((e: unknown) => e))).toBe(
      'picture_too_large',
    );
  });

  it.each([
    ['Docker has no container of it', [{ composeProject: 'other', protected: false }]],
    ['it is the platform', [{ composeProject: 'music', protected: true }]],
  ])('refuses an app when %s', async (_what, containers) => {
    const { icons, prisma } = setup(containers);
    const error = await icons.set('music', file('canvas-256.webp'), actor).catch((e: unknown) => e);
    expect(code(error)).toBe('app_not_in_docker');
    expect(prisma.appIcon.upsert).not.toHaveBeenCalled();
  });

  it('refuses while Docker does not answer', async () => {
    const { icons } = setup('down');
    const error = await icons.set('music', file('canvas-256.webp'), actor).catch((e: unknown) => e);
    expect(code(error)).toBe('docker_unavailable');
  });

  it('removes and audits; nothing there: no error and no entry', async () => {
    const { icons, prisma, audit } = setup();
    await icons.remove('music', actor);
    expect(audit.tryRecord).toHaveBeenCalledWith(
      expect.objectContaining({ details: { name: 'music', change: 'removed' } }),
    );
    prisma.appIcon.deleteMany.mockResolvedValueOnce({ count: 0 });
    audit.tryRecord.mockClear();
    await icons.remove('music', actor);
    expect(audit.tryRecord).not.toHaveBeenCalled();
  });

  it('lists names with their times as ISO text', async () => {
    const { icons } = setup();
    expect(await icons.list()).toEqual([{ name: 'music', updatedAt: '2026-11-28T12:00:00.000Z' }]);
  });
});

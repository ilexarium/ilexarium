import { HttpException } from '@nestjs/common';
import type { PublicUser } from '@ilex/shared';
import type { AuditService } from '../audit/audit.service.js';
import type { AuditEntry } from '../audit/audit.model.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from './settings.service.js';

const ACTOR = { user: { id: 'u1', username: 'anna' } as PublicUser, ip: '127.0.0.1' };

describe('SettingsService', () => {
  let row: { id: number; liveIntervalMs: number } | null;
  let audits: AuditEntry[];
  let auditFails: boolean;
  let saveFails: boolean;
  let service: SettingsService;

  beforeEach(() => {
    row = null;
    audits = [];
    auditFails = false;
    saveFails = false;
    const prisma = {
      appSettings: {
        findUnique: async () => row,
        upsert: async ({ create }: { create: { id: number; liveIntervalMs: number } }) => {
          if (saveFails) throw new Error('database gone');
          row = { ...create };
        },
      },
    };
    const auditService = {
      record: async (entry: AuditEntry) => {
        if (auditFails) throw new Error('audit table gone');
        audits.push(entry);
      },
      tryRecord: async (entry: AuditEntry) => {
        audits.push(entry);
      },
    };
    service = new SettingsService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
    );
  });

  it('uses 2 s without a row', async () => {
    await service.onModuleInit();
    expect(service.liveIntervalMs()).toBe(2_000);
    expect(service.settings()).toEqual({ liveIntervalMs: 2_000 });
  });

  it('loads the stored value', async () => {
    row = { id: 1, liveIntervalMs: 5_000 };
    await service.onModuleInit();
    expect(service.liveIntervalMs()).toBe(5_000);
  });

  it('takes a stored value outside the choices as the default', async () => {
    row = { id: 1, liveIntervalMs: 3 };
    await service.onModuleInit();
    expect(service.liveIntervalMs()).toBe(2_000);
  });

  it('changes, stores and announces it, recorded before and after', async () => {
    await service.onModuleInit();
    const changes = vi.fn();
    service.changes$.subscribe(changes);
    expect(await service.changeLiveInterval(500, ACTOR)).toEqual({ liveIntervalMs: 500 });
    expect(service.liveIntervalMs()).toBe(500);
    expect(row).toEqual({ id: 1, liveIntervalMs: 500 });
    expect(changes).toHaveBeenCalledTimes(1);
    expect(audits.map((a) => [a.action, a.outcome, a.details])).toEqual([
      ['settings.live_interval.update', 'requested', { from: 2_000, to: 500 }],
      ['settings.live_interval.update', 'success', { from: 2_000, to: 500 }],
    ]);
    expect(audits[0]).toMatchObject({ userId: 'u1', username: 'anna', ip: '127.0.0.1' });
  });

  it('makes one change at a time, each recorded with the value it replaced', async () => {
    await service.onModuleInit();
    await Promise.all([
      service.changeLiveInterval(500, ACTOR),
      service.changeLiveInterval(10_000, ACTOR),
    ]);
    expect(audits.filter((a) => a.outcome === 'success').map((a) => a.details)).toEqual([
      { from: 2_000, to: 500 },
      { from: 500, to: 10_000 },
    ]);
    expect(service.liveIntervalMs()).toBe(10_000);
  });

  it('goes on with the next change after a failed one', async () => {
    await service.onModuleInit();
    saveFails = true;
    const failed = service.changeLiveInterval(500, ACTOR).catch(() => 'failed');
    expect(await failed).toBe('failed');
    saveFails = false;
    await expect(service.changeLiveInterval(5_000, ACTOR)).resolves.toEqual({
      liveIntervalMs: 5_000,
    });
  });

  it('announces nothing when the value stays', async () => {
    await service.onModuleInit();
    const changes = vi.fn();
    service.changes$.subscribe(changes);
    await service.changeLiveInterval(2_000, ACTOR);
    expect(changes).not.toHaveBeenCalled();
  });

  it('changes nothing when the audit log can’t be written', async () => {
    await service.onModuleInit();
    const changes = vi.fn();
    service.changes$.subscribe(changes);
    auditFails = true;
    const error = await service.changeLiveInterval(10_000, ACTOR).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(503);
    expect((error as HttpException).getResponse()).toMatchObject({ code: 'audit_unavailable' });
    expect(row).toBeNull();
    expect(service.liveIntervalMs()).toBe(2_000);
    expect(changes).not.toHaveBeenCalled();
  });

  it('keeps the old value and records a failure when saving fails', async () => {
    await service.onModuleInit();
    saveFails = true;
    await expect(service.changeLiveInterval(1_000, ACTOR)).rejects.toThrow('database gone');
    expect(service.liveIntervalMs()).toBe(2_000);
    expect(audits.map((a) => a.outcome)).toEqual(['requested', 'failure']);
  });
});

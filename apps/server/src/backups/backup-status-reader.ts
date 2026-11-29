import { Injectable } from '@nestjs/common';
import type { BackupSchedule, BackupsStatus } from '@ilex/shared';
import { SystemReader } from '../host/system-reader.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BackupChecks } from './backup-checks.js';
import { BackupJobs } from './backup-jobs.js';
import { itemInclude, lastSuccess, runView } from './backup-records.js';
import { BackupRestores } from './backup-restores.js';
import { backupWarnings, nextRunAt } from './backup-status.js';
import { TOPIC_LINES } from '../jobs/jobs.constants.js';

/**
 * The backups' status (the `backups` topic and `GET /backups/status`): warnings, when everything
 * was last backed up, the next run, the running run's live progress, the last results, the latest
 * restore. Its rules are pure functions in `backup-status.ts`.
 */
@Injectable()
export class BackupStatusReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly systemReader: SystemReader,
    private readonly backupChecks: BackupChecks,
    private readonly backupJobs: BackupJobs,
    private readonly backupRestores: BackupRestores,
  ) {}

  async status(): Promise<BackupsStatus> {
    const plan = await this.prisma.backupPlan.findUnique({ where: { id: 1 } });
    const [restore, kept] = await Promise.all([
      this.prisma.backupRestore.findFirst({ orderBy: { startedAt: 'desc' } }),
      this.prisma.backupRestore.findMany({
        where: { setAsideDeletedAt: null, NOT: { setAside: { isEmpty: true } } },
        orderBy: { startedAt: 'asc' },
        omit: { output: true },
      }),
    ]);
    const restoreView = restore ? this.backupRestores.view(restore, TOPIC_LINES) : null;
    // Their output isn't shown: what they set aside is.
    const keptPrevious = kept.map((row) => ({
      ...this.backupRestores.view({ ...row, output: '' }),
      output: [],
    }));
    if (!plan) {
      return {
        configured: false,
        warnings: [],
        lastSuccessAt: null,
        nextRunAt: null,
        running: this.backupJobs.runningRun(),
        lastRun: null,
        items: [],
        restore: restoreView,
        keptPrevious,
        lastCheck: null,
      };
    }
    const [items, lastRun, lastCheck, space, mounted] = await Promise.all([
      this.prisma.backupItem.findMany({ where: { removedAt: null }, include: itemInclude }),
      this.prisma.backupRun.findFirst({
        where: { finishedAt: { not: null } },
        orderBy: { startedAt: 'desc' },
        include: { items: true },
      }),
      this.prisma.backupCheck.findFirst({ orderBy: { finishedAt: 'desc' } }),
      this.systemReader.space(plan.destination),
      this.backupChecks.destinationMounted(plan.destination),
    ]);
    const now = new Date();
    const itemStates = items.map((item) => ({
      item,
      lastSuccess: lastSuccess(item.results),
      last: item.results[0] ?? null,
    }));
    const successes = itemStates.map((s) => s.lastSuccess);
    return {
      configured: true,
      warnings: backupWarnings({
        now,
        planCreatedAt: plan.createdAt,
        items: itemStates.map((s) => ({
          lastSuccessAt: s.lastSuccess,
          lastErrorCode: s.last?.errorCode ?? null,
        })),
        lastRun,
        lastCheck,
        destination: {
          mounted,
          totalBytes: space?.totalBytes ?? 0,
          freeBytes: space?.freeBytes ?? 0,
        },
      }),
      // Everything is backed up as of the item backed up longest ago.
      lastSuccessAt:
        successes.length > 0 && successes.every((s) => s !== null)
          ? new Date(Math.min(...successes.map((s) => s!.getTime()))).toISOString()
          : null,
      nextRunAt: nextRunAt(plan.schedule as BackupSchedule, now).toISOString(),
      running: this.backupJobs.runningRun(),
      lastRun: lastRun ? runView(lastRun) : null,
      items: itemStates.map(({ item, lastSuccess: success, last }) => ({
        id: item.id,
        kind: item.kind,
        project: item.project,
        lastSuccessAt: success?.toISOString() ?? null,
        lastStatus: last?.status ?? null,
      })),
      restore: restoreView,
      keptPrevious,
      lastCheck: lastCheck
        ? {
            at: lastCheck.finishedAt.toISOString(),
            status: lastCheck.status,
            errorCode: lastCheck.errorCode,
          }
        : null,
    };
  }
}

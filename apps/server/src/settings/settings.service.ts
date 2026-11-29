import { HttpException, HttpStatus, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type ApiErrorResponse,
  type AppSettings,
  DEFAULT_LIVE_INTERVAL_MS,
  LIVE_INTERVALS_MS,
  type LiveIntervalMs,
  SETTINGS_ERROR_CODES,
} from '@ilex/shared';
import { type Observable, race, Subject, take, timer } from 'rxjs';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SETTINGS_ROW_ID } from './settings.constants.js';
import type { SettingsActor } from './settings.model.js';

/** A value outside the list (written by hand into the database) counts as the default. */
function toLiveInterval(value: number | undefined): LiveIntervalMs {
  return LIVE_INTERVALS_MS.find((ms) => ms === value) ?? DEFAULT_LIVE_INTERVAL_MS;
}

/**
 * App-wide settings, one row in the database (none: the defaults), kept in memory so the live
 * topics can read them at every tick.
 */
@Injectable()
export class SettingsService implements OnModuleInit {
  private interval: LiveIntervalMs = DEFAULT_LIVE_INTERVAL_MS;
  private readonly changes = new Subject<void>();
  /** One change at a time, so each audit entry's `from` is the value it replaced. */
  private changing: Promise<unknown> = Promise.resolve();
  readonly changes$: Observable<void> = this.changes.asObservable();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    const row = await this.prisma.appSettings.findUnique({ where: { id: SETTINGS_ROW_ID } });
    this.interval = toLiveInterval(row?.liveIntervalMs);
  }

  liveIntervalMs(): LiveIntervalMs {
    return this.interval;
  }

  /** A topic's wait for its next reading, cut short by a change so the new pace starts at once. */
  nextTick(ms: number): Observable<unknown> {
    return race(timer(ms), this.changes$.pipe(take(1)));
  }

  settings(): AppSettings {
    return { liveIntervalMs: this.interval };
  }

  /** Recorded first: no record, no change. Applies at once, without a restart. */
  changeLiveInterval(to: LiveIntervalMs, actor: SettingsActor): Promise<AppSettings> {
    const change = this.changing.then(() => this.applyLiveInterval(to, actor));
    this.changing = change.catch(() => undefined);
    return change;
  }

  private async applyLiveInterval(
    to: LiveIntervalMs,
    { user, ip }: SettingsActor,
  ): Promise<AppSettings> {
    const entry = {
      action: 'settings.live_interval.update' as const,
      userId: user.id,
      username: user.username,
      ip,
      details: { from: this.interval, to },
    };
    try {
      await this.auditService.record({ ...entry, outcome: 'requested' });
    } catch {
      const body: ApiErrorResponse = {
        message: 'The setting could not be changed',
        code: SETTINGS_ERROR_CODES.auditUnavailable,
      };
      throw new HttpException(body, HttpStatus.SERVICE_UNAVAILABLE);
    }
    try {
      await this.prisma.appSettings.upsert({
        where: { id: SETTINGS_ROW_ID },
        create: { id: SETTINGS_ROW_ID, liveIntervalMs: to },
        update: { liveIntervalMs: to },
      });
    } catch (error) {
      await this.auditService.tryRecord({ ...entry, outcome: 'failure' });
      throw error;
    }
    const changed = this.interval !== to;
    this.interval = to;
    await this.auditService.tryRecord({ ...entry, outcome: 'success' });
    if (changed) this.changes.next();
    return this.settings();
  }
}

import { DEFAULT_LIVE_INTERVAL_MS, type LiveIntervalMs } from '@ilex/shared';
import { type Observable, race, Subject, take, timer } from 'rxjs';
import type { SettingsService } from './settings.service.js';

/** The settings the live topics read, changed by the test. */
export class FakeSettings {
  private interval: LiveIntervalMs = DEFAULT_LIVE_INTERVAL_MS;
  private readonly changes = new Subject<void>();
  readonly changes$ = this.changes.asObservable();

  liveIntervalMs(): LiveIntervalMs {
    return this.interval;
  }

  nextTick(ms: number): Observable<unknown> {
    return race(timer(ms), this.changes$.pipe(take(1)));
  }

  set(ms: LiveIntervalMs): void {
    this.interval = ms;
    this.changes.next();
  }

  get asService(): SettingsService {
    return this as unknown as SettingsService;
  }
}

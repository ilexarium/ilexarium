import { inject, Service } from '@angular/core';
import type { AppSettings, LiveIntervalMs } from '@ilex/shared';
import type { Observable } from 'rxjs';
import { SettingsApi } from '../settings-api';

/** Settings → General's reads and changes, for its store. Stateless: every method an Observable. */
@Service()
export class SettingsService {
  private readonly settingsApi = inject(SettingsApi);

  settings(): Observable<AppSettings> {
    return this.settingsApi.settings();
  }

  /** Applies at once on the server: the live topics follow it without a restart. */
  changeLiveInterval(liveIntervalMs: LiveIntervalMs): Observable<AppSettings> {
    return this.settingsApi.changeLiveInterval({ liveIntervalMs });
  }
}

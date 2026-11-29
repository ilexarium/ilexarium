import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import type { AppSettings, LiveIntervalUpdate } from '@ilex/shared';
import type { Observable } from 'rxjs';

/** The server's app-wide settings. */
@Service()
export class SettingsApi {
  private readonly http = inject(HttpClient);

  settings(): Observable<AppSettings> {
    return this.http.get<AppSettings>('/api/settings');
  }

  changeLiveInterval(update: LiveIntervalUpdate): Observable<AppSettings> {
    return this.http.put<AppSettings>('/api/settings/live-interval', update);
  }
}

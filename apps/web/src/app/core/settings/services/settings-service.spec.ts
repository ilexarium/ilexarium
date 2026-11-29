import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import { SettingsApi } from '../settings-api';
import { SettingsService } from './settings-service';

function setup() {
  const settingsApi = {
    settings: vi.fn(() => of({ liveIntervalMs: 2000 })),
    changeLiveInterval: vi.fn(() => of({ liveIntervalMs: 500 })),
  };
  TestBed.configureTestingModule({ providers: [{ provide: SettingsApi, useValue: settingsApi }] });
  return { service: TestBed.inject(SettingsService), settingsApi };
}

describe('SettingsService', () => {
  it('reads the settings', async () => {
    const { service } = setup();
    await expect(firstValueFrom(service.settings())).resolves.toEqual({ liveIntervalMs: 2000 });
  });

  it('sends a new live interval and gives back the saved settings', async () => {
    const { service, settingsApi } = setup();
    await expect(firstValueFrom(service.changeLiveInterval(500))).resolves.toEqual({
      liveIntervalMs: 500,
    });
    expect(settingsApi.changeLiveInterval).toHaveBeenCalledWith({ liveIntervalMs: 500 });
  });
});

import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { toast } from '@spartan-ng/brain/sonner';
import { of, throwError } from 'rxjs';
import { SettingsService } from '../../../core/settings/services/settings-service';
import { GeneralPageStore } from './general-page-store';

function setup(load = () => of({ liveIntervalMs: 5000 })) {
  const settingsService = {
    settings: vi.fn(load),
    changeLiveInterval: vi.fn((liveIntervalMs: number) => of({ liveIntervalMs })),
  };
  TestBed.configureTestingModule({
    providers: [GeneralPageStore, { provide: SettingsService, useValue: settingsService }],
  });
  return { store: TestBed.inject(GeneralPageStore), settingsService };
}

describe('GeneralPageStore', () => {
  afterEach(() => vi.restoreAllMocks());

  it('loads the settings when it starts', () => {
    const { store } = setup();
    expect(store.settings()).toEqual({ liveIntervalMs: 5000 });
    expect(store.failed()).toBe(false);
  });

  it('says when loading failed', () => {
    const { store } = setup(() => throwError(() => new HttpErrorResponse({ status: 500 })));
    expect(store.settings()).toBeNull();
    expect(store.failed()).toBe(true);
  });

  it('saves, keeps the answer and says so', async () => {
    const success = vi.spyOn(toast, 'success');
    const { store, settingsService } = setup();
    await store.saveLiveInterval(1000);
    expect(settingsService.changeLiveInterval).toHaveBeenCalledWith(1000);
    expect(store.settings()).toEqual({ liveIntervalMs: 1000 });
    expect(success).toHaveBeenCalledOnce();
  });

  it('rejects with the server’s error and keeps the saved value', async () => {
    const success = vi.spyOn(toast, 'success');
    const { store, settingsService } = setup();
    const refusal = new HttpErrorResponse({ status: 503, error: { code: 'audit_unavailable' } });
    settingsService.changeLiveInterval.mockReturnValue(throwError(() => refusal));
    await expect(store.saveLiveInterval(500)).rejects.toBe(refusal);
    expect(store.settings()).toEqual({ liveIntervalMs: 5000 });
    expect(success).not.toHaveBeenCalled();
  });
});

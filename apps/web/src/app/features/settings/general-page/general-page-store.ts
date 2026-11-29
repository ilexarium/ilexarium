import { inject } from '@angular/core';
import { patchState, signalStore, withHooks, withMethods, withState } from '@ngrx/signals';
import type { AppSettings, LiveIntervalMs } from '@ilex/shared';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { toast } from '@spartan-ng/brain/sonner';
import { catchError, EMPTY, exhaustMap, firstValueFrom, pipe, tap } from 'rxjs';
import { Translator } from '../../../core/i18n/translator';
import { SettingsService } from '../../../core/settings/services/settings-service';

interface GeneralPageState {
  /** Null until loaded. */
  settings: AppSettings | null;
  failed: boolean;
}

/** Settings → General's data, provided by the page and gone with it: the app-wide settings. */
export const GeneralPageStore = signalStore(
  withState<GeneralPageState>({ settings: null, failed: false }),
  withMethods(
    (store, settingsService = inject(SettingsService), translator = inject(Translator)) => ({
      load: rxMethod<void>(
        pipe(
          exhaustMap(() =>
            settingsService.settings().pipe(
              tap((settings) => patchState(store, { settings, failed: false })),
              catchError(() => {
                patchState(store, { failed: true });
                return EMPTY;
              }),
            ),
          ),
        ),
      ),

      /** Saves the live interval and says so; rejects with the server's error (for the form). */
      async saveLiveInterval(liveIntervalMs: LiveIntervalMs): Promise<void> {
        const settings = await firstValueFrom(settingsService.changeLiveInterval(liveIntervalMs));
        patchState(store, { settings });
        toast.success(translator.t('settings.general.saved'));
      },
    }),
  ),
  withHooks({
    onInit: (store) => store.load(),
  }),
);

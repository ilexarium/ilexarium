import { inject } from '@angular/core';
import { patchState, signalStore, withHooks, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { toast } from '@spartan-ng/brain/sonner';
import { catchError, concatMap, defer, EMPTY, exhaustMap, finalize, pipe, tap } from 'rxjs';
import { AppsStore } from '../../../core/apps/apps-store';
import { AppActionsService } from '../../../core/apps/services/app-actions-service';
import { Translator } from '../../../core/i18n/translator';
import { apiErrorText } from '../../../shared/forms/submission-errors';
import { SOURCE_MAX_BYTES } from '../../../shared/picture/picture.constants';
import type { PictureProblem } from '../../../shared/picture/picture.model';
import { APP_ICON_ENCODER } from './app-icon-encoder';

interface AppIconState {
  /** The chosen picture, drawn and shown, not saved yet; `url` is an object URL. */
  chosen: { icon: Blob; url: string } | null;
  problem: PictureProblem | null;
  /** A chosen file is being drawn. */
  preparing: boolean;
  /** Saving or removing. */
  saving: boolean;
  /** Counts the changes saved: the dialog closes on each. */
  saved: number;
  /** Counts the dialog's openings: an answer for an earlier one leaves this one as it is. */
  opened: number;
}

const initialState: AppIconState = {
  chosen: null,
  problem: null,
  preparing: false,
  saving: false,
  saved: 0,
  opened: 0,
};

/**
 * The icon dialog's data, provided by the dialog and gone with it: the picture chosen (drawn at
 * 256×256 in the browser, shown, sent only on save), saving and going back to the default icon.
 * What's saved goes to `AppsStore`, so the page, the list and the dashboard show it.
 */
export const AppIconStore = signalStore(
  withState<AppIconState>(initialState),
  withMethods((store) => ({
    _forgetChosen(): void {
      const chosen = store.chosen();
      if (chosen) URL.revokeObjectURL(chosen.url);
    },
  })),
  withMethods(
    (
      store,
      appsStore = inject(AppsStore),
      appActionsService = inject(AppActionsService),
      appIconEncoder = inject(APP_ICON_ENCODER),
      translator = inject(Translator),
    ) => {
      const failed = (error: unknown) => {
        const [key, params] = apiErrorText(error);
        toast.error(translator.t(key, params));
        return EMPTY;
      };
      return {
        /** The dialog opens again: nothing chosen (a save still under way stays shown). */
        reset(): void {
          store._forgetChosen();
          patchState(store, {
            ...initialState,
            saving: store.saving(),
            saved: store.saved(),
            opened: store.opened() + 1,
          });
        },
        /** Drawn here in the browser (no request); each in turn, the last chosen shown. */
        choose: rxMethod<File>(
          pipe(
            concatMap((file) => {
              if (file.size > SOURCE_MAX_BYTES) {
                patchState(store, { problem: 'tooLarge' });
                return EMPTY;
              }
              patchState(store, { preparing: true, problem: null });
              return defer(() => appIconEncoder(file)).pipe(
                tap((icon) => {
                  store._forgetChosen();
                  patchState(store, { chosen: { icon, url: URL.createObjectURL(icon) } });
                }),
                catchError(() => {
                  patchState(store, { problem: 'unreadable' });
                  return EMPTY;
                }),
                finalize(() => patchState(store, { preparing: false })),
              );
            }),
          ),
        ),
        save: rxMethod<string>(
          pipe(
            exhaustMap((name) => {
              const chosen = store.chosen();
              if (!chosen) return EMPTY;
              const opened = store.opened();
              patchState(store, { saving: true });
              return appActionsService.setIcon(name, chosen.icon).pipe(
                tap((icon) => {
                  appsStore.iconSaved(icon);
                  toast.success(translator.t('apps.icon.saved'));
                  if (store.opened() !== opened) return;
                  store._forgetChosen();
                  patchState(store, { chosen: null, saved: store.saved() + 1 });
                }),
                catchError(failed),
                finalize(() => patchState(store, { saving: false })),
              );
            }),
          ),
        ),
        /** Back to the template's icon, or the box. */
        useDefault: rxMethod<string>(
          pipe(
            exhaustMap((name) => {
              const opened = store.opened();
              patchState(store, { saving: true });
              return appActionsService.removeIcon(name).pipe(
                tap(() => {
                  appsStore.iconRemoved(name);
                  toast.success(translator.t('apps.icon.removed'));
                  if (store.opened() === opened) patchState(store, { saved: store.saved() + 1 });
                }),
                catchError(failed),
                finalize(() => patchState(store, { saving: false })),
              );
            }),
          ),
        ),
      };
    },
  ),
  withHooks((store) => ({
    onDestroy() {
      store._forgetChosen();
    },
  })),
);

import { computed, effect, inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import {
  type AppIconEntry,
  appIconPath,
  type AppSummary,
  appsFromContainers,
  catalogIconPath,
  type TemplateSummary,
} from '@ilex/shared';
import { catchError, EMPTY, exhaustMap, pipe, tap } from 'rxjs';
import { AuthStore } from '../auth/auth-store';
import { MonitoringStore } from '../monitoring/monitoring-store';
import { AppsApi } from './apps-api';
import { AppActionsService } from './services/app-actions-service';

interface AppsState {
  /** Null until loaded (once a session). */
  templates: TemplateSummary[] | null;
  /** The apps with an icon of their own; null until loaded (once a session). */
  icons: AppIconEntry[] | null;
}

const initialState: AppsState = { templates: null, icons: null };

/**
 * The apps Docker knows, live from the `containers` topic (whoever follows it — the dashboard,
 * the Apps page), with what the templates add (the "Open" port). Global, so the list is there at
 * once when coming back to a page; reset on sign-out.
 */
export const AppsStore = signalStore(
  { providedIn: 'root' },
  withState<AppsState>(initialState),
  withComputed((store, monitoringStore = inject(MonitoringStore)) => ({
    /** Null until the containers' first snapshot. */
    apps: computed<AppSummary[] | null>(() => {
      const snapshot = monitoringStore.containers();
      if (!snapshot) return null;
      if (!snapshot.dockerAvailable) return [];
      const pages = new Map(
        (store.templates() ?? []).map((t) => [
          t.id,
          t.webPort === null ? null : { port: t.webPort, path: t.webPath },
        ]),
      );
      return appsFromContainers(snapshot.containers, (id) => pages.get(id) ?? null);
    }),
    dockerAvailable: computed(() => monitoringStore.containers()?.dockerAvailable ?? true),
    templatesById: computed(() => new Map((store.templates() ?? []).map((t) => [t.id, t]))),
    /** An own icon's address by app, versioned so the browser may keep it. */
    _iconUrls: computed(
      () =>
        new Map(
          (store.icons() ?? []).map(({ name, updatedAt }) => [
            name,
            `${appIconPath(name)}?v=${new Date(updatedAt).getTime()}`,
          ]),
        ),
    ),
  })),
  withMethods(
    (store, appsApi = inject(AppsApi), appActionsService = inject(AppActionsService)) => ({
      /** Its own icon, else its template's (one the catalog has), else null: the box. */
      appIconUrl(app: Pick<AppSummary, 'name' | 'template'>): string | null {
        const own = store._iconUrls().get(app.name);
        if (own) return own;
        const id = app.template?.id;
        return id && store.templatesById().has(id) ? catalogIconPath(id) : null;
      },
      hasOwnIcon(name: string): boolean {
        return store._iconUrls().has(name);
      },
      iconSaved(icon: AppIconEntry): void {
        const others = (store.icons() ?? []).filter((entry) => entry.name !== icon.name);
        patchState(store, { icons: [...others, icon] });
      },
      iconRemoved(name: string): void {
        patchState(store, { icons: (store.icons() ?? []).filter((entry) => entry.name !== name) });
      },
      /** At sign-in, and again when an app page or the list opens (another user may have changed one). */
      loadIcons: rxMethod<void>(
        pipe(
          exhaustMap(() =>
            appActionsService.icons().pipe(
              tap(({ icons }) => patchState(store, { icons })),
              catchError(() => EMPTY),
            ),
          ),
        ),
      ),
      loadTemplates: rxMethod<void>(
        pipe(
          exhaustMap(() =>
            appsApi.templates().pipe(
              tap((templates) => patchState(store, { templates })),
              catchError(() => EMPTY),
            ),
          ),
        ),
      ),
    }),
  ),
  withHooks((store, authStore = inject(AuthStore)) => ({
    onInit() {
      effect(() => {
        if (!authStore.isAuthenticated()) {
          patchState(store, initialState);
          return;
        }
        if (store.templates() === null) store.loadTemplates();
        if (store.icons() === null) store.loadIcons();
      });
    },
  })),
);

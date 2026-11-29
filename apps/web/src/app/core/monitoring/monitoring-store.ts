import { effect, inject } from '@angular/core';
import { patchState, signalStore, withHooks, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import {
  type ContainerHistoryPoint,
  type ContainersSnapshot,
  type ContainersUpdate,
  HISTORY_WINDOW_MS,
  type HostInfo,
  type SystemSnapshot,
  type SystemUpdate,
  toContainerHistoryPoint,
  toSystemHistoryPoint,
} from '@ilex/shared';
import { catchError, EMPTY, filter, pipe, switchMap, tap } from 'rxjs';
import { AuthStore } from '../auth/auth-store';
import { RealtimeService } from '../realtime/realtime-service';
import { MonitoringApi } from './monitoring-api';

interface MonitoringState {
  /** Null until the first snapshot. */
  system: SystemSnapshot | null;
  containers: ContainersSnapshot | null;
  host: HostInfo | null;
}

const initialState: MonitoringState = { system: null, containers: null, host: null };

/** An update after a snapshot: the latest values, plus one chart point; old points drop out. */
export function applySystemUpdate(state: SystemSnapshot, update: SystemUpdate): SystemSnapshot {
  const point = toSystemHistoryPoint(update.sample);
  const cutoff = point.at - HISTORY_WINDOW_MS;
  return {
    ...state,
    ...update,
    history: [...state.history.filter((p) => p.at >= cutoff && p.at < point.at), point],
  };
}

/**
 * The latest list, plus a chart point for each container with a new stats frame. History is kept
 * for containers still listed (stopped ones too) and dropped for removed ones. Docker becoming
 * unreachable clears everything; becoming reachable again starts from the update.
 */
export function applyContainersUpdate(
  state: ContainersSnapshot,
  update: ContainersUpdate,
): ContainersSnapshot {
  if (!update.dockerAvailable) return { dockerAvailable: false };
  const previous = state.dockerAvailable ? state.history : {};
  const history: Record<string, ContainerHistoryPoint[]> = {};
  for (const container of update.containers) {
    const points = previous[container.id] ?? [];
    const last = points.at(-1);
    if (container.stats && (!last || container.stats.at > last.at)) {
      const point = toContainerHistoryPoint(container.stats);
      const cutoff = point.at - HISTORY_WINDOW_MS;
      history[container.id] = [...points.filter((p) => p.at >= cutoff), point];
    } else if (points.length > 0) {
      history[container.id] = points;
    }
  }
  return { dockerAvailable: true, containers: update.containers, history };
}

/**
 * Global and followed for the whole session, not per page: a page opened (or opened again) shows
 * the current values and full lines at once. A tab hidden for a while unsubscribes from every
 * topic, these included (`RealtimeService`).
 */
export const MonitoringStore = signalStore(
  { providedIn: 'root' },
  withState<MonitoringState>(initialState),
  withMethods(
    (
      store,
      realtimeService = inject(RealtimeService),
      monitoringApi = inject(MonitoringApi),
      authStore = inject(AuthStore),
    ) => ({
      /**
       * Once per sign-in (the top bar's kernel); a failure leaves it out until the next one. A
       * call while one is asked for (signed in again meanwhile) asks again.
       */
      loadHost: rxMethod<void>(
        pipe(
          filter(() => !store.host()),
          switchMap(() =>
            monitoringApi.host().pipe(
              // Signed out while it was asked for: nothing of it stays.
              tap((host) => {
                if (authStore.isAuthenticated()) patchState(store, { host });
              }),
              catchError(() => EMPTY),
            ),
          ),
        ),
      ),

      /** Both topics until the returned function is called; the shell watches for the session. */
      watch(): () => void {
        const stops = [watchSystem(), watchContainers()];
        return () => {
          for (const stop of stops) stop();
        };

        function watchSystem(): () => void {
          return realtimeService.subscribe('system', (message) => {
            if (message.event === 'system:snapshot') {
              patchState(store, { system: message.data });
            } else if (message.event === 'system:update') {
              const system = store.system();
              if (system) patchState(store, { system: applySystemUpdate(system, message.data) });
            }
          });
        }

        function watchContainers(): () => void {
          return realtimeService.subscribe('containers', (message) => {
            if (message.event === 'containers:snapshot') {
              patchState(store, { containers: message.data });
            } else if (message.event === 'containers:update') {
              const containers = store.containers();
              if (containers) {
                patchState(store, {
                  containers: applyContainersUpdate(containers, message.data),
                });
              }
            }
          });
        }
      },
    }),
  ),
  withHooks((store, authStore = inject(AuthStore)) => ({
    onInit() {
      effect(() => {
        if (!authStore.isAuthenticated()) patchState(store, initialState);
      });
    },
  })),
);

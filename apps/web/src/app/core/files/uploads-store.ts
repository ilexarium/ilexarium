import { computed, effect, inject } from '@angular/core';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { FILES_ERROR_CODES } from '@ilex/shared';
import { toast } from '@spartan-ng/brain/sonner';
import {
  catchError,
  concat,
  concatMap,
  EMPTY,
  from,
  ignoreElements,
  map,
  type Observable,
  pipe,
  Subject,
  takeUntil,
  tap,
} from 'rxjs';
import { Formatter } from '../../shared/format/formatter';
import { apiErrorCode, apiErrorText } from '../../shared/forms/submission-errors';
import { AuthStore } from '../auth/auth-store';
import { Translator } from '../i18n/translator';
import { LinuxSessionStore } from '../linux/linux-session-store';
import { joinPath } from './files-paths';
import type { FilesUpload, FolderUpload, Upload, UploadClash, UploadRequest } from './files.model';
import { FilesService } from './services/files-service';

interface UploadsState {
  uploads: Upload[];
  /** Names taken where they went: one question for all of them. */
  clashes: UploadClash[];
}

const initialState: UploadsState = { uploads: [], clashes: [] };

/** A batch with its rows: a row per plain file, one for a folder. */
type QueuedFiles = FilesUpload & { queued: { file: File; id: number }[] };
type QueuedFolder = FolderUpload & { id: number };
type QueuedBatch = QueuedFiles | QueuedFolder;

let nextUpload = 0;

/** `photos/2024/a.jpg` → `['photos/2024', 'a.jpg']`; a plain name has no folder. */
function splitPath(path: string): [string, string] {
  const at = path.lastIndexOf('/');
  return at < 0 ? ['', path] : [path.slice(0, at), path.slice(at + 1)];
}

/**
 * Uploads for the whole signed-in session, so they keep going when the person leaves Files.
 * They're the Linux account's: when its session ends or another account signs in, running
 * uploads end and the list and the questions go — as at the app's sign-out.
 */
export const UploadsStore = signalStore(
  { providedIn: 'root' },
  withState<UploadsState>(initialState),
  withProps(() => ({ _finished: new Subject<string>(), _reset: new Subject<void>() })),
  withProps((store) => ({
    /** The folder of each batch that put something there (Files reloads it, or one inside). */
    finished$: store._finished.asObservable(),
  })),
  withComputed((store) => ({
    running: computed(() =>
      store.uploads().some((u) => u.state === 'waiting' || u.state === 'uploading'),
    ),
    position: computed(() => {
      const uploads = store.uploads();
      const finished = uploads.filter((u) => u.state === 'done' || u.state === 'failed').length;
      return { current: Math.min(finished + 1, uploads.length), total: uploads.length };
    }),
  })),
  withMethods((store) => ({
    _set(id: number, change: Partial<Upload>): void {
      patchState(store, {
        uploads: store.uploads().map((u) => (u.id === id ? { ...u, ...change } : u)),
      });
    },

    _remove(id: number): void {
      patchState(store, { uploads: store.uploads().filter((u) => u.id !== id) });
    },

    _listed(id: number): boolean {
      return store.uploads().some((u) => u.id === id);
    },

    reset(): void {
      // The list first: the next batch, started as the running one ends, finds its files gone.
      patchState(store, initialState);
      store._reset.next();
    },
  })),
  withMethods(
    (
      store,
      linuxSessionStore = inject(LinuxSessionStore),
      translator = inject(Translator),
      formatter = inject(Formatter),
    ) => ({
      /** A Linux session that ended: the rest would be refused too, so the uploads end here. */
      _endedSession(error: unknown): boolean {
        if (apiErrorCode(error) !== FILES_ERROR_CODES.linuxSessionRequired) return false;
        linuxSessionStore.ended();
        store.reset();
        return true;
      },

      _batchEnded(folder: string, landed: boolean, taken: UploadClash[], unreadable = 0): void {
        if (landed) store._finished.next(folder);
        if (taken.length) patchState(store, { clashes: [...store.clashes(), ...taken] });
        if (unreadable)
          toast.warning(
            translator.plural('uploads.unreadable', unreadable, {
              number: formatter.decimal(unreadable, 0),
            }),
          );
      },
    }),
  ),
  withMethods(
    (
      store,
      filesService = inject(FilesService),
      translator = inject(Translator),
      formatter = inject(Formatter),
    ) => ({
      _uploadFiles({
        folder,
        replace,
        root = false,
        unreadable,
        queued,
      }: QueuedFiles): Observable<never> {
        const taken: UploadClash[] = [];
        let landed = false;
        return from(queued).pipe(
          concatMap(({ file, id }) => {
            // Gone from the list: reset before its turn.
            if (!store._listed(id)) return EMPTY;
            store._set(id, { state: 'uploading' });
            return filesService.upload(folder, file, replace, root).pipe(
              tap({
                next: (progress) => store._set(id, { progress }),
                complete: () => {
                  landed = true;
                  store._set(id, { progress: 1, state: 'done' });
                },
              }),
              catchError((error: unknown) => {
                if (apiErrorCode(error) === FILES_ERROR_CODES.exists && !replace) {
                  store._remove(id);
                  taken.push({ folder, path: file.name, file, root });
                  return EMPTY;
                }
                store._set(id, { state: 'failed' });
                toast.error(translator.t('uploads.failedToast', { name: file.name }), {
                  description: translator.t(...apiErrorText(error)),
                });
                store._endedSession(error);
                return EMPTY;
              }),
            );
          }),
          ignoreElements(),
          tap({ complete: () => store._batchEnded(folder, landed, taken, unreadable) }),
        );
      },

      /**
       * Its folders first, parents before children — one already there is merged into; then its
       * files into them, one after another. A folder that couldn't be made fails what's under it.
       */
      _uploadFolder({
        folder,
        replace,
        root = false,
        unreadable,
        tree,
        id,
      }: QueuedFolder): Observable<never> {
        if (!store._listed(id)) return EMPTY;
        store._set(id, { state: 'uploading' });
        const taken: UploadClash[] = [];
        const failedFolders: string[] = [];
        const failed: string[] = [];
        let firstError: unknown = null;
        let landed = false;
        let done = 0;
        let total = tree.files.length;
        let totalBytes = tree.files.reduce((sum, { file }) => sum + file.size, 0);
        let doneBytes = 0;
        const insideFailed = (path: string) => failedFolders.some((f) => path.startsWith(`${f}/`));
        const show = (current = 0) =>
          store._set(id, {
            files: { done, total, failed: [...failed] },
            progress: totalBytes
              ? Math.min((doneBytes + current) / totalBytes, 1)
              : total
                ? (done + failed.length) / total
                : 0,
          });
        const fail = (path: string, error: unknown) => {
          failed.push(path);
          firstError ??= error;
        };
        /** The rest would be refused too: one toast, and the uploads end here. */
        const endedSession = (error: unknown) => {
          if (apiErrorCode(error) !== FILES_ERROR_CODES.linuxSessionRequired) return false;
          toast.error(translator.t('uploads.failedToast', { name: tree.name }), {
            description: translator.t(...apiErrorText(error)),
          });
          return store._endedSession(error);
        };

        const folders = from(tree.folders).pipe(
          concatMap((path) => {
            if (insideFailed(path)) {
              failedFolders.push(path);
              return EMPTY;
            }
            const [parent, name] = splitPath(path);
            return filesService.newFolder(joinPath(folder, parent), name, root).pipe(
              tap({ complete: () => (landed = true) }),
              catchError((error: unknown) => {
                if (apiErrorCode(error) === FILES_ERROR_CODES.exists) return EMPTY;
                if (endedSession(error)) return EMPTY;
                failedFolders.push(path);
                fail(path, error);
                show();
                return EMPTY;
              }),
            );
          }),
        );

        const files = from(tree.files).pipe(
          concatMap(({ file, path }) => {
            if (insideFailed(path)) {
              failed.push(path);
              doneBytes += file.size;
              show();
              return EMPTY;
            }
            return filesService
              .upload(joinPath(folder, splitPath(path)[0]), file, replace, root)
              .pipe(
                tap({
                  next: (progress) => show(progress * file.size),
                  complete: () => {
                    landed = true;
                    done++;
                    doneBytes += file.size;
                    show();
                  },
                }),
                catchError((error: unknown) => {
                  if (apiErrorCode(error) === FILES_ERROR_CODES.exists && !replace) {
                    taken.push({ folder, path, file, root, tree: tree.name });
                    total--;
                    totalBytes -= file.size;
                    show();
                    return EMPTY;
                  }
                  if (endedSession(error)) return EMPTY;
                  fail(path, error);
                  doneBytes += file.size;
                  show();
                  return EMPTY;
                }),
              );
          }),
        );

        return concat(folders, files).pipe(
          ignoreElements(),
          tap({
            complete: () => {
              if (tree.files.length && !total && !failed.length) store._remove(id);
              else
                store._set(id, {
                  progress: 1,
                  state: failed.length && !landed ? 'failed' : 'done',
                });
              if (failed.length)
                toast.error(
                  translator.plural('uploads.folderFailedToast', failed.length, {
                    name: tree.name,
                    number: formatter.decimal(failed.length, 0),
                  }),
                  { description: translator.t(...apiErrorText(firstError)) },
                );
              store._batchEnded(folder, landed, taken, unreadable);
            },
          }),
        );
      },
    }),
  ),
  withMethods((store) => ({
    /** Batch after batch, file after file; a batch's rows are listed as waiting at once. */
    upload: rxMethod<UploadRequest>(
      pipe(
        map((request): QueuedBatch => {
          if ('tree' in request) {
            const id = nextUpload++;
            const total = request.tree.files.length;
            patchState(store, {
              uploads: [
                ...store.uploads(),
                {
                  id,
                  name: request.tree.name,
                  progress: 0,
                  state: 'waiting',
                  files: { done: 0, total, failed: [] },
                },
              ],
            });
            return { ...request, id };
          }
          const queued = request.files.map((file) => ({ file, id: nextUpload++ }));
          patchState(store, {
            uploads: [
              ...store.uploads(),
              ...queued.map(({ file, id }) => ({
                id,
                name: file.name,
                progress: 0,
                state: 'waiting' as const,
              })),
            ],
          });
          return { ...request, queued };
        }),
        concatMap((batch) =>
          ('tree' in batch ? store._uploadFolder(batch) : store._uploadFiles(batch)).pipe(
            takeUntil(store._reset),
          ),
        ),
      ),
    ),

    /** Not while a file is still on its way. */
    clear(): void {
      if (!store.running()) patchState(store, { uploads: [] });
    },
  })),
  withMethods((store) => ({
    answerClashes(replace: boolean): void {
      const clashes = store.clashes();
      patchState(store, { clashes: [] });
      if (!replace) return;
      // Each into the folder it was asked about, as whoever it was going to be written by; a
      // folder upload's as one row again, each file into its subfolder.
      const batches = new Map<string, UploadClash[]>();
      for (const clash of clashes) {
        const key = JSON.stringify([clash.root, clash.folder, clash.tree ?? null]);
        batches.set(key, [...(batches.get(key) ?? []), clash]);
      }
      for (const batch of batches.values()) {
        const { folder, root, tree } = batch[0];
        if (tree)
          store.upload({
            folder,
            replace: true,
            root,
            tree: {
              name: tree,
              folders: [],
              files: batch.map(({ file, path }) => ({ file, path })),
            },
          });
        else store.upload({ folder, files: batch.map((c) => c.file), replace: true, root });
      }
    },
  })),
  withHooks(
    (store, authStore = inject(AuthStore), linuxSessionStore = inject(LinuxSessionStore)) => ({
      onInit() {
        effect(() => {
          if (!authStore.isAuthenticated()) store.reset();
        });
        let account: string | null = null;
        effect(() => {
          const session = linuxSessionStore.session();
          const now = session ? `${session.username}:${session.home}` : null;
          if (account !== null && now !== account) store.reset();
          account = now;
        });
      },
    }),
  ),
);

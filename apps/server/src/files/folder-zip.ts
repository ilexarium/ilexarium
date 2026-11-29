import { FILES_ERROR_CODES } from '@ilex/shared';
import { posix } from 'node:path';
import type { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import type { Stats } from 'ssh2';
import { ZipFile } from 'yazl';
import type { Sftp } from '../linux-sessions/sftp.js';
import { linuxError } from '../linux-sessions/linux-session-errors.js';
import { filesCode } from './files-errors.js';
import { S_IFDIR, S_IFLNK, S_IFMT, S_IFREG } from './files.constants.js';
import {
  KERNEL_VIEWS,
  ROOT_FOLDER_NAME,
  SKIPPED_LIST_NAME,
  SKIPPED_MAX_LINES,
  STORED_EXTENSIONS,
  ZIP64_FROM_BYTES,
  ZIP_MAX_ENTRIES,
} from './folder-zip.constants.js';

type SkipReason =
  'permission denied' | 'gone' | 'special file' | 'kernel view' | 'backslash in its name';

interface Skipped {
  path: string;
  reason: SkipReason;
}

const inside = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

export const isKernelView = (path: string) => KERNEL_VIEWS.some((root) => inside(path, root));

/**
 * The folder's name at the top of the zip: a backslash would be read as a separator, and yazl
 * refuses what looks like a Windows drive (`C:`); never the skipped list's name beside it.
 */
export function zipTopName(folder: string): string {
  const name = (posix.basename(folder) || ROOT_FOLDER_NAME)
    .replaceAll('\\', '_')
    .replace(/^([a-zA-Z]):/, '$1_');
  return name === SKIPPED_LIST_NAME ? `${name}_` : name;
}

export function shouldCompress(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot <= 0 || !STORED_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/**
 * The text of `ilexarium-skipped.txt`: one line per path, with why, `more` counted past
 * SKIPPED_MAX_LINES; `cut` when the zip stopped at ZIP_MAX_ENTRIES.
 */
export function skippedList(folder: string, skipped: Skipped[], more = 0, cut = false): string {
  const lines = skipped.map(({ path, reason }) => `${path}\t${reason}`);
  if (more) lines.push(`… and ${more} more`);
  if (cut) lines.push(`The zip stopped at ${ZIP_MAX_ENTRIES} entries: the rest isn't in it.`);
  return `Not in this zip of ${folder}:\n\n${lines.join('\n')}\n`;
}

/**
 * Why an entry is skipped — only what Linux refused, or what went meanwhile. Anything else (the
 * connection gone, sudo locked) ends the download: carrying on would send a zip that looks whole.
 */
function skipReason(error: unknown): SkipReason {
  switch (filesCode(error)) {
    case FILES_ERROR_CODES.permissionDenied:
      return 'permission denied';
    case FILES_ERROR_CODES.notFound:
      return 'gone';
    default:
      throw error;
  }
}

/** Entry options from a file's attributes: its mode (type and permissions) and modified time. */
const entryOptions = (attrs: Stats) => ({
  mode: attrs.mode & 0xffff,
  mtime: new Date(attrs.mtime * 1000),
});

/**
 * A folder as a zip, streamed: walked over the account's SFTP, one file read at a time, never
 * held whole. Links are stored as links (never followed), sockets, devices and pipes and the
 * kernel's views skipped; what can't be read is skipped and listed beside the folder. The folder
 * itself is read before anything is sent, so a refusal is a clear answer. A file failing halfway
 * can't be taken back: the stream ends with its error. Destroying the stream stops the walk and
 * the read in progress at once.
 */
export async function zipFolder(sftp: Sftp, asked: string, onRead: () => void): Promise<Readable> {
  // Resolved first: a link to /proc is the kernel's view too.
  const folder = await sftp.realpath(asked);
  const top = await sftp.stat(folder);
  if ((top.mode & S_IFMT) !== S_IFDIR) {
    throw linuxError(FILES_ERROR_CODES.wrongType, 'Only folders are zipped');
  }
  const first = await sftp.entries(folder);
  const zip = new ZipFile();
  // A PassThrough (yazl's types say only NodeJS.ReadableStream).
  const output = zip.outputStream as unknown as Readable;
  const skipped: Skipped[] = [];
  let skippedMore = 0;
  const skip = (path: string, reason: SkipReason) => {
    if (skipped.length < SKIPPED_MAX_LINES) skipped.push({ path, reason });
    else skippedMore++;
  };
  let stopped = false;
  let entryCount = 0;
  /** At ZIP_MAX_ENTRIES: the walk ends, the zip is finished. */
  let cut = false;
  let reading: Readable | null = null;
  output.once('close', () => {
    stopped = true;
    reading?.destroy();
  });
  zip.on('error', (error: Error) => output.destroy(error));
  // An error before the caller pipes it would otherwise be thrown: the stream still ends.
  output.on('error', () => undefined);

  const addFile = async (path: string, name: string, attrs: Stats): Promise<void> => {
    const options = {
      ...entryOptions(attrs),
      compress: shouldCompress(name),
      forceZip64Format: attrs.size >= ZIP64_FROM_BYTES,
    };
    // Never read: an empty file has nothing to read, and the kernel's views (procfs mounted
    // anywhere) say 0 for files whose reads may never end.
    if (attrs.size === 0) {
      zip.addBuffer(Buffer.alloc(0), name, options);
      return;
    }
    let stream: Readable;
    try {
      stream = await sftp.readStream(path);
    } catch (error) {
      skip(path, skipReason(error));
      return;
    }
    if (stopped) {
      stream.destroy();
      return;
    }
    reading = stream;
    // yazl ends an entry only on the stream's end: a close without it fails, or yazl would wait.
    const read = finished(stream);
    zip.addReadStreamLazy(name, options, (give) => {
      give(null, stream);
      // Only now: a 'data' listener before yazl pipes the stream would start it flowing.
      stream.on('data', onRead);
    });
    try {
      await read;
    } catch (error) {
      if (!stopped) throw error;
    }
    reading = null;
  };

  const walk = async (
    path: string,
    name: string,
    attrs: Stats,
    entries?: { filename: string; attrs: Stats }[],
  ): Promise<void> => {
    if (isKernelView(path)) {
      skip(path, 'kernel view');
      return;
    }
    let list = entries;
    if (!list) {
      try {
        list = await sftp.entries(path);
      } catch (error) {
        skip(path, skipReason(error));
        return;
      }
    }
    zip.addEmptyDirectory(name, entryOptions(attrs));
    list.sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0));
    for (const entry of list) {
      if (stopped || cut) return;
      if (entryCount >= ZIP_MAX_ENTRIES) {
        cut = true;
        return;
      }
      entryCount++;
      // Folders and links send no bytes: a long walk still keeps sudo unlocked.
      onRead();
      const childPath = posix.join(path, entry.filename);
      const childName = `${name}/${entry.filename}`;
      // yazl reads a backslash as a separator: `..\x` would leave the folder.
      if (entry.filename.includes('\\')) {
        skip(childPath, 'backslash in its name');
        continue;
      }
      switch (entry.attrs.mode & S_IFMT) {
        case S_IFDIR:
          await walk(childPath, childName, entry.attrs);
          break;
        case S_IFREG:
          await addFile(childPath, childName, entry.attrs);
          break;
        case S_IFLNK:
          try {
            const target = await sftp.readlink(childPath);
            zip.addBuffer(Buffer.from(target), childName, {
              ...entryOptions(entry.attrs),
              compress: false,
            });
          } catch (error) {
            skip(childPath, skipReason(error));
          }
          break;
        default:
          skip(childPath, 'special file');
      }
    }
  };

  void (async () => {
    try {
      await walk(folder, zipTopName(asked), top, first);
      if (stopped) return;
      if (skipped.length || cut) {
        zip.addBuffer(
          Buffer.from(skippedList(folder, skipped, skippedMore, cut)),
          SKIPPED_LIST_NAME,
          {
            mode: 0o100644,
          },
        );
      }
      zip.end();
    } catch (error) {
      output.destroy(error as Error);
    }
  })();
  return output;
}

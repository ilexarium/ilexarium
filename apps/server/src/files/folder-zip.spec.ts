import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { FILES_ERROR_CODES } from '@ilex/shared';
import { linuxError } from '../linux-sessions/linux-session-errors.js';
import { buffer } from 'node:stream/consumers';
import { Sftp } from '../linux-sessions/sftp.js';
import { fakeSftp } from '../linux-sessions/testing.js';
import { SKIPPED_LIST_NAME, ZIP_MAX_ENTRIES } from './folder-zip.constants.js';
import { unzip } from './testing.js';
import { isKernelView, shouldCompress, skippedList, zipFolder, zipTopName } from './folder-zip.js';

describe('zipFolder', () => {
  let dir: string;
  let sftp: Sftp;
  const servers: Server[] = [];
  /** Folders made unreadable, opened again so they can be removed. */
  const locked: string[] = [];
  const lock = (path: string) => {
    chmodSync(path, 0o000);
    locked.push(path);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'zip-'));
    sftp = new Sftp(fakeSftp());
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((ok) => s.close(ok))));
    for (const path of locked.splice(0)) chmodSync(path, 0o700);
    rmSync(dir, { recursive: true, force: true });
  });

  const zipOf = async (path: string, onRead = () => undefined) =>
    unzip(await buffer(await zipFolder(sftp, path, onRead)));

  it('files and folders under the folder’s name, empty ones too, with their modes', async () => {
    mkdirSync(join(dir, 'photos', '2024'), { recursive: true });
    mkdirSync(join(dir, 'photos', 'empty'));
    writeFileSync(join(dir, 'photos', 'notes.txt'), 'hello');
    writeFileSync(join(dir, 'photos', '2024', 'a.jpg'), 'jpeg bytes');
    chmodSync(join(dir, 'photos', 'notes.txt'), 0o640);

    const entries = await zipOf(join(dir, 'photos'));
    expect(entries.map((e) => e.name)).toEqual([
      'photos/',
      'photos/2024/',
      'photos/2024/a.jpg',
      'photos/empty/',
      'photos/notes.txt',
    ]);
    const notes = entries.find((e) => e.name === 'photos/notes.txt')!;
    expect(notes.content).toBe('hello');
    expect(notes.mode).toBe(0o100640);
    expect(notes.compressed).toBe(true);
    expect(entries.find((e) => e.name === 'photos/2024/a.jpg')!.compressed).toBe(false);
  });

  it('a link is stored as a link (its target as written), never followed', async () => {
    mkdirSync(join(dir, 'share'));
    writeFileSync(join(dir, 'secret'), 'outside');
    symlinkSync('../secret', join(dir, 'share', 'to-secret'));
    symlinkSync('/', join(dir, 'share', 'to-root'));

    const entries = await zipOf(join(dir, 'share'));
    expect(entries.map((e) => e.name)).toEqual(['share/', 'share/to-root', 'share/to-secret']);
    const link = entries.find((e) => e.name === 'share/to-secret')!;
    expect(link.mode & 0o170000).toBe(0o120000);
    expect(link.content).toBe('../secret');
  });

  it('skips sockets and what it may not read, and lists them beside the folder', async () => {
    mkdirSync(join(dir, 'box', 'locked'), { recursive: true });
    writeFileSync(join(dir, 'box', 'ok.txt'), 'fine');
    writeFileSync(join(dir, 'box', 'private.txt'), 'no');
    chmodSync(join(dir, 'box', 'private.txt'), 0o000);
    lock(join(dir, 'box', 'locked'));
    const server = createServer();
    servers.push(server);
    await new Promise<void>((ok) => server.listen(join(dir, 'box', 'sock'), ok));

    const entries = await zipOf(join(dir, 'box'));
    // root reads everything: only the socket is skipped then.
    const asRoot = process.getuid?.() === 0;
    expect(entries.map((e) => e.name)).toEqual(
      asRoot
        ? ['box/', 'box/locked/', 'box/ok.txt', 'box/private.txt', SKIPPED_LIST_NAME]
        : ['box/', 'box/ok.txt', SKIPPED_LIST_NAME],
    );
    const list = entries.at(-1)!.content;
    expect(list).toContain(`${join(dir, 'box', 'sock')}\tspecial file`);
    if (!asRoot) {
      expect(list).toContain(`${join(dir, 'box', 'locked')}\tpermission denied`);
      expect(list).toContain(`${join(dir, 'box', 'private.txt')}\tpermission denied`);
    }
  });

  it('no skipped list when nothing was skipped', async () => {
    mkdirSync(join(dir, 'plain'));
    writeFileSync(join(dir, 'plain', 'a'), 'a');
    const names = (await zipOf(join(dir, 'plain'))).map((e) => e.name);
    expect(names).not.toContain(SKIPPED_LIST_NAME);
  });

  it('a name with a backslash is skipped, never read as a separator', async () => {
    mkdirSync(join(dir, 'odd'));
    writeFileSync(join(dir, 'odd', '..\\escape'), 'x');
    const entries = await zipOf(join(dir, 'odd'));
    expect(entries.map((e) => e.name)).toEqual(['odd/', SKIPPED_LIST_NAME]);
    expect(entries[1].content).toContain('backslash in its name');
  });

  it('refuses a file, and a folder it may not read, before anything is sent', async () => {
    writeFileSync(join(dir, 'file'), 'x');
    await expect(zipFolder(sftp, join(dir, 'file'), () => undefined)).rejects.toMatchObject({
      response: { code: 'wrong_type' },
    });
    if (process.getuid?.() !== 0) {
      mkdirSync(join(dir, 'closed'));
      lock(join(dir, 'closed'));
      await expect(zipFolder(sftp, join(dir, 'closed'), () => undefined)).rejects.toMatchObject({
        response: { code: 'permission_denied' },
      });
    }
  });

  it('a link to the kernel’s view is resolved first: nothing of it is read', async () => {
    symlinkSync('/proc', join(dir, 'p'));
    const entries = await zipOf(join(dir, 'p'));
    expect(entries.map((e) => e.name)).toEqual([SKIPPED_LIST_NAME]);
    expect(entries[0].content).toContain('/proc\tkernel view');
  });

  it('a link to a folder: zipped under the link’s name', async () => {
    mkdirSync(join(dir, 'media'));
    writeFileSync(join(dir, 'media', 'song.mp3'), 'la');
    symlinkSync(join(dir, 'media'), join(dir, 'music'));
    const names = (await zipOf(join(dir, 'music'))).map((e) => e.name);
    expect(names).toEqual(['music/', 'music/song.mp3']);
  });

  it('empty files go in empty, never read (the kernel’s views say 0 too)', async () => {
    mkdirSync(join(dir, 'e'));
    writeFileSync(join(dir, 'e', 'empty'), '');
    const readStream = vi.spyOn(sftp, 'readStream');
    const entries = await zipOf(join(dir, 'e'));
    expect(entries.map((e) => [e.name, e.content])).toEqual([
      ['e/', ''],
      ['e/empty', ''],
    ]);
    expect(readStream).not.toHaveBeenCalled();
  });

  it('the connection lost on the way fails the download, never a zip that looks whole', async () => {
    mkdirSync(join(dir, 'w', 'sub'), { recursive: true });
    writeFileSync(join(dir, 'w', 'sub', 'a'), 'a');
    const entries = sftp.entries.bind(sftp);
    vi.spyOn(sftp, 'entries').mockImplementation((path: string) =>
      path.endsWith('/sub')
        ? Promise.reject(linuxError(FILES_ERROR_CODES.sshUnavailable, 'lost'))
        : entries(path),
    );
    const stream = await zipFolder(sftp, join(dir, 'w'), () => undefined);
    await expect(buffer(stream)).rejects.toMatchObject({ response: { code: 'ssh_unavailable' } });
  });

  it('a file whose stream closes without ending fails the download (yazl would wait)', async () => {
    mkdirSync(join(dir, 'c'));
    writeFileSync(join(dir, 'c', 'a'), 'abc');
    vi.spyOn(sftp, 'readStream').mockImplementation(async () => {
      const stream = new PassThrough();
      setTimeout(() => stream.destroy(), 5);
      return stream;
    });
    const stream = await zipFolder(sftp, join(dir, 'c'), () => undefined);
    await expect(buffer(stream)).rejects.toThrow();
  });

  it('reports reading as bytes flow', async () => {
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data', 'big'), Buffer.alloc(256 * 1024, 1));
    const onRead = vi.fn();
    await zipOf(join(dir, 'data'), onRead);
    expect(onRead).toHaveBeenCalled();
  });

  it('stops walking and reading when the stream is destroyed', async () => {
    mkdirSync(join(dir, 'many'));
    for (let i = 0; i < 50; i++) writeFileSync(join(dir, 'many', `f${i}`), Buffer.alloc(64 * 1024));
    const readStream = vi.spyOn(sftp, 'readStream');
    const stream: Readable = await zipFolder(sftp, join(dir, 'many'), () => undefined);
    await new Promise<void>((ok) => stream.once('data', () => ok()));
    stream.destroy();
    await new Promise((ok) => setTimeout(ok, 50));
    expect(readStream.mock.calls.length).toBeLessThan(50);
  });
});

describe('zip names and choices', () => {
  it('the top name is the folder’s, `root` for /, never with a backslash', () => {
    expect(zipTopName('/home/anna/photos')).toBe('photos');
    expect(zipTopName('/')).toBe('root');
    expect(zipTopName('/srv/a\\b')).toBe('a_b');
    expect(zipTopName('/mnt/C:')).toBe('C_');
    expect(zipTopName('/mnt/d:backup')).toBe('d_backup');
    expect(zipTopName('/srv/ilexarium-skipped.txt')).toBe('ilexarium-skipped.txt_');
  });

  it('the kernel’s views are skipped, folders merely named like them are not', () => {
    expect(isKernelView('/proc')).toBe(true);
    expect(isKernelView('/proc/1/fd')).toBe(true);
    expect(isKernelView('/sys/class')).toBe(true);
    expect(isKernelView('/dev')).toBe(true);
    expect(isKernelView('/devices')).toBe(false);
    expect(isKernelView('/home/anna/proc')).toBe(false);
  });

  it('compressed types are stored, the rest deflated', () => {
    expect(shouldCompress('a.JPG')).toBe(false);
    expect(shouldCompress('movie.mkv')).toBe(false);
    expect(shouldCompress('notes.txt')).toBe(true);
    expect(shouldCompress('Makefile')).toBe(true);
    expect(shouldCompress('.zip')).toBe(true);
  });

  it('the skipped list names each path with why', () => {
    expect(
      skippedList('/srv', [
        { path: '/srv/a', reason: 'permission denied' },
        { path: '/srv/s', reason: 'special file' },
      ]),
    ).toBe('Not in this zip of /srv:\n\n/srv/a\tpermission denied\n/srv/s\tspecial file\n');
  });

  it('the skipped list is cut at its limit, and says when the zip stopped at its own', () => {
    const text = skippedList('/srv', [{ path: '/srv/a', reason: 'gone' }], 2, true);
    expect(text).toContain('/srv/a\tgone\n… and 2 more\n');
    expect(text).toContain(`The zip stopped at ${ZIP_MAX_ENTRIES} entries`);
  });
});

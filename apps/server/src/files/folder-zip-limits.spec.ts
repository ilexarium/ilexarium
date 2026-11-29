import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { Sftp } from '../linux-sessions/sftp.js';
import { fakeSftp } from '../linux-sessions/testing.js';
import { zipFolder } from './folder-zip.js';
import { unzip } from './testing.js';

vi.mock('./folder-zip.constants.js', async (original) => ({
  ...(await original<typeof import('./folder-zip.constants.js')>()),
  ZIP_MAX_ENTRIES: 5,
  SKIPPED_MAX_LINES: 1,
}));

describe('zipFolder at its limits', () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'zip-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('stops at the entry limit with a whole zip, and says so; the skipped list is cut', async () => {
    mkdirSync(join(dir, 'big'));
    for (const name of ['a', 'b', 'c', 'd', 'e']) writeFileSync(join(dir, 'big', name), name);
    writeFileSync(join(dir, 'big', '0\\1'), '');
    writeFileSync(join(dir, 'big', '0\\2'), '');
    const zip = await zipFolder(new Sftp(fakeSftp()), join(dir, 'big'), () => undefined);
    const entries = await unzip(await buffer(zip));
    expect(entries.map((e) => e.name)).toEqual([
      'big/',
      'big/a',
      'big/b',
      'big/c',
      'ilexarium-skipped.txt',
    ]);
    expect(entries.at(-1)!.content).toBe(
      `Not in this zip of ${join(dir, 'big')}:\n\n` +
        `${join(dir, 'big', '0\\1')}\tbackslash in its name\n… and 1 more\n` +
        "The zip stopped at 5 entries: the rest isn't in it.\n",
    );
  });
});

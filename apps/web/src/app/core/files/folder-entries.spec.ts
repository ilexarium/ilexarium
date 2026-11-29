import { droppedEntries, groupByTopFolder, pickedFolderEntries } from './folder-entries';

const fileEntry = (name: string, { content = 'x', unreadable = false } = {}) =>
  ({
    name,
    isFile: true,
    isDirectory: false,
    file: (done: (file: File) => void, failed: (error: Error) => void) =>
      unreadable ? failed(new Error('gone')) : done(new File([content], name)),
  }) as unknown as FileSystemFileEntry;

/** Its children handed over in batches of two, as a reader does with many. */
const folderEntry = (name: string, children: FileSystemEntry[], { unreadable = false } = {}) =>
  ({
    name,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      let at = 0;
      return {
        readEntries: (done: (batch: FileSystemEntry[]) => void, failed: (e: Error) => void) => {
          if (unreadable) return failed(new Error('denied'));
          done(children.slice(at, at + 2));
          at += 2;
        },
      };
    },
  }) as unknown as FileSystemDirectoryEntry;

const item = (entry: FileSystemEntry | null, file: File | null = null) => ({
  kind: 'file',
  webkitGetAsEntry: () => entry,
  getAsFile: () => file,
});

const drop = (items: ReturnType<typeof item>[], files: File[] = []) =>
  ({ items, files }) as unknown as DataTransfer;

const paths = (entries: { files: { path: string }[] }) => entries.files.map((f) => f.path);

describe('folder entries', () => {
  it('a picked folder: its files with their paths, the folders they sit in, parents first', () => {
    const file = (path: string) => {
      const f = new File(['x'], path.split('/').pop()!);
      Object.defineProperty(f, 'webkitRelativePath', { value: path });
      return f;
    };
    const entries = pickedFolderEntries([
      file('photos/2024/june/a.jpg'),
      file('photos/b.jpg'),
      file('photos/2023/c.jpg'),
    ]);
    expect(entries.folders).toEqual(['photos', 'photos/2024', 'photos/2023', 'photos/2024/june']);
    expect(paths(entries)).toEqual(['photos/2024/june/a.jpg', 'photos/b.jpg', 'photos/2023/c.jpg']);
    expect(entries.unreadable).toBe(0);
  });

  it('a dropped folder: read through, nested and empty folders too, empty files too', async () => {
    const tree = folderEntry('photos', [
      fileEntry('a.jpg'),
      folderEntry('2024', [fileEntry('b.jpg'), fileEntry('empty.txt', { content: '' })]),
      folderEntry('nothing', []),
      fileEntry('c.jpg'),
    ]);
    const entries = await droppedEntries(drop([item(tree)]));
    expect(entries.folders).toEqual(['photos', 'photos/2024', 'photos/nothing']);
    expect(paths(entries)).toEqual([
      'photos/a.jpg',
      'photos/2024/b.jpg',
      'photos/2024/empty.txt',
      'photos/c.jpg',
    ]);
    expect(entries.files[2].file.size).toBe(0);
  });

  it('a drop of folders and files mixed: the files plain, by their names', async () => {
    const notes = new File(['n'], 'notes.txt');
    const entries = await droppedEntries(
      drop([item(fileEntry('notes.txt'), notes), item(folderEntry('docs', [fileEntry('a.md')]))]),
    );
    expect(entries.folders).toEqual(['docs']);
    expect(paths(entries)).toEqual(['notes.txt', 'docs/a.md']);
    expect(entries.files[0].file).toBe(notes);
  });

  it('what the browser can’t read is skipped and counted', async () => {
    const entries = await droppedEntries(
      drop([
        item(
          folderEntry('docs', [
            fileEntry('gone.md', { unreadable: true }),
            folderEntry('locked', [fileEntry('x')], { unreadable: true }),
            fileEntry('ok.md'),
          ]),
        ),
      ]),
    );
    expect(entries.folders).toEqual(['docs']);
    expect(paths(entries)).toEqual(['docs/ok.md']);
    expect(entries.unreadable).toBe(2);
  });

  it('a plain dropped file: as before, an empty one without a type is taken for a folder and left out', async () => {
    const empty = new File([], 'odd');
    const entries = await droppedEntries(drop([item(null, empty)]));
    expect(entries.files).toEqual([]);
  });

  it('without entries (an older browser): the drop’s files, as before', async () => {
    const a = new File(['a'], 'a.txt');
    const entries = await droppedEntries(drop([], [a, new File([], 'folder')]));
    expect(paths(entries)).toEqual(['a.txt']);
  });

  it('grouped: a folder upload per top folder, the files beside them plain', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((n) => new File([n], n));
    const { plain, trees } = groupByTopFolder({
      folders: ['docs', 'docs/old', 'empty'],
      files: [
        { file: a, path: 'a' },
        { file: b, path: 'docs/old/b' },
        { file: c, path: 'docs/c' },
      ],
      unreadable: 0,
    });
    expect(plain).toEqual([a]);
    expect(trees).toEqual([
      {
        name: 'docs',
        folders: ['docs', 'docs/old'],
        files: [
          { file: b, path: 'docs/old/b' },
          { file: c, path: 'docs/c' },
        ],
      },
      { name: 'empty', folders: ['empty'], files: [] },
    ]);
  });
});

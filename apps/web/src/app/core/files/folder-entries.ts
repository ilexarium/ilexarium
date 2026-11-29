import type { FolderEntries, FolderUpload, UploadFile } from './files.model';

/** A folder picked with `webkitdirectory`: its files with their paths (`photos/2024/a.jpg`). */
export function pickedFolderEntries(files: File[]): FolderEntries {
  const picked = files.map((file) => ({ file, path: file.webkitRelativePath || file.name }));
  return { folders: foldersOf(picked), files: picked, unreadable: 0 };
}

/**
 * A drop, read while the drop event runs (`webkitGetAsEntry` works only then); the folders are
 * walked after. Plain files keep the old check: a folder the browser can't hand over as an entry
 * shows up as an empty file without a type.
 */
export function droppedEntries(dataTransfer: DataTransfer | null): Promise<FolderEntries> {
  const items = [...(dataTransfer?.items ?? [])].filter((item) => item.kind === 'file');
  const plain: File[] = [];
  const folders: FileSystemDirectoryEntry[] = [];
  if (!items.length || typeof items[0].webkitGetAsEntry !== 'function') {
    plain.push(...[...(dataTransfer?.files ?? [])].filter(isPlainFile));
  } else {
    for (const item of items) {
      const entry = item.webkitGetAsEntry();
      if (entry?.isDirectory) folders.push(entry as FileSystemDirectoryEntry);
      else {
        const file = item.getAsFile();
        if (file && isPlainFile(file)) plain.push(file);
      }
    }
  }
  return walkFolders(folders).then((walked) => ({
    folders: walked.folders,
    files: [...plain.map((file) => ({ file, path: file.name })), ...walked.files],
    unreadable: walked.unreadable,
  }));
}

/** One upload per top folder (its own row); the files beside them, plain. */
export function groupByTopFolder(entries: FolderEntries): {
  plain: File[];
  trees: FolderUpload['tree'][];
} {
  const plain: File[] = [];
  const trees = new Map<string, FolderUpload['tree']>();
  const treeOf = (name: string) => {
    let tree = trees.get(name);
    if (!tree) trees.set(name, (tree = { name, folders: [], files: [] }));
    return tree;
  };
  for (const folder of entries.folders) treeOf(topOf(folder)).folders.push(folder);
  for (const upload of entries.files) {
    if (upload.path.includes('/')) treeOf(topOf(upload.path)).files.push(upload);
    else plain.push(upload.file);
  }
  return { plain, trees: [...trees.values()] };
}

/** Every folder the files sit in, parents before children. */
function foldersOf(files: UploadFile[]): string[] {
  const folders = new Set<string>();
  for (const { path } of files) {
    const parts = path.split('/').slice(0, -1);
    parts.forEach((_, i) => folders.add(parts.slice(0, i + 1).join('/')));
  }
  return parentsFirst([...folders]);
}

const parentsFirst = (folders: string[]) =>
  folders.sort((a, b) => a.split('/').length - b.split('/').length);

const topOf = (path: string) => path.split('/')[0];

const isPlainFile = (file: File) => file.size > 0 || !!file.type;

async function walkFolders(roots: FileSystemDirectoryEntry[]): Promise<FolderEntries> {
  const result: FolderEntries = { folders: [], files: [], unreadable: 0 };
  const walk = async (folder: FileSystemDirectoryEntry, path: string): Promise<void> => {
    let children: FileSystemEntry[];
    try {
      children = await readAll(folder);
    } catch {
      result.unreadable++;
      return;
    }
    result.folders.push(path);
    for (const child of children) {
      const childPath = `${path}/${child.name}`;
      if (child.isDirectory) await walk(child as FileSystemDirectoryEntry, childPath);
      else if (child.isFile) {
        try {
          result.files.push({ file: await fileOf(child as FileSystemFileEntry), path: childPath });
        } catch {
          result.unreadable++;
        }
      }
    }
  };
  for (const root of roots) await walk(root, root.name);
  parentsFirst(result.folders);
  return result;
}

/** A reader hands its entries over in batches, until an empty one. */
async function readAll(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (!batch.length) return all;
    all.push(...batch);
  }
}

const fileOf = (entry: FileSystemFileEntry) =>
  new Promise<File>((resolve, reject) => entry.file(resolve, reject));

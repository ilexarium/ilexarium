import { buffer } from 'node:stream/consumers';
import { fromBuffer, type Entry, type ZipFile } from 'yauzl';

export interface ZipEntry {
  name: string;
  mode: number;
  compressed: boolean;
  content: string;
}

/** Every entry of a zip, in order, with its Unix mode and content. */
export async function unzip(zip: Buffer): Promise<ZipEntry[]> {
  const file = await new Promise<ZipFile>((ok, fail) =>
    fromBuffer(zip, { lazyEntries: true }, (error, opened) => (error ? fail(error) : ok(opened))),
  );
  const entries: ZipEntry[] = [];
  await new Promise<void>((ok, fail) => {
    file.on('error', fail);
    file.on('end', ok);
    file.on('entry', (entry: Entry) => {
      file.openReadStream(entry, (error, stream) => {
        if (error) return fail(error);
        void buffer(stream).then((content) => {
          entries.push({
            name: entry.fileName,
            mode: entry.externalFileAttributes >>> 16,
            compressed: entry.compressionMethod !== 0,
            content: content.toString(),
          });
          file.readEntry();
        }, fail);
      });
    });
    file.readEntry();
  });
  return entries;
}

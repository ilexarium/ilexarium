import type { Readable } from 'node:stream';

/** A file to send to the browser. */
export interface Download {
  name: string;
  size: number;
  stream: Readable;
}

/** A folder as a zip, streamed: its size is known only at the end. */
export interface FolderDownload {
  name: string;
  stream: Readable;
}

/** An image for the preview, its type checked from its bytes. */
export interface PreviewImage {
  type: string;
  stream: Readable;
}

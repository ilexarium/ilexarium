import type { FileEntry, FileSummary } from '@ilex/shared';

/** What the user asked for on one entry of the list. */
export interface FileAction {
  kind: 'rename' | 'delete' | 'zip';
  entry: FileEntry;
}

/** The name dialog: a new folder, or renaming/moving an entry. */
export type NameRequest = { kind: 'newFolder' } | { kind: 'rename'; entry: FileEntry };

/** A delete waiting for its confirmation: the entry, and how much it holds (null while counted). */
export interface FileDeletion {
  entry: FileEntry;
  summary: FileSummary | null;
}

/** A folder download being offered: how much is in it (null while counted) and its address. */
export interface FolderZip {
  entry: FileEntry;
  summary: FileSummary | null;
  url: string;
}

/**
 * What the preview shows: loading, an image, video, audio, text, or why it can't (`Translator`
 * arguments).
 */
export type FilePreviewContent =
  | { kind: 'loading' }
  | { kind: 'image' | 'video' | 'audio'; url: string }
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'unavailable'; reason: [string, Record<string, unknown>?] };

/** The file shown in the preview dialog. */
export interface FilePreview {
  entry: FileEntry;
  downloadUrl: string;
  content: FilePreviewContent;
}

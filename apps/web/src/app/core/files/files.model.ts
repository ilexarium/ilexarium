export interface Upload {
  id: number;
  name: string;
  /** 0–1; a folder's: its bytes done of all of them. */
  progress: number;
  state: 'waiting' | 'uploading' | 'done' | 'failed';
  /** A folder upload: its files uploaded of all of them, and what failed (paths inside it). */
  files?: { done: number; total: number; failed: string[] };
}

interface UploadTarget {
  folder: string;
  /** false: a name taken there is asked about. */
  replace: boolean;
  /** Files as administrator: written as root (kept for the whole batch). */
  root?: boolean;
  /** Items of the drop the browser couldn't read: said when this batch ends. */
  unreadable?: number;
}

/** A file and where it goes inside the upload's folder (`photos/2024/a.jpg`; plain: its name). */
export interface UploadFile {
  file: File;
  path: string;
}

/** Plain files: a row each. */
export interface FilesUpload extends UploadTarget {
  files: File[];
}

/** A whole folder, one row: its folders made first (parents first), then its files. */
export interface FolderUpload extends UploadTarget {
  tree: { name: string; folders: string[]; files: UploadFile[] };
}

/** One pick or drop (a dropped folder its own). */
export type UploadRequest = FilesUpload | FolderUpload;

/** What a folder pick or a drop holds, with paths inside the folder it goes to. */
export interface FolderEntries {
  folders: string[];
  files: UploadFile[];
  unreadable: number;
}

export interface UploadClash {
  folder: string;
  /** Inside `folder`; a plain file's is its name. */
  path: string;
  file: File;
  root: boolean;
  /** The folder upload it came from: replaced as one row again. */
  tree?: string;
}

/** Beside the folder at the top of the zip, so it never clashes with a file inside the folder. */
export const SKIPPED_LIST_NAME = 'ilexarium-skipped.txt';

/** The name at the top of the zip when the folder is `/`. */
export const ROOT_FOLDER_NAME = 'root';

/**
 * The kernel's views, not files: reading some never ends (`/proc/kmsg` as root), others give
 * nothing useful. Never walked; listed as skipped.
 */
export const KERNEL_VIEWS = ['/proc', '/sys', '/dev'];

/**
 * Past this size a file's header is written in Zip64 form from the start: its size isn't given
 * to yazl (a file that changes while it's read would fail the whole zip), so yazl can't tell.
 */
export const ZIP64_FROM_BYTES = 0xf000_0000;

/** Already compressed: stored as they are, not deflated again for nothing. */
export const STORED_EXTENSIONS = new Set([
  '7z',
  'aac',
  'apk',
  'avif',
  'br',
  'bz2',
  'deb',
  'docx',
  'epub',
  'flac',
  'gif',
  'gz',
  'heic',
  'jar',
  'jpeg',
  'jpg',
  'm4a',
  'm4v',
  'mkv',
  'mov',
  'mp3',
  'mp4',
  'odp',
  'ods',
  'odt',
  'ogg',
  'opus',
  'png',
  'pptx',
  'rar',
  'rpm',
  'tgz',
  'webm',
  'webp',
  'xlsx',
  'xz',
  'zip',
  'zst',
]);

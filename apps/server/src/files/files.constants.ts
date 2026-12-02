/** File type bits of a mode (`stat(2)`). */
export const S_IFMT = 0o170000;
export const S_IFDIR = 0o040000;
export const S_IFREG = 0o100000;
export const S_IFLNK = 0o120000;

/** SFTP's status codes (draft-ietf-secsh-filexfer, ssh2's `STATUS_CODE`). */
export const SFTP_NO_SUCH_FILE = 2;
export const SFTP_PERMISSION_DENIED = 3;
export const SFTP_NO_CONNECTION = 6;
export const SFTP_CONNECTION_LOST = 7;

/** Deleting a big folder through the helper (its `rm` stops after 10 minutes). */
export const DELETE_TIMEOUT_MS = 11 * 60_000;

/** An uploaded file's permissions: the owner's to change, readable by others (like umask 022). */
export const NEW_FILE_MODE = 0o644;

/**
 * As root, folders never renamed or moved (deleting them is refused by ilex-root's removal, and
 * moving one away breaks the machine the same way): the helper's NEVER_REMOVED and
 * NEVER_REMOVED_BELOW, compared in system/programs/rules-match-app.spec.ts.
 */
export const ROOT_NEVER_MOVED = [
  '/',
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/home',
  '/lib',
  '/lib32',
  '/lib64',
  '/media',
  '/mnt',
  '/opt',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/srv',
  '/sys',
  '/tmp',
  '/usr',
  '/var',
];
export const ROOT_NEVER_MOVED_BELOW = [
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/lib',
  '/lib32',
  '/lib64',
  '/opt/ilex',
  '/proc',
  '/run',
  '/sbin',
  '/sys',
  '/usr',
  '/var/lib/docker',
  '/var/lib/ilex',
];

/** The images the preview shows, known by their first bytes (`null`: any byte), never their name. */
export const PREVIEW_IMAGE_SIGNATURES: { type: string; bytes: (number | null)[] }[] = [
  { type: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38, null, 0x61] },
  {
    type: 'image/webp',
    bytes: [0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50],
  },
];

/** Enough of a file's start to tell its image type. */
export const PREVIEW_SIGNATURE_BYTES = 12;

/** Enough of a file's start to tell its audio or video type (Matroska's DocType included). */
export const PREVIEW_MEDIA_HEAD_BYTES = 64;

/**
 * ISO-BMFF major brands (an `ftyp` box) the preview plays: MP4, M4V, 3GP, QuickTime — sent as
 * video/mp4 (Firefox refuses video/quicktime by its label, though it plays the H.264 inside) —
 * and the audio-only ones. HEIC, AVIF and other ISO-BMFF images aren't among them.
 */
export const PREVIEW_VIDEO_MP4_BRANDS = [
  'isom',
  'iso2',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'dash',
  'mmp4',
  'M4V ',
  'M4VH',
  'M4VP',
  'MSNV',
  'f4v ',
  '3gp4',
  '3gp5',
  '3gp6',
  '3g2a',
  'qt  ',
];
export const PREVIEW_AUDIO_MP4_BRANDS = ['M4A ', 'M4B ', 'M4P ', 'f4a '];

/** Older QuickTime files start with one of these atoms, without an `ftyp` box. */
export const QUICKTIME_LEADING_ATOMS = ['moov', 'mdat', 'wide', 'free', 'skip', 'pnot'];

/** Matroska's (and WebM's) EBML header; WebM says so in its DocType. */
export const EBML_MAGIC = 0x1a45dfa3;

/** Files told by their first bytes alone. */
export const PREVIEW_MEDIA_PREFIXES: { prefix: string; type: string }[] = [
  { prefix: 'ID3', type: 'audio/mpeg' },
  { prefix: 'fLaC', type: 'audio/flac' },
];

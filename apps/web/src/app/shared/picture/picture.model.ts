/** What `drawSquare` needs from the browser (tests pass a fake canvas). */
export interface PictureTools {
  decode(
    file: Blob,
  ): Promise<{ width: number; height: number; close?(): void } & CanvasImageSource>;
  canvas(): HTMLCanvasElement;
}

/**
 * How a picture becomes a square: `cover` fills it with the picture's centred square (a photo of
 * a face), `contain` fits the whole picture inside, centred (a logo).
 */
export interface SquareOptions {
  size: number;
  fit: 'cover' | 'contain';
  /** WebP and JPEG quality. */
  quality: number;
  /** A colour behind the picture; none: transparent (white for JPEG, which has no transparency). */
  background?: string;
  /** Space kept free on every side, in pixels (`contain` only). */
  padding?: number;
}

/** Draws a chosen file as the picture to keep. Tests provide a fake. */
export type PictureEncoder = (file: Blob) => Promise<Blob>;

/** Why a chosen file can't be used: not a picture the browser can read, or far too large. */
export type PictureProblem = 'unreadable' | 'tooLarge';

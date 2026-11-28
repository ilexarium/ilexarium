import type { PictureTools, SquareOptions } from './picture.model';

/** The browser's own decoder and canvas. */
export function browserPictureTools(document: Document): PictureTools {
  return {
    decode: (blob) => createImageBitmap(blob),
    canvas: () => document.createElement('canvas'),
  };
}

/**
 * The picture drawn at `size` × `size` (see `SquareOptions.fit`): WebP, or JPEG where the browser
 * can't make WebP (on white: JPEG has no transparency). Drawing it anew leaves the file's metadata
 * (camera, GPS location) behind; a photo's own rotation is applied while decoding. Rejects if the
 * file isn't an image the browser can read.
 */
export async function drawSquare(
  file: Blob,
  tools: PictureTools,
  { size, fit, quality, background, padding = 0 }: SquareOptions,
): Promise<Blob> {
  const image = await tools.decode(file);
  try {
    const canvas = tools.canvas();
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context || image.width === 0 || image.height === 0) throw new Error('Not a picture');
    const draw = (fill?: string) => {
      context.clearRect(0, 0, size, size);
      if (fill) {
        context.fillStyle = fill;
        context.fillRect(0, 0, size, size);
      }
      context.imageSmoothingQuality = 'high';
      if (fit === 'cover') {
        const side = Math.min(image.width, image.height);
        const x = (image.width - side) / 2;
        const y = (image.height - side) / 2;
        context.drawImage(image, x, y, side, side, 0, 0, size, size);
      } else {
        const scale = (size - 2 * padding) / Math.max(image.width, image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      }
    };
    draw(background);
    const webp = await toBlob(canvas, 'image/webp', quality);
    if (webp?.type === 'image/webp') return webp;
    draw(background ?? '#ffffff');
    const jpeg = await toBlob(canvas, 'image/jpeg', quality);
    if (!jpeg) throw new Error('Could not draw the picture');
    return jpeg;
  } finally {
    image.close?.();
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

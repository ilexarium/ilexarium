import { DOCUMENT, inject, Service } from '@angular/core';
import {
  POSTER_AT_FRACTION,
  POSTER_AT_MOST_SECONDS,
  POSTER_QUALITY,
  POSTER_TYPE,
} from './video-frames.constants';

/**
 * A video's poster drawn by the browser, no ffmpeg: a hidden `<video>` seeks a little way in and
 * the frame is drawn on a canvas (the file is this site's, so the canvas can be read).
 */
@Service()
export class VideoFrames {
  private readonly document = inject(DOCUMENT);

  /** A `blob:` address of the frame, or null when the browser can't draw one; `release` it. */
  poster(url: string, signal: AbortSignal): Promise<string | null> {
    return new Promise((resolve) => {
      const video = this.document.createElement('video');
      let finished = false;
      const finish = (blob: Blob | null) => {
        if (finished) return;
        finished = true;
        video.removeAttribute('src');
        video.load();
        resolve(blob && !signal.aborted ? URL.createObjectURL(blob) : null);
      };
      signal.addEventListener('abort', () => finish(null), { once: true });
      video.addEventListener(
        'loadedmetadata',
        () => {
          const at = Number.isFinite(video.duration) ? video.duration * POSTER_AT_FRACTION : 0;
          video.currentTime = Math.min(at, POSTER_AT_MOST_SECONDS);
        },
        { once: true },
      );
      video.addEventListener(
        'seeked',
        () => {
          const canvas = this.document.createElement('canvas');
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const context = canvas.getContext('2d');
          if (!context || !canvas.width || !canvas.height) return finish(null);
          try {
            context.drawImage(video, 0, 0);
            canvas.toBlob(finish, POSTER_TYPE, POSTER_QUALITY);
          } catch {
            finish(null);
          }
        },
        { once: true },
      );
      video.addEventListener('error', () => finish(null), { once: true });
      video.muted = true;
      video.preload = 'metadata';
      video.src = url;
    });
  }

  release(url: string): void {
    URL.revokeObjectURL(url);
  }
}

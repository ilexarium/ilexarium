import { DOCUMENT, inject, InjectionToken } from '@angular/core';
import { PROFILE_LIMITS } from '@ilex/shared';
import { browserPictureTools, drawSquare } from '../picture/draw-square';
import { PICTURE_QUALITY } from './profile-dialog.constants';
import type { PictureEncoder } from '../picture/picture.model';

/**
 * How a chosen file becomes the profile's picture: its centred square at `pictureSize` — tests
 * swap in a fake (no canvas in tests).
 */
export const PICTURE_ENCODER = new InjectionToken<PictureEncoder>('PICTURE_ENCODER', {
  providedIn: 'root',
  factory: () => {
    const tools = browserPictureTools(inject(DOCUMENT));
    return (file) =>
      drawSquare(file, tools, {
        size: PROFILE_LIMITS.pictureSize,
        fit: 'cover',
        quality: PICTURE_QUALITY,
      });
  },
});

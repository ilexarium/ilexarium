import { DOCUMENT, inject, InjectionToken } from '@angular/core';
import { APP_ICON_LIMITS } from '@ilex/shared';
import { browserPictureTools, drawSquare } from '../../../shared/picture/draw-square';
import type { PictureEncoder } from '../../../shared/picture/picture.model';
import { ICON_BACKGROUND, ICON_PADDING, ICON_QUALITY } from './app-icon-dialog.constants';

/**
 * How a chosen file becomes an app's icon: the whole picture fitted into the square, centred, on
 * a white tile — tests swap in a fake (no canvas in tests).
 */
export const APP_ICON_ENCODER = new InjectionToken<PictureEncoder>('APP_ICON_ENCODER', {
  providedIn: 'root',
  factory: () => {
    const tools = browserPictureTools(inject(DOCUMENT));
    return (file) =>
      drawSquare(file, tools, {
        size: APP_ICON_LIMITS.size,
        fit: 'contain',
        quality: ICON_QUALITY,
        background: ICON_BACKGROUND,
        padding: ICON_PADDING,
      });
  },
});

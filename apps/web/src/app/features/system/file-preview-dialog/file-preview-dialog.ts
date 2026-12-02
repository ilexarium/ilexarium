import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { FILES_LIMITS } from '@ilex/shared';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload, lucideFileX, lucideMusic } from '@ng-icons/lucide';
import { TranslatePipe } from '@ngx-translate/core';
import { HlmButton } from '@ui/button';
import { HlmDialogImports } from '@ui/dialog';
import { Formatter } from '../../../shared/format/formatter';
import type { FilePreview } from '../files.model';
import { VideoFrames } from './video-frames';

/**
 * A file shown read-only: an image scaled to fit, video and audio with the browser's controls (a
 * video's poster a frame it draws), text as machine text in its own scroll area, or why it can't
 * be shown — always with Download. Presentational: the page store loads it.
 */
@Component({
  selector: 'ilex-file-preview-dialog',
  imports: [HlmButton, HlmDialogImports, NgIcon, TranslatePipe],
  providers: [provideIcons({ lucideDownload, lucideFileX, lucideMusic })],
  templateUrl: './file-preview-dialog.html',
})
export class FilePreviewDialog {
  readonly preview = input<FilePreview | null>(null);
  /** Closed in any way (Close, Escape, the X): the parent clears `preview`. */
  readonly closed = output<void>();
  /** The image or media loaded, or failed to (refused, or a format the browser can't play). */
  readonly loaded = output<void>();
  readonly failed = output<void>();

  /**
   * Follows whether there's a preview (not each new one: content arriving while it closes mustn't
   * open it again); set false here to close (the dialog then says `closed` once).
   */
  protected readonly shown = linkedSignal(computed(() => this.preview() !== null));
  /** The last preview, kept while the dialog closes so it doesn't go blank. */
  protected readonly shownPreview = linkedSignal<FilePreview | null, FilePreview | null>({
    source: this.preview,
    computation: (preview, previous) => preview ?? previous?.value ?? null,
  });

  private readonly formatter = inject(Formatter);
  protected readonly size = computed(() => {
    const preview = this.shownPreview();
    return preview ? this.formatter.bytes(preview.entry.size) : '';
  });
  protected readonly textLimit = this.formatter.bytes(FILES_LIMITS.previewTextMaxBytes);
  protected readonly imageLimit = this.formatter.bytes(FILES_LIMITS.previewImageMaxBytes);

  private readonly videoFrames = inject(VideoFrames);
  protected readonly poster = signal<string | null>(null);

  constructor() {
    // Follows the preview itself (null once closing): the frame's blob is let go with it.
    effect((onCleanup) => {
      const content = this.preview()?.content;
      if (content?.kind !== 'video') return;
      const abort = new AbortController();
      let poster: string | null = null;
      void this.videoFrames.poster(content.url, abort.signal).then((url) => {
        if (!url) return;
        if (abort.signal.aborted) return this.videoFrames.release(url);
        poster = url;
        this.poster.set(url);
      });
      onCleanup(() => {
        abort.abort();
        if (poster) this.videoFrames.release(poster);
        this.poster.set(null);
      });
    });
  }
}

import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { HlmAlertDialogImports } from '@ui/alert-dialog';
import { HlmButton } from '@ui/button';
import { PluralPipe } from '../../../core/i18n/plural-pipe';
import { Formatter } from '../../../shared/format/formatter';
import type { FolderZip } from '../files.model';

/**
 * Offering a folder as a zip, with how much is in it (counted by the server; Download waits for
 * the count) — the download itself has no percentage. UI only: shown while the page store offers
 * one; Download is a plain link (the browser's own download), and any close goes out as `closed`.
 */
@Component({
  selector: 'ilex-folder-zip-dialog',
  imports: [HlmAlertDialogImports, HlmButton, PluralPipe, TranslatePipe],
  templateUrl: './folder-zip-dialog.html',
})
export class FolderZipDialog {
  readonly zipping = input.required<FolderZip | null>();
  readonly closed = output<void>();

  private readonly formatter = inject(Formatter);
  /** Kept while the dialog closes (so it doesn't go blank). */
  private readonly shown = linkedSignal<FolderZip | null, FolderZip | null>({
    source: this.zipping,
    computation: (zipping, previous) => zipping ?? previous?.value ?? null,
  });
  protected readonly entry = computed(() => this.shown()?.entry ?? null);
  protected readonly url = computed(() => this.shown()?.url ?? null);
  /** Null while counting. */
  protected readonly summary = computed(() => this.shown()?.summary ?? null);
  protected readonly size = computed(() => this.formatter.bytes(this.summary()?.bytes ?? 0));
  protected readonly count = computed(() => {
    const summary = this.summary();
    return summary ? summary.files + summary.folders : 0;
  });

  protected stateChanged(state: 'open' | 'closed'): void {
    if (state === 'closed' && this.zipping()) this.closed.emit();
  }
}

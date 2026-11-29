import { Component, inject, input, output } from '@angular/core';
import { type BackupRestore, previousVersionDeletable } from '@ilex/shared';
import { TranslatePipe } from '@ngx-translate/core';
import { HlmButton } from '@ui/button';
import { HlmCardImports } from '@ui/card';
import { Formatter } from '../../../shared/format/formatter';
import type { ItemLabel } from '../backups.model';

/**
 * Older restores still keeping a previous version (the latest restore has its own card), also of
 * items whose backups were deleted since. UI only: the clicks go out.
 */
@Component({
  selector: 'ilex-kept-previous',
  imports: [HlmButton, HlmCardImports, TranslatePipe],
  templateUrl: './kept-previous.html',
})
export class KeptPrevious {
  protected readonly formatter = inject(Formatter);

  readonly restores = input.required<BackupRestore[]>();
  readonly labels = input<Map<string, ItemLabel>>(new Map());
  /** Restore ids being deleted. */
  readonly pending = input<string[]>([]);

  readonly discard = output<string>();

  protected label(restore: BackupRestore): ItemLabel | null {
    return (restore.itemId && this.labels().get(restore.itemId)) || null;
  }

  protected deletable(restore: BackupRestore): boolean {
    return previousVersionDeletable(restore);
  }
}

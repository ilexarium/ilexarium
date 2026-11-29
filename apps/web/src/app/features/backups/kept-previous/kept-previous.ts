import { Component, inject, input, output } from '@angular/core';
import { type BackupRestore, previousVersionDeletable } from '@ilex/shared';
import { TranslatePipe } from '@ngx-translate/core';
import { HlmButton } from '@ui/button';
import { HlmCardImports } from '@ui/card';
import { Formatter } from '../../../shared/format/formatter';
import type { ItemLabel } from '../backups.model';

/** Also restores of items whose backups were deleted since: their record outlives the item. */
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

  protected label(itemId: string | null): ItemLabel | undefined {
    return itemId ? this.labels().get(itemId) : undefined;
  }

  protected deletable(restore: BackupRestore): boolean {
    return previousVersionDeletable(restore);
  }
}

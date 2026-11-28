import { Component, effect, inject, input, linkedSignal, output, untracked } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBox, lucideImageUp } from '@ng-icons/lucide';
import { TranslatePipe } from '@ngx-translate/core';
import { HlmButton } from '@ui/button';
import { HlmDialogImports } from '@ui/dialog';
import { PICTURE_ACCEPT } from '../../../shared/picture/picture.constants';
import { AppIconStore } from './app-icon-store';

/**
 * An app's icon: choose a picture, see it on the tile, save it — or go back to the default icon.
 * Provides its own store; closes itself when a change is saved.
 */
@Component({
  selector: 'ilex-app-icon-dialog',
  imports: [HlmButton, HlmDialogImports, NgIcon, TranslatePipe],
  providers: [AppIconStore, provideIcons({ lucideBox, lucideImageUp })],
  templateUrl: './app-icon-dialog.html',
})
export class AppIconDialog {
  readonly open = input(false);
  readonly name = input.required<string>();
  /** The icon shown now (its own or its template's); null: the box. */
  readonly iconUrl = input<string | null>(null);
  /** It has an icon of its own: "Use the default icon" is offered. */
  readonly hasOwnIcon = input(false);
  /** Closed in any way (saved, Cancel, Escape, the X): the parent sets `open` back. */
  readonly closed = output<void>();
  /** Follows `open`; set false here to close (the dialog then says `closed` once). */
  protected readonly shown = linkedSignal(() => this.open());

  protected readonly appIconStore = inject(AppIconStore);
  protected readonly accept = PICTURE_ACCEPT;

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.appIconStore.reset());
    });
    effect(() => {
      if (this.appIconStore.saved() > 0) untracked(() => this.shown.set(false));
    });
  }

  protected picked(event: Event): void {
    const field = event.target as HTMLInputElement;
    const file = field.files?.[0];
    field.value = ''; // the same file can be chosen again
    if (file) this.appIconStore.choose(file);
  }
}

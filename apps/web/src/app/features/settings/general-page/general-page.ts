import { Component, inject, linkedSignal } from '@angular/core';
import { form, FormField, FormRoot, validateStandardSchema } from '@angular/forms/signals';
import {
  DEFAULT_LIVE_INTERVAL_MS,
  LIVE_INTERVALS_MS,
  type LiveIntervalUpdate,
  liveIntervalUpdateSchema,
} from '@ilex/shared';
import { TranslatePipe } from '@ngx-translate/core';
import { HlmButton } from '@ui/button';
import { HlmCardImports } from '@ui/card';
import { HlmRadioGroupImports } from '@ui/radio-group';
import { HlmSkeleton } from '@ui/skeleton';
import { Formatter } from '../../../shared/format/formatter';
import { FieldErrors } from '../../../shared/forms/field-errors';
import { FormErrors } from '../../../shared/forms/form-errors';
import { toSubmissionErrors } from '../../../shared/forms/submission-errors';
import { GeneralPageStore } from './general-page-store';

/** Settings → General: app-wide settings, for now how often the live data updates. */
@Component({
  selector: 'ilex-general-page',
  imports: [
    FieldErrors,
    FormErrors,
    FormField,
    FormRoot,
    HlmButton,
    HlmCardImports,
    HlmRadioGroupImports,
    HlmSkeleton,
    TranslatePipe,
  ],
  providers: [GeneralPageStore],
  templateUrl: './general-page.html',
})
export class GeneralPage {
  protected readonly generalPageStore = inject(GeneralPageStore);
  protected readonly formatter = inject(Formatter);
  protected readonly intervals = LIVE_INTERVALS_MS;

  /** The saved value, again after each load or save. */
  private readonly model = linkedSignal<LiveIntervalUpdate>(() => ({
    liveIntervalMs: this.generalPageStore.settings()?.liveIntervalMs ?? DEFAULT_LIVE_INTERVAL_MS,
  }));
  protected readonly form = form(
    this.model,
    (path) => validateStandardSchema(path, liveIntervalUpdateSchema),
    {
      submission: {
        action: async (field) => {
          try {
            await this.generalPageStore.saveLiveInterval(field().value().liveIntervalMs);
          } catch (error) {
            return toSubmissionErrors(error, field);
          }
          return undefined;
        },
      },
    },
  );

  protected unchanged(): boolean {
    return this.model().liveIntervalMs === this.generalPageStore.settings()?.liveIntervalMs;
  }
}

import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AppSettings } from '@ilex/shared';
import { toast } from '@spartan-ng/brain/sonner';
import { firstValueFrom, of, throwError } from 'rxjs';
import { AuthStore } from '../../../core/auth/auth-store';
import { fakeAuthApi, OWNER } from '../../../core/auth/testing';
import { LanguageService } from '../../../core/i18n/language';
import { SettingsApi } from '../../../core/settings/settings-api';
import { stubScreenWidth } from '../../../layout/testing';
import { GeneralPage } from './general-page';

async function render(
  load = () => of<AppSettings>({ liveIntervalMs: 2000 }),
  language: 'en' | 'ar' = 'en',
) {
  const auth = fakeAuthApi({ user: OWNER });
  const api = {
    settings: vi.fn(load),
    changeLiveInterval: vi.fn(({ liveIntervalMs }: AppSettings) => of({ liveIntervalMs })),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), auth.provider, { provide: SettingsApi, useValue: api }],
  });
  await TestBed.inject(AuthStore).load();
  await firstValueFrom(TestBed.inject(LanguageService).setLanguage(language));
  const fixture = TestBed.createComponent(GeneralPage);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const radio = (seconds: string) =>
    [...el.querySelectorAll('label')]
      .find((label) => label.textContent!.trim().replace(/[\u2066\u2069]/g, '') === seconds)!
      .querySelector<HTMLInputElement>('input[type="radio"]')!;
  const choose = async (seconds: string) => {
    radio(seconds).click();
    await fixture.whenStable();
  };
  const saveButton = () =>
    [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === 'Save')!;
  const save = async () => {
    saveButton().click();
    await fixture.whenStable();
  };
  return { fixture, el, api, radio, choose, saveButton, save };
}

describe('GeneralPage', () => {
  let restoreScreen: () => void;
  beforeEach(() => (restoreScreen = stubScreenWidth(1440)));
  afterEach(() => {
    restoreScreen();
    vi.restoreAllMocks();
  });

  it('shows the five choices with the saved one picked, and the note', async () => {
    const { el, radio } = await render();
    const labels = [...el.querySelectorAll('label')].map((l) => l.textContent!.trim());
    expect(labels).toEqual(['0.5 s', '1 s', '2 s', '5 s', '10 s']);
    expect(radio('2 s').checked).toBe(true);
    expect(el.textContent).toContain('Containers and processes update at most once a second.');
  });

  it('saves only when changed, then says so', async () => {
    const success = vi.spyOn(toast, 'success');
    const { api, choose, saveButton, save } = await render();
    expect(saveButton().disabled).toBe(true);
    await choose('0.5 s');
    expect(saveButton().disabled).toBe(false);
    await save();
    expect(api.changeLiveInterval).toHaveBeenCalledWith({ liveIntervalMs: 500 });
    expect(success).toHaveBeenCalledWith('Saved. Live data now updates at the new pace.');
    expect(saveButton().disabled).toBe(true);
  });

  it('shows the server’s refusal and keeps the choice', async () => {
    const success = vi.spyOn(toast, 'success');
    const { el, api, radio, choose, save } = await render();
    api.changeLiveInterval.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 503,
            error: { message: 'The setting could not be changed', code: 'audit_unavailable' },
          }),
      ),
    );
    await choose('10 s');
    await save();
    expect(el.textContent).toContain("couldn't be recorded in the audit log");
    expect(radio('10 s').checked).toBe(true);
    expect(success).not.toHaveBeenCalled();
  });

  it('shows a refused choice under the choices', async () => {
    const { el, api, choose, save } = await render();
    api.changeLiveInterval.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: {
              message: 'Validation failed',
              errors: [
                { field: 'liveIntervalMs', code: 'custom', message: 'validation.optionInvalid' },
              ],
            },
          }),
      ),
    );
    await choose('5 s');
    await save();
    expect(el.textContent).toContain('Choose one of the options');
  });

  it('says when the settings can’t be loaded', async () => {
    const { el } = await render(() => throwError(() => new HttpErrorResponse({ status: 500 })));
    expect(el.querySelector('[role="alert"]')!.textContent).toContain(
      "The settings couldn't be loaded.",
    );
  });

  it('stacks the choices two to a row on a phone', async () => {
    restoreScreen();
    restoreScreen = stubScreenWidth(375);
    const { el } = await render();
    const group = el.querySelector('hlm-radio-group')!;
    expect(group.classList).toContain('grid-cols-2');
    expect(group.classList).toContain('sm:grid-cols-5');
  });

  it('keeps the seconds left to right, with Latin digits, in Arabic', async () => {
    const { el } = await render(undefined, 'ar');
    const labels = [...el.querySelectorAll('label')].map((l) => l.textContent!.trim());
    expect(labels[0]).toBe('\u20660.5 s\u2069');
  });
});

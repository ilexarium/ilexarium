import { Component } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { toast } from '@spartan-ng/brain/sonner';
import { of, Subject, throwError } from 'rxjs';
import { AppsApi } from '../../../core/apps/apps-api';
import { testApp, testContainer, testDetails, testStarted } from '../../../core/apps/testing';
import { AuthStore } from '../../../core/auth/auth-store';
import { fakeAuthApi, OWNER } from '../../../core/auth/testing';
import { BackupsApi } from '../../../core/backups/backups-api';
import { LinuxSessionStore } from '../../../core/linux/linux-session-store';
import { MonitoringStore } from '../../../core/monitoring/monitoring-store';
import { RealtimeService } from '../../../core/realtime/realtime-service';
import { fakeSockets } from '../../../core/realtime/testing';
import { APP_ICON_ENCODER } from '../app-icon-dialog/app-icon-encoder';
import { AppPage } from './app-page';

@Component({ template: '' })
class Elsewhere {}

const ICON_AT = '2026-11-28T12:00:00.000Z';
const ownIcon = `/api/app-icons/music?v=${new Date(ICON_AT).getTime()}`;

async function setup({ signedIn = true, withContainers = true, withIcon = false } = {}) {
  const auth = fakeAuthApi({ user: OWNER });
  const sockets = fakeSockets();
  const appsApi = {
    icons: vi.fn(() => of({ icons: withIcon ? [{ name: 'music', updatedAt: ICON_AT }] : [] })),
    setIcon: vi.fn(() => of({ name: 'music', updatedAt: ICON_AT })),
    removeIcon: vi.fn(() => of(undefined)),
    templates: vi.fn(() => of([])),
    details: vi.fn(() =>
      signedIn
        ? of(
            withContainers
              ? testDetails('music')
              : testDetails('music', { app: testApp('music', { state: 'none', containers: [] }) }),
          )
        : throwError(
            () =>
              new HttpErrorResponse({
                status: 403,
                error: { message: 'x', code: 'linux_session_required' },
              }),
          ),
    ),
    task: vi.fn(() => of({ task: null })),
    removal: vi.fn(() =>
      of({
        items: [{ kind: 'settings', path: '/home/anna/apps/music', bytes: null, outside: false }],
      }),
    ),
    remove: vi.fn(() => of(testStarted('music', { action: 'down' }))),
    update: vi.fn(() => of(testStarted('music', { action: 'update' }))),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'apps', component: Elsewhere },
        { path: 'apps/:name', component: AppPage },
        { path: 'containers/:name/logs', component: Elsewhere },
      ]),
      auth.provider,
      sockets.provider,
      { provide: AppsApi, useValue: appsApi },
      { provide: BackupsApi, useValue: {} },
      {
        provide: APP_ICON_ENCODER,
        useValue: async (file: Blob) => {
          if (file.type !== 'image/png') throw new Error('Not a picture');
          return new Blob(['icon'], { type: 'image/webp' });
        },
      },
      {
        provide: LinuxSessionStore,
        useValue: { asPerson$: vi.fn((action: () => unknown) => action()), check: vi.fn() },
      },
    ],
  });
  await TestBed.inject(AuthStore).load();
  TestBed.inject(RealtimeService).connect();
  // The shell's part: the live monitoring, followed for the whole session.
  TestBed.inject(MonitoringStore).watch();
  const socket = sockets.latest();
  socket.open();
  const harness = await RouterTestingHarness.create();
  const visit = async (url: string) => {
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
    return harness.routeNativeElement!;
  };
  const el = await visit('/apps/music');
  socket.receive({
    event: 'containers:snapshot',
    data: {
      dockerAvailable: true,
      containers: [
        ...(withContainers ? [testContainer('music-web-1', 'music')] : []),
        testContainer('other-1', 'other'),
      ],
      history: {},
    },
  });
  await harness.fixture.whenStable();
  const settle = () => harness.fixture.whenStable();
  return { el, appsApi, harness, settle, visit, router: TestBed.inject(Router) };
}

const trigger = (el: HTMLElement, name: string) =>
  [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) =>
    tab.textContent!.includes(name),
  )!;
const panel = (el: HTMLElement) => el.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])');

const headerIcon = (el: HTMLElement) =>
  el.querySelector<HTMLImageElement>('ilex-app-header img')?.getAttribute('src') ?? null;
const menuItem = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) =>
    item.textContent!.includes(name),
  );
const dialogButton = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (button) => button.textContent!.trim() === name,
  );
const chooseFile = (file: File) => {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
};

describe('AppPage', () => {
  const { createObjectURL, revokeObjectURL } = URL;
  beforeEach(() => {
    Object.assign(URL, { createObjectURL: () => 'blob:icon', revokeObjectURL: vi.fn() });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  it('Change icon…: a chosen picture shown on the tile, saved, then in the header', async () => {
    const { el, appsApi, settle } = await setup();
    const success = vi.spyOn(toast, 'success').mockReturnValue(0);
    expect(headerIcon(el)).toBeNull();
    el.querySelector<HTMLButtonElement>('button[aria-label="More for music"]')!.click();
    await vi.waitFor(() => expect(menuItem('Change icon')).toBeDefined());
    menuItem('Change icon')!.click();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    expect(dialogButton('Save')!.disabled).toBe(true);
    expect(dialogButton('Use the default icon')).toBeUndefined();

    chooseFile(new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"] [role="alert"]')!.textContent).toContain(
        'isn’t a picture',
      ),
    );
    chooseFile(new File(['png'], 'logo.png', { type: 'image/png' }));
    await vi.waitFor(() =>
      expect(document.querySelector('[data-icon-preview]')!.getAttribute('src')).toMatch(/^blob:/),
    );
    dialogButton('Save')!.click();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(appsApi.setIcon).toHaveBeenCalledWith('music', expect.any(Blob));
    expect(success).toHaveBeenCalledWith('Icon saved.');
    await settle();
    expect(headerIcon(el)).toBe(ownIcon);
  });

  it('with an icon of its own: shown, and Use the default icon takes it away', async () => {
    const { el, appsApi, settle } = await setup({ withIcon: true });
    vi.spyOn(toast, 'success').mockReturnValue(0);
    expect(headerIcon(el)).toBe(ownIcon);
    el.querySelector<HTMLButtonElement>('button[aria-label="More for music"]')!.click();
    await vi.waitFor(() => expect(menuItem('Change icon')).toBeDefined());
    menuItem('Change icon')!.click();
    await vi.waitFor(() => expect(dialogButton('Use the default icon')).toBeDefined());
    expect(document.querySelector('[data-icon-preview]')!.getAttribute('src')).toBe(ownIcon);
    dialogButton('Use the default icon')!.click();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    expect(appsApi.removeIcon).toHaveBeenCalledWith('music');
    await settle();
    expect(headerIcon(el)).toBeNull();
  });

  it('no Change icon without a container in Docker: it couldn’t be kept', async () => {
    const { el } = await setup({ withContainers: false });
    el.querySelector<HTMLButtonElement>('button[aria-label="More for music"]')!.click();
    await vi.waitFor(() => expect(menuItem('Change icon')).toBeDefined());
    expect(menuItem('Change icon')!.disabled).toBe(true);
  });

  it('a save answered after the dialog was closed and opened again leaves the new one alone', async () => {
    const { el, appsApi, settle } = await setup();
    vi.spyOn(toast, 'success').mockReturnValue(0);
    const answer = new Subject<{ name: string; updatedAt: string }>();
    appsApi.setIcon.mockReturnValueOnce(answer);
    const openDialog = async () => {
      el.querySelector<HTMLButtonElement>('button[aria-label="More for music"]')!.click();
      await vi.waitFor(() => expect(menuItem('Change icon')).toBeDefined());
      menuItem('Change icon')!.click();
      await vi.waitFor(() => expect(dialogButton('Cancel')).toBeDefined());
    };
    await openDialog();
    chooseFile(new File(['png'], 'logo.png', { type: 'image/png' }));
    await vi.waitFor(() => expect(dialogButton('Save')!.disabled).toBe(false));
    dialogButton('Save')!.click();
    dialogButton('Cancel')!.click();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await openDialog();
    expect(dialogButton('Saving…')!.disabled).toBe(true);
    answer.next({ name: 'music', updatedAt: ICON_AT });
    answer.complete();
    await settle();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(dialogButton('Save')).toBeDefined();
    expect(headerIcon(el)).toBe(ownIcon);
  });

  it('says why an icon wasn’t saved and stays open', async () => {
    const { el, appsApi } = await setup();
    const error = vi.spyOn(toast, 'error').mockReturnValue(0);
    appsApi.setIcon.mockReturnValueOnce(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 404,
            error: { message: 'x', code: 'app_not_in_docker' },
          }),
      ),
    );
    el.querySelector<HTMLButtonElement>('button[aria-label="More for music"]')!.click();
    await vi.waitFor(() => expect(menuItem('Change icon')).toBeDefined());
    menuItem('Change icon')!.click();
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    chooseFile(new File(['png'], 'logo.png', { type: 'image/png' }));
    await vi.waitFor(() => expect(dialogButton('Save')!.disabled).toBe(false));
    dialogButton('Save')!.click();
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    expect(error.mock.calls[0][0]).toContain('Docker has no container of this app');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(dialogButton('Save')!.disabled).toBe(false);
  });

  it('opens on Overview: its header, its own containers with a link to their logs', async () => {
    const { el } = await setup();
    expect(el.querySelector('ilex-app-header h2')!.textContent).toContain('music');
    expect(trigger(el, 'Overview').getAttribute('aria-selected')).toBe('true');
    const overview = panel(el)!;
    expect(overview.textContent).toContain('music-web-1');
    expect(overview.textContent).not.toContain('other-1');
    expect(overview.querySelector('a[href="/containers/music-web-1/logs"]')).not.toBeNull();
    expect(overview.textContent).toContain('Update');
  });

  it('keeps the tab in the URL, without reading the app again', async () => {
    const { el, appsApi, router, settle, visit } = await setup();
    trigger(el, 'Settings').click();
    await settle();
    expect(router.url).toBe('/apps/music?tab=settings');
    expect(panel(el)!.querySelector('#compose-file')).not.toBeNull();
    expect(appsApi.details).toHaveBeenCalledTimes(1);
    trigger(el, 'Overview').click();
    await settle();
    expect(router.url).toBe('/apps/music');
    // Straight to a tab from its link.
    const again = await visit('/apps/music?tab=settings');
    expect(trigger(again, 'Settings').getAttribute('aria-selected')).toBe('true');
  });

  it('shows the save bar only while there are changes; Discard takes it away', async () => {
    const { visit, settle } = await setup();
    const el = await visit('/apps/music?tab=settings');
    expect(el.querySelector('[data-save-bar]')).toBeNull();
    const env = el.querySelector<HTMLTextAreaElement>('#env-file')!;
    env.value = 'VERSION=1.28\n';
    env.dispatchEvent(new Event('input'));
    await settle();
    const bar = el.querySelector<HTMLElement>('[data-save-bar]')!;
    expect(bar.className).toContain('sticky bottom-0');
    expect(bar.textContent).toContain('Unsaved changes');
    [...bar.querySelectorAll('button')].find((b) => b.textContent!.includes('Discard'))!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(el.querySelector('[data-save-bar]')).toBeNull();
    });
  });

  it('without a Linux sign-in: the header and the containers still, the sign-in where the files are needed', async () => {
    const { el, settle } = await setup({ signedIn: false });
    expect(el.querySelector('ilex-app-header h2')!.textContent).toContain('music');
    // Its folder from Docker's labels.
    expect(el.querySelector('ilex-app-header')!.textContent).toContain('~/apps/music');
    expect(panel(el)!.textContent).toContain('music-web-1');
    expect(panel(el)!.querySelector('[role="alert"]')!.textContent).toContain('Sign in');
    trigger(el, 'Settings').click();
    await settle();
    expect(panel(el)!.querySelector('[role="alert"]')!.textContent).toContain('Sign in');
    expect(panel(el)!.querySelector('#compose-file')).toBeNull();
  });

  it('removes from the header’s menu: a plain confirmation, then only down — no list to tick', async () => {
    const { el, appsApi } = await setup();
    expect(el.querySelector('[data-files-left]')).toBeNull();
    el.querySelector<HTMLButtonElement>('button[aria-label="More for music"]')!.click();
    await vi.waitFor(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull());
    [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
      .find((item) => item.textContent!.includes('Remove'))!
      .click();
    await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).not.toBeNull());
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Its files and data stay');
    expect(dialog.querySelector('input')).toBeNull();
    expect(appsApi.removal).not.toHaveBeenCalled();
    [...dialog.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent!.trim() === 'Remove')!
      .click();
    await vi.waitFor(() =>
      expect(appsApi.remove).toHaveBeenCalledWith('music', '/home/anna/apps/music'),
    );
    await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).toBeNull());
  });

  it('without containers: its files still here, Delete files… opens the list to tick', async () => {
    const { el, appsApi, settle } = await setup({ withContainers: false });
    const section = el.querySelector<HTMLElement>('[data-files-left]')!;
    expect(section.textContent).toContain('Its files are still here');
    [...section.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent!.includes('Delete files'))!
      .click();
    await settle();
    await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).not.toBeNull());
    expect(appsApi.removal).toHaveBeenCalledWith('music', '/home/anna/apps/music');
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alertdialog"] input[type="checkbox"]')).not.toBeNull(),
    );
    [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
      .find((b) => b.textContent!.includes('Cancel'))!
      .click();
    await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).toBeNull());
  });

  it('Update asks first, saying the backup state; Update in the dialog starts it', async () => {
    const { el, appsApi } = await setup();
    [...el.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent!.trim() === 'Update')!
      .click();
    await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).not.toBeNull());
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Not in the backups');
    expect(appsApi.update).not.toHaveBeenCalled();
    [...dialog.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent!.trim() === 'Update')!
      .click();
    await vi.waitFor(() =>
      expect(appsApi.update).toHaveBeenCalledWith('music', '/home/anna/apps/music'),
    );
  });
});

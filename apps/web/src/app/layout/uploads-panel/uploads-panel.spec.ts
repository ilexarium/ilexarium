import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { AuthStore } from '../../core/auth/auth-store';
import { fakeAuthApi, OWNER } from '../../core/auth/testing';
import { FilesApi } from '../../core/files/files-api';
import { UploadsStore } from '../../core/files/uploads-store';
import { stubScreenWidth } from '../testing';
import { UploadsPanel } from './uploads-panel';

const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const dialogButton = (text: string) =>
  [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => b.textContent!.includes(text));
const file = (name: string) => new File([name], name);
const taken = () =>
  throwError(
    () => new HttpErrorResponse({ status: 409, error: { message: 'x', code: 'file_exists' } }),
  );
/** `count` files in `name`, each in its own subfolder `sub<i>`. */
const tree = (name: string, count: number) => ({
  name,
  folders: [name],
  files: Array.from({ length: count }, (_, i) => ({
    file: file(`f${i}.txt`),
    path: `${name}/sub${i}/f${i}.txt`,
  })),
});

async function render() {
  const auth = fakeAuthApi({ user: OWNER });
  const api = {
    upload: vi.fn((_folder: string, _file: File, _replace: boolean) => of(1)),
    newFolder: vi.fn(() => of(undefined)),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), auth.provider, { provide: FilesApi, useValue: api }],
  });
  await TestBed.inject(AuthStore).load();
  const fixture = TestBed.createComponent(UploadsPanel);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const store = TestBed.inject(UploadsStore);
  const leaving = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { fixture, el, api, store, leaving };
}

describe('UploadsPanel', () => {
  let restoreScreen: () => void;
  beforeEach(() => (restoreScreen = stubScreenWidth(1440)));
  afterEach(() => {
    restoreScreen();
    document.querySelectorAll('.cdk-overlay-container').forEach((e) => e.remove());
  });

  it('shows nothing without uploads', async () => {
    const { el } = await render();
    expect(el.querySelector('section')).toBeNull();
  });

  it('counts the files with their progress; once all are there, a close button clears the list', async () => {
    const { el, api, store, fixture } = await render();
    const first = new Subject<number>();
    api.upload.mockReturnValueOnce(first);
    store.upload({ folder: '/home/anna', files: [file('a.txt'), file('b.txt')], replace: false });
    first.next(0.42);
    await fixture.whenStable();
    expect(el.querySelector('h2')!.textContent).toContain('Uploading 1 of 2');
    expect(el.textContent).toContain('42%');
    expect(el.textContent).toContain('Waiting');
    expect(el.querySelector('li [dir="ltr"]')!.textContent).toBe('a.txt');
    expect(el.querySelector('button[aria-label="Close the list of uploads"]')).toBeNull();
    first.complete();
    await fixture.whenStable();
    expect(el.querySelector('h2')!.textContent).toContain('Uploads finished');
    expect(el.textContent).toContain('Uploaded');
    el.querySelector<HTMLButtonElement>('button[aria-label="Close the list of uploads"]')!.click();
    await fixture.whenStable();
    expect(el.querySelector('section')).toBeNull();
  });

  it('a failed file is marked', async () => {
    const { el, api, store, fixture } = await render();
    api.upload.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 403, error: { message: 'x' } })),
    );
    store.upload({ folder: '/', files: [file('a.txt')], replace: false });
    await fixture.whenStable();
    expect(el.textContent).toContain('Failed');
  });

  it('the list hides and shows again', async () => {
    const { el, api, store, fixture } = await render();
    api.upload.mockReturnValueOnce(new Subject<number>());
    store.upload({ folder: '/', files: [file('a.txt')], replace: false });
    await fixture.whenStable();
    const toggle = el.querySelector<HTMLButtonElement>('button[aria-label="Hide the uploads"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    toggle.click();
    await fixture.whenStable();
    expect(el.querySelector<HTMLElement>('ul')!.hidden).toBe(true);
    expect(toggle.getAttribute('aria-label')).toBe('Show the uploads');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('on a phone: across the bottom; on wider screens: in the end corner', async () => {
    restoreScreen();
    restoreScreen = stubScreenWidth(375);
    const { el, api, store, fixture } = await render();
    api.upload.mockReturnValueOnce(new Subject<number>());
    store.upload({ folder: '/', files: [file('a.txt')], replace: false });
    await fixture.whenStable();
    const panel = el.querySelector('section')!;
    expect(panel.classList).toContain('inset-x-0');
    expect(panel.classList).toContain('sm:end-4');
    expect(panel.classList).toContain('sm:w-96');
    expect(panel.className).not.toMatch(/\b(left|right)-/);
  });

  it('asks before replacing taken names, showing where; Replace uploads them again', async () => {
    const { api, store, fixture } = await render();
    api.upload.mockReturnValueOnce(
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { message: 'x', code: 'file_exists' } }),
      ),
    );
    const notes = file('notes.txt');
    store.upload({ folder: '/home/anna', files: [notes], replace: false });
    await vi.waitFor(() => expect(dialog()?.textContent).toContain('Replace notes.txt?'));
    expect(dialog()!.textContent).toContain('/home/anna/notes.txt');
    dialogButton('Replace')!.click();
    expect(api.upload).toHaveBeenLastCalledWith('/home/anna', notes, true, false);
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await fixture.whenStable();
  });

  it('kept: nothing more uploaded', async () => {
    const { api, store } = await render();
    api.upload.mockReturnValue(
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { message: 'x', code: 'file_exists' } }),
      ),
    );
    store.upload({ folder: '/srv', files: [file('one.txt'), file('two.txt')], replace: false });
    await vi.waitFor(() => expect(dialog()?.textContent).toContain('Replace these files?'));
    expect(dialogButton('Replace all')).toBeTruthy();
    dialogButton('Skip all')!.click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(store.clashes()).toEqual([]);
    expect(api.upload).toHaveBeenCalledTimes(2);
  });

  it('leaving the site asks first, only while a file uploads', async () => {
    const { api, store, fixture, leaving } = await render();
    expect(leaving()).toBe(false);
    const running = new Subject<number>();
    api.upload.mockReturnValueOnce(running);
    store.upload({ folder: '/', files: [file('a.txt')], replace: false });
    await fixture.whenStable();
    expect(leaving()).toBe(true);
    running.complete();
    await fixture.whenStable();
    expect(leaving()).toBe(false);
  });

  it('a folder: one row with its files counted and one bar', async () => {
    const { el, api, store, fixture } = await render();
    const second = new Subject<number>();
    api.upload.mockReturnValueOnce(of(1)).mockReturnValueOnce(second);
    store.upload({ folder: '/home/anna', tree: tree('photos', 1240), replace: false });
    await fixture.whenStable();
    expect(el.querySelectorAll('#uploads-panel-list > li')).toHaveLength(1);
    expect(el.querySelector('h2')!.textContent).toContain('Uploading 1 of 1');
    expect(el.textContent).toContain('photos');
    expect(el.textContent).toContain('1 of 1,240 files');
    expect(el.querySelectorAll('hlm-progress')).toHaveLength(1);
    second.complete();
    await fixture.whenStable();
  });

  it('a folder’s failed files: counted, named when expanded, the first 20 and how many more', async () => {
    const { el, api, store, fixture } = await render();
    api.upload.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 403, error: { message: 'x' } })),
    );
    store.upload({ folder: '/srv', tree: tree('docs', 23), replace: false });
    await fixture.whenStable();
    const details = el.querySelector('details')!;
    expect(details.querySelector('summary')!.textContent).toContain('23 failed');
    const names = [...details.querySelectorAll('li')].map((li) => li.textContent!.trim());
    expect(names).toHaveLength(21);
    expect(names[0]).toBe('docs/sub0/f0.txt');
    expect(names[20]).toBe('and 3 more');
    expect(el.textContent).toContain('0 of 23 files');
  });

  it('many taken names: the first 10 paths with their subfolders, and how many more', async () => {
    const { api, store } = await render();
    api.upload.mockImplementation(() => taken());
    store.upload({ folder: '/home/anna', tree: tree('photos', 12), replace: false });
    await vi.waitFor(() => expect(dialog()?.textContent).toContain('Replace these files?'));
    const paths = [...dialog()!.querySelectorAll('code')].map((c) => c.textContent);
    expect(paths).toHaveLength(10);
    expect(paths[0]).toBe('/home/anna/photos/sub0/f0.txt');
    expect(dialog()!.textContent).toContain('and 2 more');
    api.upload.mockImplementation(() => of(1));
    dialogButton('Replace all')!.click();
    expect(api.upload).toHaveBeenLastCalledWith(
      '/home/anna/photos/sub11',
      expect.objectContaining({ name: 'f11.txt' }),
      true,
      false,
    );
    await vi.waitFor(() => expect(dialog()).toBeNull());
  });
});

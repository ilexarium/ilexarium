import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BackupRestore } from '@ilex/shared';
import type { ItemLabel } from '../backups.model';
import { KeptPrevious } from './kept-previous';

const ITEM = '0193a000-0000-7000-8000-0000000000e2';

const restore = (change: Partial<BackupRestore> = {}): BackupRestore => ({
  id: '0193a000-0000-7000-8000-0000000000e1',
  itemId: ITEM,
  archive: 'a',
  targetPath: null,
  setAside: ['/srv/docs.before-restore-20261129-112815'],
  setAsideDeleted: false,
  appWasRunning: false,
  warnings: [],
  status: 'succeeded',
  phase: 'done',
  errorCode: null,
  startedAt: '2026-11-26T10:00:00.000Z',
  finishedAt: '2026-11-26T10:01:00.000Z',
  output: [],
  ...change,
});

@Component({
  imports: [KeptPrevious],
  template: `<ilex-kept-previous
    [restores]="restores()"
    [labels]="labels()"
    [pending]="pending()"
    (discard)="discarded.push($event)"
  />`,
})
class Host {
  readonly restores = signal<BackupRestore[]>([]);
  readonly labels = signal(new Map<string, ItemLabel>([[ITEM, { text: '/srv/docs', ltr: true }]]));
  readonly pending = signal<string[]>([]);
  readonly discarded: string[] = [];
}

async function show(restores: BackupRestore[], labels?: Map<string, ItemLabel>) {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.restores.set(restores);
  if (labels) fixture.componentInstance.labels.set(labels);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, button: () => el.querySelector<HTMLButtonElement>('button') };
}

describe('KeptPrevious', () => {
  it('names the item, lists what it set aside, and deletes it on a click', async () => {
    const { fixture, el, button } = await show([restore()]);
    expect(el.textContent).toContain('/srv/docs');
    expect(el.querySelector('code')!.textContent).toBe('/srv/docs.before-restore-20261129-112815');
    expect(el.querySelector('code')!.getAttribute('dir')).toBe('ltr');
    button()!.click();
    expect(fixture.componentInstance.discarded).toEqual([restore().id]);
    fixture.componentInstance.pending.set([restore().id]);
    await fixture.whenStable();
    expect(button()!.disabled).toBe(true);
  });

  it('an item whose backups were deleted: said so; one not named yet: no guess', async () => {
    const deleted = await show([restore({ itemId: null })]);
    expect(deleted.el.textContent).toContain('Backups deleted');
    const unnamed = await show([restore()], new Map());
    expect(unnamed.el.textContent).not.toContain('Backups deleted');
  });

  it('succeeded with warnings: asks for a check before deleting', async () => {
    const { el } = await show([restore({ warnings: ['/srv/docs/x: not in this backup'] })]);
    expect(el.textContent).toContain('Check the restored folders');
  });

  it('interrupted: the folders may be incomplete, nothing offered for deletion', async () => {
    const { el, button } = await show([restore({ status: 'interrupted' })]);
    expect(el.textContent).toContain('may be incomplete');
    expect(button()).toBeNull();
  });
});

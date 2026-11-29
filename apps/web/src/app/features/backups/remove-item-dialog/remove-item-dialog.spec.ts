import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BackupItem } from '@ilex/shared';
import { testItem } from '../../../core/backups/testing';
import type { ItemLabel, ItemRemoval, ItemRow } from '../backups.model';
import { RemoveItemDialog } from './remove-item-dialog';

const ITEM = '0193a000-0000-7000-8000-000000000003';

const row = (change: Partial<BackupItem> = {}): ItemRow => ({
  item: testItem({ id: ITEM, path: '/srv/ilex/docs', ...change }),
  name: null,
  icon: null,
});

@Component({
  imports: [RemoveItemDialog],
  template: `<ilex-remove-item-dialog
    [labels]="labels"
    [unfinishedRestore]="unfinished"
    (remove)="removals.push($event)"
  />`,
})
class Host {
  readonly dialog = viewChild.required(RemoveItemDialog);
  readonly labels = new Map<string, ItemLabel>([[ITEM, { text: '/srv/ilex/docs', ltr: true }]]);
  readonly removals: ItemRemoval[] = [];
  unfinished: string[] = [];
}

const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]')!;
const confirm = (text: string) =>
  [...dialog().querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!.click();

async function open(item: ItemRow, unfinished: string[] = []) {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.unfinished = unfinished;
  await fixture.whenStable();
  fixture.componentInstance.dialog().open(item);
  await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).not.toBeNull());
  return fixture;
}

describe('RemoveItemDialog', () => {
  afterEach(() => document.querySelectorAll('[role="alertdialog"]').forEach((d) => d.remove()));

  it('removes an item, keeping its backups unless asked', async () => {
    const fixture = await open(row());
    expect(dialog().textContent).toContain('Stop backing up /srv/ilex/docs?');
    expect(dialog().textContent).toContain('existing backups are kept');
    confirm('Remove');
    await fixture.whenStable();
    expect(fixture.componentInstance.removals).toEqual([{ itemId: ITEM, deleteArchives: false }]);
  });

  it('deletes its backups too when ticked', async () => {
    const fixture = await open(row());
    dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    await fixture.whenStable();
    confirm('Delete backups');
    await fixture.whenStable();
    expect(fixture.componentInstance.removals).toEqual([{ itemId: ITEM, deleteArchives: true }]);
  });

  it('only deletes the backups of an item removed earlier', async () => {
    const fixture = await open(row({ removed: true }));
    expect(dialog().textContent).toContain("This can't be undone.");
    expect(dialog().querySelector('input[type="checkbox"]')).toBeNull();
    confirm('Delete backups');
    await fixture.whenStable();
    expect(fixture.componentInstance.removals).toEqual([{ itemId: ITEM, deleteArchives: true }]);
  });

  it('warns before deleting the backups of an item whose unfinished restore keeps the previous version', async () => {
    const fixture = await open(row(), [ITEM]);
    expect(dialog().textContent).not.toContain('may be the only whole copy');
    dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    await fixture.whenStable();
    expect(dialog().textContent).toContain('may be the only whole copy');
  });
});

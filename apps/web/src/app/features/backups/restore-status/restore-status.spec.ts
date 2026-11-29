import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BackupRestore } from '@ilex/shared';
import { RestoreStatus } from './restore-status';

const restore = (change: Partial<BackupRestore> = {}): BackupRestore => ({
  id: '0193a000-0000-7000-8000-0000000000d1',
  itemId: '0193a000-0000-7000-8000-0000000000d2',
  archive: 'a',
  targetPath: null,
  setAside: [],
  setAsideDeleted: false,
  appWasRunning: false,
  warnings: [],
  status: 'running',
  phase: 'restoring',
  errorCode: null,
  startedAt: '2026-10-14T10:00:00.000Z',
  finishedAt: null,
  output: [],
  ...change,
});

@Component({
  imports: [RestoreStatus],
  template: `<ilex-restore-status
    [restore]="restore()"
    [note]="note()"
    (discard)="discarded = discarded + 1"
    (apply)="applies = applies + 1"
  />`,
})
class Host {
  readonly restore = signal(restore());
  readonly note = signal<string | null>(null);
  discarded = 0;
  applies = 0;
}

async function show(change: Partial<BackupRestore>, note: string | null = null) {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.restore.set(restore(change));
  fixture.componentInstance.note.set(note);
  await fixture.whenStable();
  return fixture;
}

const text = (fixture: { nativeElement: HTMLElement }) => fixture.nativeElement.textContent!;

describe('RestoreStatus', () => {
  it('shows the phase and output while it runs', async () => {
    const fixture = await show({ phase: 'stopping', output: ['stopping immich'] });
    expect(text(fixture)).toContain('Stopping the app…');
    expect(fixture.nativeElement.querySelector('pre')!.textContent).toContain('stopping immich');
  });

  it('a restore into a folder: where it went', async () => {
    const fixture = await show({ status: 'succeeded', phase: 'done', targetPath: '/home/anna/r' });
    expect(text(fixture)).toContain('Restored.');
    expect(text(fixture)).toContain('/home/anna/r');
    expect(fixture.nativeElement.querySelector('pre')).toBeNull();
  });

  it('back where it was: the template’s note, and the previous version until deleted', async () => {
    const fixture = await show(
      {
        status: 'succeeded',
        phase: 'done',
        setAside: ['/home/anna/apps/immich/data.before-restore'],
      },
      'backups.restore.succeeded',
    );
    expect(fixture.nativeElement.querySelector('[role="note"]')).not.toBeNull();
    expect(text(fixture)).toContain('data.before-restore');
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Delete previous version')!
      .click();
    expect(fixture.componentInstance.discarded).toBe(1);
  });

  it('an interrupted restore: where the previous version is, and that the folders may be incomplete', async () => {
    const fixture = await show({
      status: 'interrupted',
      phase: 'restoring',
      setAside: ['/home/anna/apps/immich/data.before-restore'],
    });
    expect(text(fixture)).toContain('The restore was interrupted.');
    expect(text(fixture)).toContain('may be incomplete');
    expect(text(fixture)).toContain('data.before-restore');
    expect(text(fixture)).not.toContain('Delete previous version');
  });

  it('an app that was running: offers to apply the restored settings', async () => {
    const fixture = await show({
      status: 'succeeded',
      phase: 'done',
      appWasRunning: true,
      output: ['/srv/extra: not in this backup, left as it is'],
    });
    const apply = () =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Apply the restored settings',
      );
    apply()!.click();
    expect(fixture.componentInstance.applies).toBe(1);
    // What it said along the way, folded away.
    expect(fixture.nativeElement.querySelector('details')!.textContent).toContain(
      'not in this backup',
    );
    fixture.componentInstance.restore.set(restore({ status: 'succeeded', appWasRunning: false }));
    await fixture.whenStable();
    expect(apply()).toBeUndefined();
    // Its backups deleted since: nothing left to apply it to.
    fixture.componentInstance.restore.set(
      restore({ status: 'succeeded', appWasRunning: true, itemId: null }),
    );
    await fixture.whenStable();
    expect(apply()).toBeUndefined();
  });

  it('says it failed, with its output', async () => {
    const fixture = await show({
      status: 'failed',
      output: ['borg: no such archive'],
      targetPath: '/home/anna/r',
    });
    expect(fixture.nativeElement.querySelector('[role="alert"]')!.textContent).toContain(
      'The restore failed.',
    );
    expect(text(fixture)).toContain('borg: no such archive');
    expect(text(fixture)).not.toContain('Restored to');
  });

  it('succeeded with warnings: lists them, and asks for a check before deleting', async () => {
    const fixture = await show({
      status: 'succeeded',
      phase: 'done',
      setAside: ['/srv/data.before-restore-20261116-120000'],
      warnings: ['/srv/data/shared: chmod: Operation not permitted'],
    });
    const alert = fixture.nativeElement.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('Restored, with warnings');
    expect(alert.textContent).toContain('/srv/data/shared: chmod');
    expect(text(fixture)).not.toContain('Restored.');
    expect(text(fixture)).toContain('Check the restored folders before you delete');
  });

  it('no warnings: no check asked for before deleting', async () => {
    const fixture = await show({
      status: 'succeeded',
      phase: 'done',
      setAside: ['/srv/data.before-restore-20261116-120000'],
    });
    expect(text(fixture)).toContain('Restored.');
    expect(text(fixture)).not.toContain('Check the restored folders');
  });

  it('failed while putting it back: the previous version is kept, not offered for deletion', async () => {
    const fixture = await show({
      status: 'failed',
      errorCode: 'borg_failed',
      setAside: ['/srv/data.before-restore-20261116-120000'],
    });
    expect(text(fixture)).toContain('/srv/data.before-restore-20261116-120000');
    expect(text(fixture)).not.toContain('Delete previous version');
  });

  it('restored, but the app didn’t start again: the previous version can be deleted', async () => {
    const fixture = await show({
      status: 'failed',
      errorCode: 'service_not_restarted',
      setAside: ['/srv/data.before-restore-20261116-120000'],
    });
    expect(text(fixture)).toContain('Delete previous version');
  });
});

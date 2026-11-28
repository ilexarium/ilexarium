import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StatusDot } from './status-dot';
import type { DotTone } from './status-dot.model';

@Component({
  imports: [StatusDot],
  template: `<ilex-status-dot [tone]="tone()">Running</ilex-status-dot>`,
})
class Host {
  readonly tone = signal<DotTone>('live');
}

describe('StatusDot', () => {
  it('is a still dot in its tone, whatever the tone; the word is the text', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const dot = () => el.querySelector('[aria-hidden="true"]')!.className;
    expect(el.textContent!.trim()).toBe('Running');
    expect(dot()).toContain('text-light-ok');
    expect(dot()).not.toContain('animate');
    fixture.componentInstance.tone.set('fail');
    await fixture.whenStable();
    expect(dot()).toContain('text-light-fail');
    expect(dot()).not.toContain('animate');
  });
});

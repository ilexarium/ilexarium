import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { undo } from '@codemirror/commands';
import { CodeEditor } from './code-editor';
import { editorView, typeText } from './testing';

@Component({
  imports: [CodeEditor],
  template: `<span id="file-label">compose.yml</span>
    <p id="file-hint">Esc, then Tab</p>
    <ilex-code-editor
      id="file"
      [language]="language()"
      [labelledBy]="label()"
      describedBy="file-hint"
      [value]="value()"
      [disabled]="disabled()"
      (changed)="changes.push($event)"
    />`,
})
class Host {
  readonly value = signal('services:\n  web:\n    image: nginx:1.27\n');
  readonly disabled = signal(false);
  readonly language = signal<'yaml' | 'plain'>('yaml');
  readonly label = signal('file-label');
  readonly changes: string[] = [];
}

async function render() {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, host: fixture.componentInstance, view: () => editorView(el, '#file') };
}

describe('CodeEditor', () => {
  it('shows the text left to right with line numbers, named by its label and the hint', async () => {
    const { el, view } = await render();
    expect(view().state.doc.toString()).toBe('services:\n  web:\n    image: nginx:1.27\n');
    expect(el.querySelector('#file [dir="ltr"] .cm-editor')).not.toBeNull();
    expect(el.querySelector('.cm-lineNumbers')).not.toBeNull();
    const content = el.querySelector('.cm-content')!;
    expect(content.getAttribute('role')).toBe('textbox');
    expect(content.getAttribute('aria-labelledby')).toBe('file-label');
    expect(content.getAttribute('aria-describedby')).toBe('file-hint');
    expect(content.getAttribute('spellcheck')).toBe('false');
  });

  it('highlights the YAML keys', async () => {
    const { el } = await render();
    const key = [...el.querySelectorAll('.cm-line span')].find((s) => s.textContent === 'image');
    expect(key?.className).toMatch(/\S/);
  });

  it('emits each edit', async () => {
    const { host, view } = await render();
    typeText(view(), 'services: {}\n');
    expect(host.changes).toEqual(['services: {}\n']);
  });

  it('a new value from outside replaces the text without emitting, and undo never brings back the old one', async () => {
    const { fixture, host, view } = await render();
    typeText(view(), 'edited\n');
    host.value.set('discarded back\n');
    await fixture.whenStable();
    expect(view().state.doc.toString()).toBe('discarded back\n');
    expect(host.changes).toEqual(['edited\n']);
    expect(undo(view())).toBe(false);
    expect(view().state.doc.toString()).toBe('discarded back\n');
  });

  it('the value it emitted coming back changes nothing: undo still works', async () => {
    const { fixture, host, view } = await render();
    typeText(view(), 'edited\n');
    host.value.set('edited\n');
    await fixture.whenStable();
    expect(undo(view())).toBe(true);
  });

  it('replaced while focused: the cursor and focus stay', async () => {
    const { fixture, host, view } = await render();
    view().focus();
    view().dispatch({ selection: { anchor: 10 } });
    host.value.set('services:\n  app:\n    image: nginx:1.27\n');
    await fixture.whenStable();
    expect(view().state.selection.main.head).toBe(10);
    expect(view().hasFocus).toBe(true);
  });

  it('follows a new language and label', async () => {
    const { fixture, el, host } = await render();
    expect(el.querySelectorAll('.cm-line span').length).toBeGreaterThan(0);
    host.language.set('plain');
    host.label.set('other-label');
    await fixture.whenStable();
    expect(el.querySelectorAll('.cm-line span').length).toBe(0);
    expect(el.querySelector('.cm-content')!.getAttribute('aria-labelledby')).toBe('other-label');
  });

  it('disabled: read-only and dimmed, and editable again after', async () => {
    const { fixture, el, host, view } = await render();
    host.disabled.set(true);
    await fixture.whenStable();
    expect(view().state.readOnly).toBe(true);
    expect(el.querySelector('.cm-content')!.getAttribute('contenteditable')).toBe('false');
    expect(el.querySelector('#file [dir="ltr"]')!.className).toContain('opacity-50');
    host.disabled.set(false);
    await fixture.whenStable();
    expect(view().state.readOnly).toBe(false);
    expect(el.querySelector('.cm-content')!.getAttribute('contenteditable')).toBe('true');
  });
});

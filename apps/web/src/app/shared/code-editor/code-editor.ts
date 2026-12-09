import {
  Component,
  DestroyRef,
  type ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { yaml } from '@codemirror/lang-yaml';
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { CODE_EDITOR_HIGHLIGHT, CODE_EDITOR_THEME } from './code-editor.constants';
import type { CodeLanguage } from './code-editor.model';

/**
 * A text file in CodeMirror. Text replaced from outside (loaded, discarded, changed by a form)
 * starts the editor afresh — without emitting `changed`, and with an empty undo history, so undo
 * never brings back text that was replaced. The cursor and focus stay where they were.
 */
@Component({
  selector: 'ilex-code-editor',
  // min-w-0: in a grid or flex parent the editor would otherwise be at least as wide as its
  // longest line, widening the page; this way long lines scroll inside the editor.
  host: { class: 'block min-w-0' },
  templateUrl: './code-editor.html',
})
export class CodeEditor {
  readonly value = input.required<string>();
  readonly disabled = input(false);
  readonly language = input<CodeLanguage>('plain');
  /** The visible label's id: a contenteditable can't be named by `<label for>`. */
  readonly labelledBy = input.required<string>();
  readonly describedBy = input<string | null>(null);
  /** The height when nearly empty; the editor grows with its text. */
  readonly rows = input(8);
  readonly changed = output<string>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private readonly editable = new Compartment();
  private view: EditorView | null = null;

  constructor() {
    afterNextRender(() => {
      this.view = new EditorView({
        parent: this.host().nativeElement,
        state: this.createState(untracked(this.value)),
      });
    });
    effect(() => {
      const value = this.value();
      if (this.view && value !== this.view.state.doc.toString()) this.restart(value);
    });
    effect(() => {
      this.language();
      this.labelledBy();
      this.describedBy();
      this.rows();
      if (this.view) this.restart(this.view.state.doc.toString());
    });
    effect(() => {
      const disabled = this.disabled();
      this.view?.dispatch({ effects: this.editable.reconfigure(editableWhen(!disabled)) });
    });
    inject(DestroyRef).onDestroy(() => this.view?.destroy());
  }

  focus(): void {
    this.view?.focus();
  }

  private restart(doc: string): void {
    const view = this.view!;
    const focused = view.hasFocus;
    const head = view.state.selection.main.head;
    view.setState(this.createState(doc));
    view.dispatch({ selection: { anchor: Math.min(head, doc.length) } });
    if (focused) view.focus();
  }

  private createState(doc: string): EditorState {
    const { language, labelledBy, describedBy, rows, disabled } = untracked(() => ({
      language: this.language(),
      labelledBy: this.labelledBy(),
      describedBy: this.describedBy(),
      rows: this.rows(),
      disabled: this.disabled(),
    }));
    return EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        EditorState.tabSize.of(2),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        language === 'yaml' ? yaml() : [],
        syntaxHighlighting(CODE_EDITOR_HIGHLIGHT),
        CODE_EDITOR_THEME,
        EditorView.theme({ '.cm-content, .cm-gutter': { minHeight: `${rows * 1.2 + 1}rem` } }),
        EditorView.contentAttributes.of({
          'aria-labelledby': labelledBy,
          ...(describedBy && { 'aria-describedby': describedBy }),
          spellcheck: 'false',
          autocorrect: 'off',
          autocapitalize: 'off',
        }),
        this.editable.of(editableWhen(!disabled)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) this.changed.emit(update.state.doc.toString());
        }),
      ],
    });
  }
}

function editableWhen(on: boolean): Extension {
  return [EditorView.editable.of(on), EditorState.readOnly.of(!on)];
}

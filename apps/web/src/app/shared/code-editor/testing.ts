import { EditorView } from '@codemirror/view';

/** The CodeMirror view inside an `ilex-code-editor`, found by a selector for the component. */
export function editorView(root: ParentNode, selector: string): EditorView {
  const dom = root.querySelector<HTMLElement>(`${selector} .cm-editor`);
  const view = dom && EditorView.findFromDOM(dom);
  if (!view) throw new Error(`No editor at ${selector}`);
  return view;
}

/** Replaces the whole text as a person would by typing (emits `changed`). */
export function typeText(view: EditorView, text: string): void {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    userEvent: 'input.type',
  });
}

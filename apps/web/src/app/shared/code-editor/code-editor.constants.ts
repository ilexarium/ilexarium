import { HighlightStyle } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

/** Only theme tokens, so both themes and the theme switch follow without rebuilding the editor. */
export const CODE_EDITOR_THEME = EditorView.theme({
  '&': {
    color: 'var(--foreground)',
    backgroundColor: 'transparent',
    fontSize: '0.75rem',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { padding: '0.5rem 0', caretColor: 'var(--foreground)' },
  '.cm-line': { padding: '0 0.625rem' },
  '.cm-gutters': {
    backgroundColor: 'var(--muted)',
    color: 'var(--muted-foreground)',
    border: 'none',
    borderInlineEnd: '1px solid var(--border)',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    paddingInlineStart: '0.75rem',
    paddingInlineEnd: '0.5rem',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLine': {
    backgroundColor: 'color-mix(in oklch, var(--muted) 55%, transparent)',
  },
  '&.cm-focused .cm-activeLineGutter': {
    backgroundColor: 'var(--accent)',
    color: 'var(--accent-foreground)',
  },
  // CodeMirror draws the cursor as a left border; the editor is always left to right.
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--foreground)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'color-mix(in oklch, var(--primary) 28%, transparent)' },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'color-mix(in oklch, var(--primary) 22%, transparent)',
    outline: '1px solid color-mix(in oklch, var(--primary) 60%, transparent)',
  },
  '&.cm-focused .cm-nonmatchingBracket': { color: 'var(--destructive)' },
});

/** Each colour is at least 4.5:1 on the page and cards, in both themes. */
export const CODE_EDITOR_HIGHLIGHT = HighlightStyle.define([
  { tag: tags.definition(tags.propertyName), color: 'var(--primary)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--info)' },
  { tag: [tags.labelName, tags.typeName, tags.keyword], color: 'var(--warning)' },
  { tag: tags.lineComment, color: 'var(--muted-foreground)', fontStyle: 'italic' },
  {
    tag: [tags.meta, tags.separator, tags.punctuation, tags.squareBracket, tags.brace],
    color: 'var(--muted-foreground)',
  },
]);

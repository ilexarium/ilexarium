/** What the dialog does with the picture when saved. `url`: the preview (an object URL). */
export type PictureChange =
  { kind: 'keep' } | { kind: 'set'; picture: Blob; url: string } | { kind: 'remove' };

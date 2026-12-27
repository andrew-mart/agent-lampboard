// @ts-check
// A text edited on the page, whichever editor it is in, or in none yet. An editor is loaded and made in a while, on a slow line
// in seconds, and meanwhile the text may come anew from elsewhere, another editor may be chosen, or none be wanted any more.
// The editor it is in stays until the next has come, to go on typing in, and if that does not come: a page still open from
// before an update of the viewer is refused one it has not loaded yet. The editor asked for last is the one that stays, with the
// text as it is by then; one that comes after that is let go of. The text stays when its editor goes, as it was typed.
import { whyPartIsMissing } from './ask-viewer.js';

/**
 * What an editor has to do for that.
 * @typedef {object} TextEditor
 * @property {() => string} text — as it was given until something is typed in it, however the editor itself writes a text:
 *   what was only read is not to be saved. Its lines stay broken as they were
 * @property {(text: string) => void} replace — with one come from elsewhere: there is nothing to undo then
 * @property {() => void} dispose
 */

/**
 * @template {TextEditor} Editor
 * @typedef {object} EditedText
 * @property {() => string} now — the text as typed by now
 * @property {() => Editor | undefined} editor — the one it is in; none until the first has come
 * @property {(text: string) => void} replace — with one come from elsewhere
 * @property {(make: (text: string) => Promise<Editor>) => Promise<Editor | undefined>} editIn — put into an editor made for it,
 *   in place of the one it is in; none comes of it if another was asked for meanwhile, or none is wanted any more. Rejects if
 *   that one, still wanted, cannot be made
 * @property {() => void} letGo — taken out of its editor
 */

/** Said where an editor was asked for that cannot be made. */
export const editorIsMissing = `The editor could not load: ${whyPartIsMissing}.`;

/**
 * @template {TextEditor} Editor
 * @param {string} text
 * @returns {EditedText<Editor>}
 */
export function createEditedText(text) {
  /** The text while it is in no editor. */
  let kept = text;
  /** @type {Editor | undefined} */
  let editor;
  /** How often an editor was asked for, or let go of: one made for an earlier time is not wanted. */
  let turn = 0;

  const now = () => (editor === undefined ? kept : editor.text());
  const letGo = () => {
    turn += 1;
    kept = now();
    // as it goes it may tell that the cursor has left it: the text is not in it by then
    const gone = editor;
    editor = undefined;
    gone?.dispose();
  };
  return {
    now,
    editor: () => editor,
    replace(next) {
      kept = next;
      editor?.replace(next);
    },
    async editIn(make) {
      turn += 1;
      const mine = turn;
      const given = now();
      const made = await make(given).catch((error) => {
        if (mine === turn) throw error;
        return undefined; // nobody waits for it any more
      });
      if (made === undefined || mine !== turn) {
        made?.dispose();
        return undefined;
      }
      const text = now();
      if (text !== given) made.replace(text);
      const before = editor;
      editor = made;
      before?.dispose();
      return made;
    },
    letGo,
  };
}

/**
 * What an editor has written, its lines broken as in the text it was given. The editors write \n alone: a file of Windows
 * lines would have every one of them changed.
 * @param {string} given
 * @param {string} written
 */
export function withLinesOf(given, written) {
  return given.includes('\r\n') ? written.replaceAll('\n', '\r\n') : written;
}

// @ts-check
// The file panel's trail: the steps its reader went through, the last of them on the screen and the one before it where
// Back leads. Nothing is kept beside the trail that could disagree with it: the list at the left of a file is the one
// behind the file on the trail, and × closes for good the document the trail ends with. The module also keeps the
// documents, which are the files and notes shown. The latest come first, they stay once the panel is put away, and the
// browser keeps them over a reload.
import { count, isRecord, text } from '../model/narrow.js';

/** @typedef {import('./file-links.js').FileTarget} FileTarget */

/**
 * How far something was read. A file shows drawn as a document or as its source; a list and a note are always drawn.
 * @typedef {{ view: 'document' | 'source', scrollTop: number }} ReadingPlace
 */

/**
 * isEdited: the file's text was being edited when it was left, and Back opens it in the editor again. runsScripts: the
 * HTML page ran its scripts when it was left, and Back runs them again.
 * @typedef {{ kind: 'file', target: FileTarget, place?: ReadingPlace | undefined, isEdited?: boolean, runsScripts?: boolean }} FileStep
 */

/**
 * A note is drawn as a list is. session: the session it was opened from.
 * @template List
 * @typedef {{ kind: 'note', id: string, session: string, list: List, place?: ReadingPlace | undefined }} NoteStep
 */

/**
 * @template List
 * @typedef {{ kind: 'list', list: List, place?: ReadingPlace | undefined }} ListStep
 */

/**
 * What the panel shows, or showed on the way. place: where it was left, and where it is shown from when it comes back. A
 * step without one is shown from its beginning, a file from its line.
 * @template List
 * @typedef {FileStep | NoteStep<List> | ListStep<List>} Step
 */

/**
 * A note the browser kept over a reload. Only its name is known, and the page has to open it again.
 * @typedef {{ kind: 'note', id: string, session: string, list: undefined, name: string, place?: ReadingPlace | undefined }} NoteKept
 */

/**
 * @template List
 * @typedef {FileStep | NoteStep<List> | NoteKept} Doc
 */

/**
 * A document as the browser keeps it. The name is what its card shows.
 * @typedef {{ key: string, kind: 'file', name: string, path: string, line: number | undefined, endLine: number | undefined, place: ReadingPlace | undefined }
 *   | { key: string, kind: 'note', name: string, id: string, session: string, place: ReadingPlace | undefined }} KeptDoc
 */

/** @typedef {{ read: () => unknown, write: (docs: readonly KeptDoc[]) => void }} KeptDocs — where the browser keeps them */

/**
 * What the panel has to draw.
 * @template List
 * @typedef {object} PanelNow
 * @property {Step<List> | undefined} shown — what is on the screen: nothing while the panel is put away. It stays the same
 *   object until something else is shown.
 * @property {string | undefined} doc — the key of the document shown. A list has none.
 * @property {List | undefined} beside — the list that stands at the left of the file shown
 * @property {readonly Step<List>[]} behind — the steps Back leads through, the nearest last
 */

/**
 * The ways into the panel, on within it and out of it. Each of them notes where the reader is in what is shown, keeps the
 * documents, and tells the panel once.
 * @template List
 * @typedef {object} PanelTrail
 * @property {(step: Step<List>) => void} open — Shows something opened from outside the panel. The way back starts over,
 *   but a list that stands beside the file shown stays there for another file. A note opens where it was last read.
 * @property {(step: Step<List>) => void} follow — Follows a link in what is shown, and Back returns to it. A link to the
 *   very file shown is no step: that file is shown again.
 * @property {(step: Step<List>, line: number) => void} jump — Follows a name on `line` of the file shown. Back returns to
 *   that file; if its text was being edited, at `line`.
 * @property {(step: Step<List>) => void} pick — Shows what was picked in a list, whether that list is shown or stands
 *   beside the file shown. Back returns to the list.
 * @property {(list: ListStep<List>) => void} instead — Shows a folder's files, because the file shown turned out to be that
 *   folder. The way back is the one the folder would have had, and the file is no document any more.
 * @property {() => void} back — Returns to the step before, where it was left.
 * @property {() => void} putAway — Shows nothing. The documents stay.
 * @property {() => void} closeForGood — Shows nothing and forgets the document that was shown. A list closed so takes no
 *   document with it.
 * @property {(key: string) => void} forget — Forgets a document. If it is the one shown, the panel is put away.
 * @property {() => PanelNow<List>} now
 * @property {() => readonly (Doc<List> & { key: string, name: string })[]} docs — The documents, the latest first. A key is
 *   "file:" and a path, or "note:" and an id.
 * @property {() => readonly List[]} lists — The lists and notes that the reader can come to: on the screen, a step back, or
 *   put away among the documents. Each is told once.
 */

/** No more documents are kept than these: the earliest go. */
const mostDocs = 8;
/** Back leads through no more steps than these: the earliest go. */
const mostBehind = 50;

/**
 * @template {{ name: () => string, beside: boolean }} List — beside: whether it stays beside a file picked in it
 * @param {object} panel
 * @param {KeptDocs} panel.kept
 * @param {() => { place: ReadingPlace | undefined, isEdited: boolean, runsScripts: boolean }} panel.reader — how what
 *   is shown is read now. There is no place while it is not drawn, and while its text is edited.
 * @param {() => void} panel.changed — called when something else is to be shown, or the way back or the documents changed
 * @param {(list: List) => void} panel.gone — called with a list or a note once its reader can come to it no more
 * @returns {PanelTrail<List>}
 */
export function createPanelTrail({ kept, reader, changed, gone }) {
  /** @type {readonly Step<List>[]} */
  let steps = [];
  /** @type {readonly Doc<List>[]} */
  let docs = docsKept(kept.read());

  /** The document shown. A list is none. */
  const documentShown = () => {
    const shown = steps.at(-1);
    return shown?.kind === 'list' ? undefined : shown;
  };
  const keyShown = () => {
    const shown = documentShown();
    return shown === undefined ? undefined : keyOf(shown);
  };
  /** @param {string} key */
  const placeKept = (key) => docs.find((doc) => keyOf(doc) === key)?.place;

  const lists = () => {
    const found = [...steps, ...docs].map((one) => (one.kind === 'file' ? undefined : one.list));
    return [...new Set(found)].filter((list) => list !== undefined);
  };
  /** The lists and notes the reader could come to so far. @type {readonly List[]} */
  let had = [];
  /** Tells the panel of a step, and of what it left behind for good. */
  const tell = () => {
    const has = lists();
    const left = had.filter((list) => !has.includes(list));
    had = has;
    changed();
    for (const list of left) gone(list);
  };

  /** Notes how what is shown was read, on its step and with its document. */
  const leave = () => {
    const shown = steps.at(-1);
    if (shown === undefined) return;
    const { place = shown.place, isEdited, runsScripts } = reader();
    steps = [...steps.slice(0, -1), shown.kind === 'file' ? { ...shown, place, isEdited, runsScripts } : { ...shown, place }];
    const key = keyShown();
    if (key !== undefined && place !== shown.place) docs = docs.map((doc) => (keyOf(doc) === key ? { ...doc, place } : doc));
  };
  /** @param {(steps: readonly Step<List>[]) => readonly Step<List>[]} next — makes the trail from now on out of the one so far */
  const go = (next) => {
    const before = docs;
    leave();
    steps = shortened(next(steps));
    const shown = documentShown();
    if (shown !== undefined) {
      const key = keyOf(shown);
      docs = [asRead(shown), ...docs.filter((doc) => keyOf(doc) !== key)].slice(0, mostDocs);
    }
    if (docs !== before) kept.write(docs.map(toKeep));
    tell();
  };
  /**
   * Forgets a document, whose step is on the trail no more.
   * @param {string | undefined} key
   * @param {readonly Step<List>[]} trail — from now on
   */
  const letGo = (key, trail) => {
    steps = trail;
    docs = docs.filter((doc) => keyOf(doc) !== key);
    kept.write(docs.map(toKeep));
    tell();
  };
  const putAway = () => go(() => []);

  return {
    open: (step) =>
      go((left) => {
        if (step.kind === 'note') return [{ ...step, place: placeKept(keyOf(step)) }];
        const beside = step.kind === 'file' ? listBeside(left) : undefined;
        return beside === undefined ? [step] : [beside, step];
      }),
    follow: (step) => go((left) => [...(isSameFile(left.at(-1), step) ? left.slice(0, -1) : left), step]),
    jump: (step, line) =>
      go((left) => {
        const from = left.at(-1);
        if (from?.kind !== 'file' || !from.isEdited) return [...left, step];
        return [...left.slice(0, -1), { ...from, target: { ...from.target, line, endLine: undefined } }, step];
      }),
    pick: (step) => go((left) => [...left.slice(0, left.findLastIndex((one) => one.kind === 'list') + 1), step]),
    instead(list) {
      // a list opened from outside has no other beside it: the one here stood there for the file
      const behind = steps.length === 2 && listBeside(steps) !== undefined ? [] : steps.slice(0, -1);
      letGo(keyShown(), [...behind, list]);
    },
    back() {
      if (steps.length > 1) go((left) => left.slice(0, -1));
    },
    putAway,
    closeForGood() {
      const key = keyShown();
      if (key === undefined) putAway();
      else letGo(key, []);
    },
    forget(key) {
      // a file is still there once its card is closed, and Back may lead to it; a note may have been removed
      const others = steps.filter((step) => step.kind !== 'note' || keyOf(step) !== key);
      letGo(key, key === keyShown() ? [] : others);
    },
    now: () => ({ shown: steps.at(-1), doc: keyShown(), beside: listBeside(steps)?.list, behind: steps.slice(0, -1) }),
    docs: () => docs.map((doc) => ({ ...doc, key: keyOf(doc), name: docName(doc) })),
    lists,
  };
}

/**
 * The name of a document: a file's own, or the one a note has now.
 * @param {FileStep | { kind: 'note', list: { name: () => string } } | NoteKept} doc
 * @returns {string}
 */
export function docName(doc) {
  if (doc.kind === 'file') return doc.target.path.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? doc.target.path;
  return doc.list === undefined ? doc.name : doc.list.name();
}

/**
 * The document a step makes. Its card opens a file as it was last read, even if its text was being edited when it was left,
 * and a page with its scripts off.
 * @template List
 * @param {FileStep | NoteStep<List>} step
 * @returns {FileStep | NoteStep<List>}
 */
function asRead(step) {
  return step.kind === 'file' ? { kind: 'file', target: step.target, place: step.place } : step;
}

/** @param {FileStep | { kind: 'note', id: string }} doc */
function keyOf(doc) {
  return doc.kind === 'file' ? `file:${doc.target.path}` : `note:${doc.id}`;
}

/**
 * The list that stands at the left of the file shown. It is the nearest one behind the file, however many links were
 * followed since, if that one stays beside its files.
 * @template {{ beside: boolean }} List
 * @param {readonly Step<List>[]} steps
 * @returns {ListStep<List> | undefined}
 */
function listBeside(steps) {
  if (steps.at(-1)?.kind !== 'file') return undefined;
  const nearest = steps.findLast((step) => step.kind !== 'file');
  return nearest?.kind === 'list' && nearest.list.beside ? nearest : undefined;
}

/**
 * The trail without its earliest file once it is too long. The list that file was picked in stays, because the files after
 * it stand beside it; a list goes only when there are nothing but lists behind.
 * @template List
 * @param {readonly Step<List>[]} steps
 */
function shortened(steps) {
  const behind = steps.slice(0, -1);
  if (behind.length <= mostBehind) return steps;
  return steps.toSpliced(Math.max(0, behind.findIndex((step) => step.kind !== 'list')), 1);
}

/**
 * @param {Step<unknown> | undefined} first
 * @param {Step<unknown>} second
 */
function isSameFile(first, second) {
  if (first?.kind !== 'file' || second.kind !== 'file') return false;
  const [one, other] = [first.target, second.target];
  return one.path.replaceAll('\\', '/') === other.path.replaceAll('\\', '/') && one.line === other.line && one.endLine === other.endLine;
}

/**
 * @param {Doc<{ name: () => string }>} doc
 * @returns {KeptDoc}
 */
function toKeep(doc) {
  const [key, name] = [keyOf(doc), docName(doc)];
  if (doc.kind === 'note') return { key, kind: 'note', name, id: doc.id, session: doc.session, place: doc.place };
  const { path, line, endLine } = doc.target;
  return { key, kind: 'file', name, path, place: doc.place, line, endLine };
}

/**
 * Reads the documents the browser kept, and leaves out what is none.
 * @param {unknown} kept
 * @returns {(FileStep | NoteKept)[]}
 */
function docsKept(kept) {
  return Array.isArray(kept) ? kept.map(docKept).filter((doc) => doc !== undefined) : [];
}

/**
 * @param {unknown} kept
 * @returns {FileStep | NoteKept | undefined}
 */
function docKept(kept) {
  if (!isRecord(kept)) return undefined;
  const [path, id, session, name] = [text(kept.path), text(kept.id), text(kept.session), text(kept.name)];
  const place = placeRead(kept.place);
  if (kept.kind === 'file' && path !== undefined) return { kind: 'file', target: { path, line: count(kept.line), endLine: count(kept.endLine) }, place };
  if (kept.kind === 'note' && id !== undefined && session !== undefined && name !== undefined) return { kind: 'note', id, session, list: undefined, name, place };
  return undefined;
}

/**
 * @param {unknown} kept
 * @returns {ReadingPlace | undefined}
 */
function placeRead(kept) {
  if (!isRecord(kept) || (kept.view !== 'document' && kept.view !== 'source')) return undefined;
  const scrollTop = count(kept.scrollTop);
  return scrollTop === undefined || scrollTop < 0 ? undefined : { view: kept.view, scrollTop };
}

// @ts-check
// The file panel's trail: the steps its reader went through, the last of them on the screen and the one before it where
// Back leads. What a link in a document opened lies over that document, with all it led to by names and through lists: ×
// closes it alone, and the document shows again. Nothing is kept beside the trail that could disagree with it: the list at
// the left of a file is the one behind the file on the trail, what lies under it is the step the link was in, and × closes
// for good the document the trail ends with. The module also keeps the documents, which are the files and notes shown, and a
// branch's changes with the file they were left at. The latest come first, they stay once the panel is put away, and the
// browser keeps them over a reload.
import { count, isRecord, text } from '../model/narrow.js';

/**
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {import('./shown-change.js').ChangeTarget} ChangeTarget
 */

/**
 * How far something was read. A file shows drawn as a document or as its source; a list and a note are always drawn. Of a video
 * scrollTop is the second it was played to, of a file's change the line at its top.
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
 * What a branch changed in a file. It stands at the right of the list of changes, as a file does.
 * @template Change
 * @typedef {{ kind: 'change', change: Change, place?: ReadingPlace | undefined }} ChangeStep
 */

/**
 * What the panel shows, or showed on the way. place: where it was left, and where it is shown from when it comes back. A
 * step without one is shown from its beginning, a file from its line.
 * @template List
 * @template [Change=ChangeTarget]
 * @typedef {FileStep | ChangeStep<Change> | NoteStep<List> | ListStep<List>} Step
 */

/**
 * A step as the trail has it. visit: it tells this coming to the step from any other, for as long as the step is on the trail,
 * though how it was read is noted on it anew. isOver: a link in the step before led to it, and it lies over that one.
 * @template List
 * @template [Change=ChangeTarget]
 * @typedef {Step<List, Change> & { visit: number, isOver: boolean }} StepTaken
 */

/**
 * How what is drawn is read now. There is no place while its text is edited.
 * @typedef {{ place: ReadingPlace | undefined, isEdited: boolean, runsScripts: boolean }} Reading
 */

/**
 * A note the browser kept over a reload. Only its name is known, and the page has to open it again.
 * @typedef {{ kind: 'note', id: string, session: string, list: undefined, name: string, place?: ReadingPlace | undefined }} NoteKept
 */

/**
 * A list that is kept among the documents, a branch's changes, and what was changed in the file shown of it last, if one was. place:
 * where that was left, or else the list.
 * @template List
 * @template [Change=ChangeTarget]
 * @typedef {{ kind: 'changes', of: string, list: List, picked: Change | undefined, place?: ReadingPlace | undefined }} ChangesDoc
 */

/**
 * Such changes as the browser kept them over a reload. The panel has to ask for them again. path: of that file.
 * @typedef {{ kind: 'changes', of: string, list: undefined, name: string, path: string | undefined, place?: ReadingPlace | undefined }} ChangesKept
 */

/**
 * @template List
 * @template [Change=ChangeTarget]
 * @typedef {FileStep | NoteStep<List> | NoteKept | ChangesDoc<List, Change> | ChangesKept} Doc
 */

/**
 * A document as the browser keeps it. The name is what its card shows.
 * @typedef {{ key: string, kind: 'file', name: string, path: string, line: number | undefined, endLine: number | undefined, place: ReadingPlace | undefined }
 *   | { key: string, kind: 'note', name: string, id: string, session: string, place: ReadingPlace | undefined }
 *   | { key: string, kind: 'changes', name: string, of: string, path: string | undefined, place: ReadingPlace | undefined }} KeptDoc
 */

/** @typedef {{ read: () => unknown, write: (docs: readonly KeptDoc[]) => void }} KeptDocs — where the browser keeps them */

/**
 * What the panel has to draw.
 * @template List
 * @template [Change=ChangeTarget]
 * @typedef {object} PanelNow
 * @property {StepTaken<List, Change> | undefined} shown — what is on the screen: nothing while the panel is put away
 * @property {StepTaken<List, Change> | undefined} under — what it lies over: the document, or the list, with the link that led to it.
 *   Nothing for what was opened from outside, or picked in a list opened so
 * @property {string | undefined} doc — the key of the document shown: over a file's change that of the changes it is of. Another list
 *   has none.
 * @property {readonly string[]} docs — the keys of those on the panel: the one shown, the one under it, and the changes whose list
 *   stands beside
 * @property {List | undefined} beside — the list that stands at the left of the file shown, or of a file's change
 * @property {readonly StepTaken<List, Change>[]} behind — the steps Back leads through, the nearest last
 */

/**
 * The ways into the panel, on within it and out of it. Each of them notes where the reader is in what is shown and in what
 * lies under it, keeps the documents, and tells the panel once. Where a way is told a visit, it is that of the step it goes
 * from: the one under what is shown, seen beside it, may be gone from too. What it led to before is left then. With none
 * told it is the one shown.
 * @template List
 * @template [Change=ChangeTarget]
 * @typedef {object} PanelTrail
 * @property {(step: Step<List, Change>) => void} open — Shows something opened from outside the panel. The way back starts over,
 *   but a list that stands beside the file shown stays there for another file. A note opens where it was last read.
 * @property {(step: Step<List, Change>, from?: number) => void} follow — Follows a link: what it leads to lies over what the link is
 *   in, and Back returns there. A link to the very file it is in is no step: that file is shown again.
 * @property {(step: Step<List, Change>, how?: { from?: number | undefined, line?: number | undefined }) => void} jump — Goes on from a
 *   file by a name in it, or to a list of what has to do with it. It takes the file's place, and Back returns to the file; if
 *   its text was being edited, at `line`.
 * @property {(step: Step<List, Change>) => void} pick — Shows what was picked in a list, whether that list is shown or stands
 *   beside the file shown. Back returns to the list.
 * @property {(list: ListStep<List>) => void} instead — Shows a folder's files, because the file shown turned out to be that
 *   folder. The way back is the one the folder would have had, and the file is no document any more.
 * @property {(target: FileTarget, visit: number | undefined) => void} aim — Has the file of a step lead to another line from now on,
 *   and its document too: the fragment that it was opened for was found there. What is shown stays as it is.
 * @property {() => void} back — Returns to the step before, where it was left.
 * @property {(visit?: number) => void} putAway — Leaves what is shown, and shows what it lies over; nothing, if it lies over
 *   nothing. Told the visit of what lies under, it leaves that, and what is shown stays. The documents are kept.
 * @property {(visit?: number) => void} closeForGood — The same, and the document left is forgotten. A list closed so takes no
 *   document with it.
 * @property {() => void} clear — Shows nothing, whatever lies over what. The documents are kept.
 * @property {(key: string) => void} forget — Forgets a document. If it is the one shown, it is left as by putAway.
 * @property {() => void} noteNames — A document may have another name by now, a branch's changes once they are read: the browser keeps
 *   it under that.
 * @property {() => PanelNow<List, Change>} now
 * @property {() => readonly (Doc<List, Change> & { key: string, name: string })[]} docs — The documents, the latest first. A key is
 *   "file:" and a path, "note:" and an id, or "changes:" and what they are of.
 * @property {() => readonly List[]} lists — The lists and notes that the reader can come to: on the screen, a step back, or
 *   put away among the documents. Each is told once.
 */

/** No more documents are kept than these: the earliest go. */
const mostDocs = 8;
/** Back leads through no more steps than these: the earliest go. */
const mostBehind = 50;

/**
 * @template {{ name: () => string, beside: boolean, asDocument?: { of: string, name: () => string } | undefined }} List — beside: whether
 *   it stays beside a file picked in it. asDocument: for one that is kept among the documents, what tells it there from another, and
 *   the name on its card
 * @template {{ path: string }} [Change=ChangeTarget]
 * @param {object} panel
 * @param {KeptDocs} panel.kept
 * @param {(visit: number) => Reading | undefined} panel.reader — how a step is read now, none for one that is not drawn: what is
 *   shown is, and what lies under it may be
 * @param {() => void} panel.changed — called when something else is to be shown, or the way back or the documents changed
 * @param {(list: List) => void} panel.gone — called with a list or a note once its reader can come to it no more
 * @returns {PanelTrail<List, Change>}
 */
export function createPanelTrail({ kept, reader, changed, gone }) {
  /** @type {readonly StepTaken<List, Change>[]} */
  let steps = [];
  /** @type {readonly Doc<List, Change>[]} */
  let docs = docsKept(kept.read());
  const namesNow = () => JSON.stringify(docs.map(docName));
  /** The names that the browser has the documents under. */
  let namesKept = namesNow();
  const writeDown = () => {
    namesKept = namesNow();
    kept.write(docs.map(toKeep));
  };
  let visits = 0;
  /** @param {Step<List, Change>} step @param {{ isOver?: boolean | undefined }} [how] @returns {StepTaken<List, Change>} */
  const taken = (step, { isOver = false } = {}) => ({ ...step, visit: ++visits, isOver });

  /** The document that a step shows. @param {StepTaken<List, Change> | undefined} step */
  const docOf = (step) => step && docShownBy(step, steps);
  const keyShown = () => {
    const shown = docOf(steps.at(-1));
    return shown === undefined ? undefined : keyOf(shown);
  };
  /** The documents that some of the steps show, each once. @param {readonly (StepTaken<List, Change> | undefined)[]} some */
  const docsOf = (some) => {
    const shown = some.flatMap((step) => docOf(step) ?? []);
    return shown.filter((doc, at) => shown.findIndex((one) => keyOf(one) === keyOf(doc)) === at);
  };
  /** @param {string} key */
  const placeKept = (key) => docs.find((doc) => keyOf(doc) === key)?.place;

  const lists = () => {
    const found = [...steps, ...docs].map((one) => (one.kind === 'file' || one.kind === 'change' ? undefined : one.list));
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

  /** Notes how what is drawn was read, on its step and with its document. */
  const leave = () => {
    const drawn = [steps.at(-1), underLast(steps)];
    steps = steps.map((step) => {
      const read = drawn.includes(step) ? reader(step.visit) : undefined;
      if (read === undefined) return step;
      const { place = step.place, isEdited, runsScripts } = read;
      const shown = docOf(step);
      if (shown !== undefined && place !== step.place) docs = docs.map((doc) => (keyOf(doc) === keyOf(shown) ? { ...doc, place } : doc));
      return step.kind === 'file' ? { ...step, place, isEdited, runsScripts } : { ...step, place };
    });
  };
  /**
   * @param {(steps: readonly StepTaken<List, Change>[]) => readonly StepTaken<List, Change>[]} next — makes the trail from now on out of the one so far
   * @param {string} [forgotten] - a document kept no more
   */
  const go = (next, forgotten) => {
    const before = docs;
    leave();
    steps = shortened(next(steps));
    if (docs.some((doc) => keyOf(doc) === forgotten)) docs = docs.filter((doc) => keyOf(doc) !== forgotten);
    if (docOf(steps.at(-1)) !== undefined) {
      const here = docsOf([steps.at(-1), underLast(steps)]);
      const keys = here.map(keyOf);
      docs = [...here, ...docs.filter((doc) => !keys.includes(keyOf(doc)))].slice(0, mostDocs);
    }
    if (docs !== before) writeDown();
    tell();
  };
  /** The one gone from: the one shown, unless another is told. @param {number} [visit] */
  const leaving = (visit) => steps.find((step) => step.visit === visit) ?? steps.at(-1);

  return {
    open: (step) =>
      go((left) => {
        if (step.kind === 'note') return [taken({ ...step, place: placeKept(keyOf(step)) })];
        const beside = step.kind === 'file' ? listBeside(left) : undefined;
        return beside === undefined ? [taken(step)] : [beside, taken(step)];
      }),
    follow: (step, from) =>
      go((left) => {
        const way = upTo(left, from);
        const last = way.at(-1);
        if (isSameFile(last, step)) return [...way.slice(0, -1), taken(step, { isOver: last?.isOver })];
        return [...way, taken(step, { isOver: last !== undefined })];
      }),
    jump: (step, { from, line } = {}) =>
      go((left) => {
        const way = upTo(left, from);
        // from what lies under, beside the one shown: that stays there
        const next = taken(step, { isOver: way.length < left.length });
        const last = way.at(-1);
        if (last?.kind !== 'file' || !last.isEdited || line === undefined) return [...way, next];
        return [...way.slice(0, -1), { ...last, target: { ...last.target, line, endLine: undefined } }, next];
      }),
    pick: (step) => go((left) => [...left.slice(0, left.findLastIndex((one) => one.kind === 'list') + 1), taken(step)]),
    instead: (list) =>
      go((left) => {
        // a list opened from outside has no other beside it: the one here stood there for the file
        const behind = left.length === 2 && listBeside(left) !== undefined ? [] : left.slice(0, -1);
        return [...behind, taken(list, { isOver: left.at(-1)?.isOver })];
      }, keyShown()),
    aim(target, visit) {
      steps = steps.map((step) => (step.kind === 'file' && step.visit === visit ? { ...step, target } : step));
      const here = docsOf([steps.at(-1), underLast(steps)]);
      docs = docs.map((doc) => here.find((one) => keyOf(one) === keyOf(doc)) ?? doc);
      kept.write(docs.map(toKeep));
    },
    back() {
      if (steps.length > 1) go((left) => left.slice(0, -1));
    },
    putAway: (visit) => go((left) => without(left, visit)),
    closeForGood(visit) {
      const doc = docOf(leaving(visit));
      go((left) => without(left, visit), doc === undefined ? undefined : keyOf(doc));
    },
    clear: () => go(() => []),
    forget(key) {
      const isShown = key === keyShown();
      go((left) => {
        const rest = isShown ? without(left) : left;
        // a file is still there once its card is closed, and Back may lead to it; a note may have been removed
        return rest.filter((step) => step.kind !== 'note' || keyOf(step) !== key);
      }, key);
    },
    now() {
      return { shown: steps.at(-1), under: underLast(steps), doc: keyShown(), docs: docsOf([steps.at(-1), underLast(steps), listBeside(steps)]).map(keyOf), beside: listBeside(steps)?.list, behind: steps.slice(0, -1) };
    },
    noteNames() {
      if (namesNow() !== namesKept) writeDown();
    },
    docs: () => docs.map((doc) => ({ ...doc, key: keyOf(doc), name: docName(doc) })),
    lists,
  };
}

/**
 * The name of a document: a file's own, or the one that a note, or a branch's changes, have now.
 * @param {FileStep | NoteKept | ChangesKept | { kind: 'note' | 'changes', list: { name: () => string, asDocument?: { name: () => string } | undefined } }} doc
 * @returns {string}
 */
export function docName(doc) {
  if (doc.kind === 'file') return doc.target.path.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? doc.target.path;
  return doc.list === undefined ? doc.name : (doc.list.asDocument ?? doc.list).name();
}

/**
 * The document that a step shows, as its card is to open it: a file as it was last read, even if its text was being edited when it was
 * left, and a page with its scripts off. What was changed in a file is a part of the changes that it was come to from. A list is none,
 * unless it is kept as one.
 * @template {{ asDocument?: { of: string } | undefined }} List
 * @template Change
 * @param {StepTaken<List, Change>} step
 * @param {readonly StepTaken<List, Change>[]} steps — those that it is one of
 * @returns {FileStep | NoteStep<List> | ChangesDoc<List, Change> | undefined}
 */
function docShownBy(step, steps) {
  if (step.kind === 'file') return { kind: 'file', target: step.target, place: step.place };
  if (step.kind === 'note') return { kind: 'note', id: step.id, session: step.session, list: step.list, place: step.place };
  const lists = step.kind === 'list' ? [step] : steps.slice(0, steps.indexOf(step));
  const list = lists.flatMap((one) => (one.kind === 'list' && one.list.asDocument !== undefined ? one.list : [])).at(-1);
  if (list?.asDocument === undefined) return undefined;
  return { kind: 'changes', of: list.asDocument.of, list, picked: step.kind === 'change' ? step.change : undefined, place: step.place };
}

/** @param {FileStep | { kind: 'note', id: string } | { kind: 'changes', of: string }} doc */
function keyOf(doc) {
  if (doc.kind === 'file') return `file:${doc.target.path}`;
  return doc.kind === 'note' ? `note:${doc.id}` : `changes:${doc.of}`;
}

/**
 * Where on the trail stands what its last step lies over, -1 for nothing: the step before the last one that a link led to.
 * @param {readonly StepTaken<{ beside: boolean }, unknown>[]} steps
 */
function placeUnderLast(steps) {
  const at = steps.findLastIndex((step) => step.isOver) - 1;
  const under = steps[at];
  // with the document gone, a list that stands beside may be there: it has its place at the left, and nothing lies over it
  return under === undefined || (under.kind === 'list' && under.list.beside) ? -1 : at;
}

/**
 * @template {{ beside: boolean }} List
 * @template Change
 * @param {readonly StepTaken<List, Change>[]} steps
 * @returns {StepTaken<List, Change> | undefined}
 */
function underLast(steps) {
  return steps[placeUnderLast(steps)];
}

/**
 * The trail as far as a step on it; the whole of it if none is told, or it is gone.
 * @template List
 * @template Change
 * @param {readonly StepTaken<List, Change>[]} steps
 * @param {number | undefined} visit
 */
function upTo(steps, visit) {
  const at = steps.findIndex((step) => step.visit === visit);
  return at === -1 ? steps : steps.slice(0, at + 1);
}

/**
 * The trail once what it ends with is left, with all that lies over the same: what is under it shows, or nothing. Or, once
 * what is under it is left: what lay over that stays, and the list beside them.
 * @template {{ beside: boolean }} List
 * @template Change
 * @param {readonly StepTaken<List, Change>[]} steps
 * @param {number} [visit] - of the one left
 * @returns {readonly StepTaken<List, Change>[]}
 */
function without(steps, visit) {
  const at = placeUnderLast(steps);
  if (at === -1 || steps[at]?.visit !== visit) return steps.slice(0, at + 1);
  const beside = steps.slice(0, at).findLast((step) => !isOfFile(step));
  const over = steps.slice(at + 1).map((step, index) => (index === 0 ? { ...step, isOver: false } : step));
  return beside?.kind === 'list' && beside.list.beside ? [beside, ...over] : over;
}

/**
 * The list that stands at the left of the file shown, or of a file's change. It is the nearest one behind the file, however many
 * links were followed since, if that one stays beside its files.
 * @template {{ beside: boolean }} List
 * @template Change
 * @param {readonly StepTaken<List, Change>[]} steps
 * @returns {Extract<StepTaken<List, Change>, { kind: 'list' }> | undefined}
 */
function listBeside(steps) {
  const last = steps.at(-1);
  if (last === undefined || !isOfFile(last)) return undefined;
  const nearest = steps.findLast((step) => !isOfFile(step));
  return nearest?.kind === 'list' && nearest.list.beside ? nearest : undefined;
}

/** Whether a step shows a file, or what was changed in one. @param {{ kind: string }} step */
function isOfFile({ kind }) {
  return kind === 'file' || kind === 'change';
}

/**
 * The trail without its earliest file once it is too long. The list that file was picked in stays, because the files after
 * it stand beside it; a list goes only when there are nothing but lists behind.
 * @template List
 * @template Change
 * @param {readonly StepTaken<List, Change>[]} steps
 */
function shortened(steps) {
  const behind = steps.slice(0, -1);
  if (behind.length <= mostBehind) return steps;
  return steps.toSpliced(Math.max(0, behind.findIndex((step) => step.kind !== 'list')), 1);
}

/**
 * @param {Step<unknown, unknown> | undefined} first
 * @param {Step<unknown, unknown>} second
 */
function isSameFile(first, second) {
  if (first?.kind !== 'file' || second.kind !== 'file') return false;
  const [one, other] = [first.target, second.target];
  return one.path.replaceAll('\\', '/') === other.path.replaceAll('\\', '/') && one.line === other.line && one.endLine === other.endLine;
}

/**
 * @param {Doc<{ name: () => string }, { path: string }>} doc
 * @returns {KeptDoc}
 */
function toKeep(doc) {
  const [key, name] = [keyOf(doc), docName(doc)];
  if (doc.kind === 'changes') return { key, kind: 'changes', name, of: doc.of, path: doc.list === undefined ? doc.path : doc.picked?.path, place: doc.place };
  if (doc.kind === 'note') return { key, kind: 'note', name, id: doc.id, session: doc.session, place: doc.place };
  const { path, line, endLine } = doc.target;
  return { key, kind: 'file', name, path, place: doc.place, line, endLine };
}

/**
 * Reads the documents the browser kept, and leaves out what is none.
 * @param {unknown} kept
 * @returns {(FileStep | NoteKept | ChangesKept)[]}
 */
function docsKept(kept) {
  return Array.isArray(kept) ? kept.map(docKept).filter((doc) => doc !== undefined) : [];
}

/**
 * @param {unknown} kept
 * @returns {FileStep | NoteKept | ChangesKept | undefined}
 */
function docKept(kept) {
  if (!isRecord(kept)) return undefined;
  const [path, id, session, name, of] = [text(kept.path), text(kept.id), text(kept.session), text(kept.name), text(kept.of)];
  const place = placeRead(kept.place);
  if (kept.kind === 'file' && path !== undefined) return { kind: 'file', target: { path, line: count(kept.line), endLine: count(kept.endLine) }, place };
  if (kept.kind === 'note' && id !== undefined && session !== undefined && name !== undefined) return { kind: 'note', id, session, list: undefined, name, place };
  if (kept.kind === 'changes' && of !== undefined && name !== undefined) return { kind: 'changes', of, list: undefined, name, path, place };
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

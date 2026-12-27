// @ts-check
// Notes of a project folder, written in markdown beside its sessions: every session in the folder — Claude Code's or
// Codex's — shows the same ones, the latest written first.
import { hash53 } from './hash.js';
import { isRecord, text } from './narrow.js';
import { newId } from './new-id.js';

/**
 * @typedef {'inline' | 'panel'} NoteShown — in full in the outline, or listed there by its name, opening in the side panel
 * @typedef {{ id: string, text: string, at: string, shown: NoteShown, name?: string, writtenIn?: string }} Note — text:
 *   markdown; at: when it was written; name: given by hand, to list it by instead of its first line; writtenIn: the note its
 *   words were written in, which said something else by then (changeMadeOf)
 * @typedef {Omit<Note, 'text' | 'writtenIn'>} NoteHead — a note but for its words
 * @typedef {{ action: 'edit', id: string, text: string, over: string, apart: NoteHead }} NoteWritten — a note's new text;
 *   over: a mark of the one it was written over (markOf); apart: the note it becomes if that is not there any more
 * @typedef {{ action: 'add', note: Note }
 *   | { action: 'edit', id: string, text: string, name?: string }
 *   | { action: 'name', id: string, name: string }
 *   | { action: 'remove', id: string }
 *   | { action: 'show', id: string, shown: NoteShown }
 *   | { action: 'put', note: Note }
 *   | { action: 'move', id: string, before?: string }} PlainChange — made of a note whatever it says; edit: its text, and
 *   its name if there is one: so a page loaded before told both; name: its new name, a blank one none; put: a note as it was,
 *   back in its place or over what it became; move: a note put before another — with none, last
 * @typedef {PlainChange | NoteWritten} NoteChange
 * @typedef {{ desk?: string, notes: readonly Note[] }} NotesOfDesk — desk: the file of the one they are on, none where the
 *   session has no desk
 */

/** What a text is known by, to tell whether a note says it still. @param {string} words */
export const markOf = (words) => hash53(words, 0).toString(36);

/**
 * Notes from stored JSON — the server's file, its reply: entries of any other shape are dropped — a note with no words
 * is one, written to be filled in; a note kept before notes could be set apart, or with a way not known, is shown inline.
 * @param {unknown} stored — result of JSON.parse
 * @returns {readonly Note[]}
 */
export function parseNotes(stored) {
  if (!Array.isArray(stored)) return [];
  return stored.filter(isRecord).flatMap((item) => {
    const id = text(item.id);
    const words = text(item.text);
    const at = text(item.at);
    /** @type {NoteShown} */
    const shown = item.shown === 'panel' ? 'panel' : 'inline';
    const writtenIn = text(item.writtenIn);
    if (id === undefined || words === undefined || at === undefined) return [];
    return [withName({ id, text: words, at, shown, ...(writtenIn === undefined ? {} : { writtenIn }) }, text(item.name))];
  });
}

/**
 * The /api/notes reply: the notes of a session's desk; a reply of another shape has none.
 * @param {unknown} json
 * @returns {NotesOfDesk}
 */
export function parseNotesOfDesk(json) {
  if (!isRecord(json)) return { notes: [] };
  const desk = text(json.desk);
  return { ...(desk === undefined ? {} : { desk }), notes: parseNotes(json.notes) };
}

/**
 * What is made of a list as it is told a change. Words written in a note go into it as long as it says what they were
 * written over. Once it says something else — it was written on elsewhere meanwhile — or is gone, they are a note of their
 * own, and the words written after them go into that one: nobody's text is written over unseen. Told once more, words that
 * are there change nothing.
 * @param {readonly Note[]} list
 * @param {NoteChange} change
 * @returns {PlainChange}
 */
export function changeMadeOf(list, change) {
  if (change.action !== 'edit' || !('over' in change)) return change;
  const { id, text: words, over, apart } = change;
  const itself = list.filter((note) => note.id === id);
  const apartFromIt = list.filter((note) => note.writtenIn === id);
  const isWrittenOver = (/** @type {Note} */ note) => markOf(note.text) === over;
  const place = itself.find(isWrittenOver) ?? [...itself, ...apartFromIt].find((note) => note.text === words) ?? apartFromIt.find(isWrittenOver);
  return place === undefined ? { action: 'add', note: { ...apart, text: words, writtenIn: id } } : { action: 'edit', id: place.id, text: words };
}

/**
 * The change is stated explicitly: when two devices send the same one, the second keeps the result. The notes stand in
 * the order they are put in: a note written comes first, a note moved goes before the one it is let go before — with
 * none, or one gone meanwhile, last — and the others stay where they stand; an edit keeps when it was written; a note an
 * edit leaves without words stays, empty — only its removal takes it away; a note set apart or back inline keeps its place; a change of a note removed
 * meanwhile changes nothing; a note put back as it was takes its place — if gone, before the first note written before it.
 * @param {readonly Note[]} list
 * @param {NoteChange} told
 * @returns {readonly Note[]}
 */
export function changeNotes(list, told) {
  const change = changeMadeOf(list, told);
  switch (change.action) {
    case 'add':
      if (list.some((note) => note.id === change.note.id)) return list;
      return [change.note, ...list];
    case 'edit':
      return list.map((note) => (note.id === change.id ? withName({ ...note, text: change.text }, change.name ?? note.name) : note));
    case 'name':
      return list.map((note) => (note.id === change.id ? withName(note, change.name) : note));
    case 'remove':
      return list.filter((note) => note.id !== change.id);
    case 'show':
      return list.map((note) => (note.id === change.id ? { ...note, shown: change.shown } : note));
    case 'put':
      if (list.some((note) => note.id === change.note.id)) return list.map((note) => (note.id === change.note.id ? change.note : note));
      return placedBefore(list, change.note, list.find((note) => note.at.localeCompare(change.note.at) < 0)?.id);
    case 'move': {
      const note = list.find((one) => one.id === change.id);
      if (note === undefined || change.before === change.id) return list;
      return placedBefore(list.filter((one) => one !== note), note, change.before);
    }
    default:
      return exhaustive(change);
  }
}

/**
 * The note put among the others before the one named — with none, or one not there, last — the others staying as they
 * stand.
 * @param {readonly Note[]} list — without the note
 * @param {Note} note
 * @param {string | undefined} before — the id of the note it goes before
 * @returns {readonly Note[]}
 */
function placedBefore(list, note, before) {
  const at = list.findIndex((one) => one.id === before);
  return at === -1 ? [...list, note] : [...list.slice(0, at), note, ...list.slice(at)];
}

/**
 * Two changes that wait to be told one right after the other, told as one: a note written on, or its name typed on. The
 * later text goes over what the earlier one was written over, for the viewer has not heard of that one.
 * @param {NoteChange} earlier
 * @param {NoteChange} later
 * @returns {NoteChange | undefined} — undefined: each is told by itself
 */
export function joinNoteChanges(earlier, later) {
  if (earlier.action === 'name' && later.action === 'name' && earlier.id === later.id) return later;
  if (!('over' in earlier && 'over' in later) || earlier.id !== later.id || later.over !== markOf(earlier.text)) return undefined;
  return { ...later, over: earlier.over };
}

/**
 * The changes to make of a list for it to have what was changed on another one, which had the same notes: a desk was at two
 * places for a moment, or a note goes to a desk that it was moved to before. Nobody's words are lost where both were changed.
 * Those of the two that cannot be brought together are a note each, as two devices' are, and a note written on here stays
 * though it was removed there.
 * @param {readonly Note[]} list
 * @param {{ before: readonly Note[], now: readonly Note[] }} other — its notes as both lists had them, and as they are
 * @returns {readonly NoteChange[]}
 */
export function changesFrom(list, { before, now }) {
  /** @param {readonly Note[]} notes @param {string} id */
  const noteIn = (notes, id) => notes.find((note) => note.id === id);
  /** @type {NoteChange[]} */
  const changes = [];
  for (const { id, text: words } of before) {
    if (noteIn(now, id) === undefined && noteIn(list, id)?.text === words) changes.push({ action: 'remove', id });
  }
  // the last one first: a note that is added goes before all others
  for (const note of [...now].reverse()) {
    const { id, shown, name = '' } = note;
    const was = noteIn(before, id);
    if (was === undefined) {
      changes.push(noteIn(list, id) === undefined ? { action: 'add', note } : writtenElsewhere(note, note.text));
      continue;
    }
    if (note.text !== was.text) changes.push(writtenElsewhere(note, was.text));
    if (note.name !== was.name) changes.push({ action: 'name', id, name });
    if (shown !== was.shown) changes.push({ action: 'show', id, shown });
  }
  return changes;
}

/**
 * Words that a note was given somewhere else.
 * @param {Note} note — with them
 * @param {string} over — what it said before
 * @returns {NoteWritten}
 */
function writtenElsewhere({ text: words, writtenIn: _nowhere, ...head }, over) {
  return { action: 'edit', id: head.id, text: words, over: markOf(over), apart: { ...head, id: newId() } };
}

/**
 * A change sent by the page; anything of another shape — undefined.
 * @param {unknown} value — from the request's JSON
 * @returns {NoteChange | undefined}
 */
export function parseNoteChange(value) {
  if (!isRecord(value)) return undefined;
  if (value.action === 'remove' && typeof value.id === 'string') return { action: 'remove', id: value.id };
  if (value.action === 'edit' && typeof value.id === 'string' && typeof value.text === 'string') {
    const edit = /** @type {const} */ ({ action: 'edit', id: value.id, text: value.text });
    if (value.over === undefined) return typeof value.name === 'string' ? { ...edit, name: value.name } : edit;
    const apart = headFrom(value.apart);
    return typeof value.over === 'string' && apart !== undefined ? { ...edit, over: value.over, apart } : undefined;
  }
  if (value.action === 'name' && typeof value.id === 'string' && typeof value.name === 'string') return { action: 'name', id: value.id, name: value.name };
  if (value.action === 'show' && typeof value.id === 'string' && (value.shown === 'inline' || value.shown === 'panel')) return { action: 'show', id: value.id, shown: value.shown };
  if (value.action === 'move' && typeof value.id === 'string') return { action: 'move', id: value.id, ...(typeof value.before === 'string' ? { before: value.before } : {}) };
  const [note] = value.action === 'add' || value.action === 'put' ? parseNotes([value.note]) : [];
  if (note === undefined) return undefined;
  return value.action === 'put' ? { action: 'put', note } : { action: 'add', note };
}

/** @param {unknown} value @returns {NoteHead | undefined} */
function headFrom(value) {
  const [note] = isRecord(value) ? parseNotes([{ ...value, text: '' }]) : [];
  if (note === undefined) return undefined;
  const { text: _none, writtenIn: _nowhere, ...head } = note;
  return head;
}

/**
 * The folder a session's notes are kept under: Claude Code's project — the folder it started in, as Claude Code names
 * it, the same after a cd — or, for Codex and Antigravity CLI, the folder it runs in, named as Claude Code would: the
 * agents in one folder share their notes. None for a session with no folder known.
 * @param {{ agent: import('./composer.js').Agent, project: string, cwd: string | undefined }} session
 * @returns {string | undefined}
 */
export function notesFolderOf(session) {
  if (session.agent === 'claude') return session.project;
  return session.cwd === undefined ? undefined : session.cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * @param {never} value
 * @returns {never}
 */
function exhaustive(value) {
  throw new Error(`Unexpected change of the notes ${JSON.stringify(value)}`);
}

/**
 * What a note is listed by: the name given it by hand, else its first line with words (noteTitle).
 * @param {Note} note
 * @returns {string}
 */
export function noteName(note) {
  return note.name ?? noteTitle(note.text);
}

/**
 * The note under a name — its words, without the spaces around them — or under none, a blank name being none.
 * @param {Note} note
 * @param {string | undefined} name
 * @returns {Note}
 */
export function withName({ name: _was, ...note }, name) {
  const words = name?.trim() ?? '';
  return words === '' ? note : { ...note, name: words };
}

/**
 * A note's name, to list it by: its first line with words, as read — without markdown's marks: a heading's #, a list's
 * bullet or number, a quote's >, emphasis in pairs, code's ticks, a link's address. A word's own _ or * stays.
 * @param {string} text — the note's markdown
 * @returns {string}
 */
export function noteTitle(text) {
  for (const line of text.split(/\r?\n/)) {
    const read = line
      .replace(/^\s*(?:(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>)\s*)*/, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
      .replace(/(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g, '$1')
      .replace(/(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (read !== '') return read;
  }
  return '';
}

/** What no file's name may hold, on Windows or anywhere: left out of a note's file's name. */
const notInFileNames = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * The file a note is saved to unless another is chosen: in the session's folder, named as the note is — its name, else
 * its first line — a markdown file; what no file's name may hold left out, the folder's own separator kept; a note with
 * no words a Note.md.
 * @param {string} folder — the session's, as the computer writes it
 * @param {Note} note
 * @returns {string}
 */
export function noteFilePath(folder, note) {
  const separator = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
  const named = noteName(note).replace(notInFileNames, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80).trim();
  const name = named === '' ? 'Note' : named;
  return `${folder.replace(/[\\/]+$/, '')}${separator}${/\.md$/i.test(name) ? name : `${name}.md`}`;
}

/**
 * @typedef {'not-absolute' | 'no-folder' | 'exists' | 'not-a-file' | 'too-large' | 'read-only' | 'failed'} FileRefusal
 *   — why a note was not saved to a file: the server's refusals (server/files.js: CreateRefusal), or failed — the viewer
 *   not answering
 * @typedef {{ ok: true, path: string } | { ok: false, error: FileRefusal }} FileCreated — path: the file written
 */

/** @type {ReadonlySet<string>} */
const fileRefusals = new Set(['not-absolute', 'no-folder', 'exists', 'not-a-file', 'too-large', 'read-only']);

/**
 * The viewer's reply to a note saved to a file; any other — or none — a save that failed.
 * @param {unknown} json
 * @returns {FileCreated}
 */
export function parseFileCreated(json) {
  if (isRecord(json) && json.ok === true && typeof json.path === 'string') return { ok: true, path: json.path };
  const error = isRecord(json) ? json.error : undefined;
  return { ok: false, error: isFileRefusal(error) ? error : 'failed' };
}

/**
 * @param {unknown} value
 * @returns {value is Exclude<FileRefusal, 'failed'>}
 */
function isFileRefusal(value) {
  return typeof value === 'string' && fileRefusals.has(value);
}

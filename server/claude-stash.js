// @ts-check
// Claude Code's stash: a key puts the draft there that stands in its box, with all that belongs to it — what was pasted, its pictures, that
// it is a command for the shell — and brings it back into the empty box. There is room for one: a second would take the place of the
// first. Once something was sent, or a command is over, Claude Code brings it back by itself, but for a draft that is a command.
import { readFile } from 'node:fs/promises';
import { isRecord } from '../public/model/narrow.js';
import { isSameDrawn, settleOn } from './agent-terminal.js';
import { inputBox, isBoxForShell, shownInBox, tellsOfStash } from './claude-screen.js';
import { backspaces } from './prompt-box.js';

/** What Claude Code calls it in its key bindings, and its key unless its user has another. */
const action = 'chat:stash';
const usualKey = 'ctrl+s';
/** The contexts of its bindings that hold at the box; what the last ones say goes before the rest, wherever it stands in the file. */
const contexts = ['Chat', 'Autocomplete', 'Global'];
/** @type {Readonly<Record<string, string>>} */
const modifiers = { control: 'ctrl', opt: 'alt', option: 'alt', meta: 'alt' };

/** How long the draft may take to come back by itself. */
const comesBackLooks = 3;
/** So many letters may come between a look at the empty box and the key. */
const strayLetters = 3;

/**
 * The key for the stash, as the user of Claude Code has it now: Claude Code goes by a change of the file at once.
 * @param {string} file — keybindings.json; without one it goes by its own keys, and what stands in one that cannot be read nobody knows
 */
export async function readStashKey(file) {
  try {
    return stashKeyIn(jsonIn(await readFile(file, 'utf8')));
  } catch (error) {
    return isRecord(error) && error.code === 'ENOENT' ? usualKey : undefined;
  }
}

/**
 * @param {unknown} json — what the file has; anything but bindings, and Claude Code goes by its own
 * @returns {string | undefined} — a blank between keys that are pressed one after another; none: the usual one does something else,
 *   which might well be to send the draft, and there is no other
 */
export function stashKeyIn(json) {
  /** @type {Map<string, unknown>} */
  const bound = new Map([[usualKey, action]]);
  for (const context of contexts) {
    for (const bindings of bindingsIn(json, context)) {
      for (const [keys, does] of Object.entries(bindings)) bound.set(plainKeys(keys), does);
    }
  }
  // one that others begin with waits for the next key
  const isWhole = (/** @type {string} */ keys) => ![...bound].some(([others, does]) => does !== null && others.startsWith(`${keys} `));
  const all = [...bound.keys()].filter((keys) => bound.get(keys) === action && isWhole(keys));
  return all.includes(usualKey) ? usualKey : all.at(-1);
}

/** What the file binds in a context, block by block. @param {unknown} json @param {string} context */
function bindingsIn(json, context) {
  const blocks = isRecord(json) && Array.isArray(json.bindings) ? json.bindings.filter(isRecord) : [];
  return blocks.filter((block) => block.context === context).map((block) => block.bindings).filter(isRecord);
}

/** Keys as herdr is told them, however the file has them: "Control+S" is ctrl+s. @param {string} keys */
function plainKeys(keys) {
  const plain = (/** @type {string} */ key) => key.split('+').map((part) => modifiers[part] ?? part).join('+');
  return keys.trim().toLowerCase().split(/\s+/).map(plain).join(' ');
}

/** Keys as a reader has them: "Ctrl+S". @param {string} keys */
function namedKeys(keys) {
  return keys.replace(/[^\s+]+/g, (name) => name.charAt(0).toUpperCase() + name.slice(1));
}

/** @param {string} written @returns {unknown} */
function jsonIn(written) {
  try {
    return JSON.parse(written);
  } catch {
    return undefined;
  }
}

/**
 * @param {import('./agent-terminal.js').Terminal} terminal
 * @param {() => Promise<string | undefined>} stashKey — as it is now
 * @returns {import('./stash.js').DraftKeeper}
 */
export function claudeKeeper(terminal, stashKey) {
  /**
   * The key on the empty box, to bring back what is in the stash. A letter typed there since the look would take the place of that for good:
   * it goes out before, in the same write.
   * @param {string} key
   */
  const pressOnEmpty = (key) => terminal.keys(...backspaces(strayLetters), ...key.split(' '));
  const isEmpty = (/** @type {string} */ screen) => inputBox(screen) === '' && !isBoxForShell(screen);
  /** @type {import('./stash.js').DraftKeeper['isBack']} */
  const isBack = (screen, { text }) => {
    const shown = shownInBox(screen);
    if (shown === undefined) return false;
    const isStashed = tellsOfStash(screen);
    // where the screen does not tell, the box may have a list open for this draft, or for other words
    return isStashed === undefined ? isSameDrawn(shown, text) : !isStashed;
  };
  return {
    isBack,
    isTaken: tellsOfStash,
    async put(screen) {
      const key = await stashKey();
      // a ! with nothing behind it is no draft to Claude Code
      if (key === undefined || shownInBox(screen) === '!' || !(await terminal.keys(...key.split(' ')))) return undefined;
      // what Claude Code asks has the place of an empty box alone: with nothing on the screen to tell of it, the draft is in the stash
      const isPutBy = (/** @type {string} */ now) => tellsOfStash(now) === true || shownInBox(now) === undefined;
      if ((await settleOn(terminal, isPutBy)) !== undefined) return namedKeys(key);
      // gone, and nothing tells of it: what the key took it brings back
      if (isEmpty((await terminal.read()) ?? '')) await pressOnEmpty(key);
      return undefined;
    },
    async bringBack(draft) {
      const isThere = (/** @type {string} */ now) => isBack(now, draft);
      if ((await settleOn(terminal, isThere, comesBackLooks)) !== undefined) return true;
      const key = await stashKey();
      // with anything in the box the key would put that there, and what is there would be gone
      if (key === undefined || !isEmpty((await terminal.read()) ?? '') || !(await pressOnEmpty(key))) return false;
      // not once more: with the draft back, and not drawn yet, the same keys would take letters out of it, and put it there again
      return (await settleOn(terminal, isThere)) !== undefined;
    },
  };
}

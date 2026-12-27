// @ts-check
// A herdr pane's terminal on the page — a shell, nvim, another agent — mirroring the one in herdr: the screen comes
// from /api/pane/stream whenever it changes, the keys go to /api/pane/input as typed (server/terminal.js). The terminal
// has the pane's own size; on a narrow screen its font shrinks to fit the width — down to a size still readable, past
// which the terminal scrolls sideways. xterm.js — over 300 KB, most pages never show a terminal — is asked for the
// first time one is shown, not with the page.
import { isRecord } from '../model/narrow.js';
import { newId } from '../model/new-id.js';
import { redraw } from '../model/terminal.js';
import { refusalIn, tellViewer, viewerBackEvent, whyPartIsMissing } from './ask-viewer.js';
import { h } from './dom.js';
import { createKeyBar } from './key-bar.js';
import { createRetry } from './retry.js';

/** How long the viewer is waited for to take keys: a phone may lose the request under way, and nothing comes of it. */
const keysTakenMs = 10_000;
/** How long the browser is waited for to hand the clipboard over: it may ask its reader first. */
const clipboardMs = 60_000;
/** How long the keys pressed after Paste wait for it: as long as they do for a command of the page's (server/terminal.js). */
const behindPasteMs = 1000;
/** An EventSource's readyState once the browser has let go of it for good. */
const closed = 2;
const largestFont = 14;
const smallestFont = 9;
/** A monospace character's width, of the font size. */
const charWidth = 0.6;
/** Why no more keys go to a terminal until its reader has looked at it. */
const keysLost = 'The last keys may not have reached the terminal, and none go there now: look at it before you type on.';
const nothingPasted = 'Nothing was pasted: the clipboard holds no words, or the browser keeps it from the page. No keys go to the terminal now: look at it before you type on.';
const pastedLate = 'The clipboard was a while in coming, and the keys pressed after Paste did not go to the terminal. None go there now: look at it before you type on.';
/** What a page hears of its reader doing something. */
const acts = /** @type {const} */ (['keydown', 'pointerdown']);

/**
 * @typedef {object} TerminalOptions
 * @property {string} pane
 * @property {import('../model/herdr.js').PaneSize | undefined} size — unknown until the page has heard from herdr; the terminal
 *   takes it later through resize
 *
 * @typedef {object} MountedTerminal
 * @property {HTMLElement} element
 * @property {() => boolean} isBegun — whether a line is half typed in it
 * @property {(size: import('../model/herdr.js').PaneSize) => void} resize
 * @property {() => void} dispose
 */

/**
 * The page's terminals, one of them shown at a time. What is typed into a pane has one order for as long as the page lives: its
 * terminal may be left while keys are on their way there, and be opened again before they have come.
 * @returns {{ mount: (options: TerminalOptions) => MountedTerminal }}
 */
export function createTerminals() {
  /** Of each pane that was opened, by its id. @type {Map<string, KeySender>} */
  const senders = new Map();
  return {
    mount(options) {
      const keys = senders.get(options.pane) ?? createKeySender(options.pane);
      senders.set(options.pane, keys);
      return mountTerminal(options, keys);
    },
  };
}

/** @param {TerminalOptions} options @param {KeySender} keys @returns {MountedTerminal} */
function mountTerminal({ pane, size }, keys) {
  const host = h('div', { className: 'terminal-host' });
  const notice = createNotice();
  /** The terminal, once xterm.js has come. */
  /** @type {ReturnType<typeof startTerminal> | undefined} */
  let running;
  // what its reader is to look at may be old: the line that lost the keys may have lost the screen's stream as well
  const letGoOfKeys = keys.watchLoss(() => running?.lookAnew());
  const view = h('div', { className: 'terminal-view' }, [host, h('div', { className: 'terminal-notice', attrs: { role: 'status' } }, [notice.element, keys.notice])]);
  // the terminal, scrolling as it needs, over the keys a phone's keyboard lacks — style.css shows them to a finger only
  const element = h('div', { className: 'terminal-pane' }, [view, createKeyBar({ send: keys.send, paste: keys.paste })]);
  let disposed = false;
  /** The pane's size as last told: the terminal starts at it. */
  let sized = size;
  /**
   * Whether the terminal takes the cursor as it starts: it was opened to be typed in. It may start long after that, for xterm.js
   * does not come while the viewer is out of reach, and its reader may be typing elsewhere by then.
   */
  let isCursorDue = true;
  /** Its reader does something, wherever on the page. @param {Event} event */
  const onAct = ({ target }) => {
    isCursorDue = target instanceof Node && element.contains(target);
  };
  const start = async () => {
    const xterm = await loadXterm();
    if (disposed) return;
    notice.say(xterm === undefined ? `The terminal could not load: ${whyPartIsMissing}.` : '');
    if (xterm === undefined) return retry.later();
    running = startTerminal(xterm.Terminal, { pane, size: sized, host, view, say: notice.say, send: keys.send });
    if (isCursorDue) running.focus();
  };
  const retry = createRetry(() => void start());
  window.addEventListener(viewerBackEvent, retry.now);
  for (const act of acts) window.addEventListener(act, onAct, { capture: true });
  void start();
  return {
    element,
    isBegun: keys.isBegun,
    resize(next) {
      sized = next;
      running?.resize(next);
    },
    dispose() {
      disposed = true;
      window.removeEventListener(viewerBackEvent, retry.now);
      for (const act of acts) window.removeEventListener(act, onAct, { capture: true });
      retry.stop();
      running?.dispose();
      // a key on its way may be lost yet
      letGoOfKeys();
    },
  };
}

/** How often xterm.js was asked for in vain. */
let xtermInVain = 0;

/**
 * @returns {Promise<typeof import('@xterm/xterm') | undefined>} — undefined: it did not come, the viewer being out of reach, say.
 *   Chrome takes a module that did not come once for missing as long as the page is there, but not by an address that
 *   differs, if only by the mark at its end
 */
async function loadXterm() {
  try {
    return await (xtermInVain === 0 ? import('@xterm/xterm') : import(`${import.meta.resolve('@xterm/xterm')}#${xtermInVain}`));
  } catch {
    xtermInVain += 1;
    return undefined;
  }
}

/** Words under the terminal, while there are any. */
function createNotice() {
  const element = h('div', { attrs: { hidden: '' } });
  return {
    element,
    /** @param {string} words */
    say(words) {
      element.textContent = words;
      element.hidden = words === '';
    },
  };
}

/**
 * The terminal in its host, mirroring the pane: its screen from the viewer, the keys typed to the pane.
 * @param {typeof import('@xterm/xterm').Terminal} Terminal
 * @param {{ pane: string, size: import('../model/herdr.js').PaneSize | undefined, host: HTMLElement, view: HTMLElement, say: (words: string) => void, send: (data: string) => void }} parts
 */
function startTerminal(Terminal, { pane, size, host, view, say, send }) {
  const terminal = new Terminal({
    cols: size?.cols ?? 120,
    rows: size?.rows ?? 40,
    scrollback: 0,
    cursorBlink: false,
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono'),
    fontSize: largestFont,
    // Terminal programs draw for a dark background, whatever the page's theme.
    theme: { background: '#1e1d1c', foreground: '#f5f4ef' },
  });
  terminal.open(host);
  const fit = () => {
    const fitting = Math.floor(view.clientWidth / (terminal.cols * charWidth));
    terminal.options.fontSize = Math.max(smallestFont, Math.min(largestFont, fitting));
  };
  const watchWidth = new ResizeObserver(fit);
  watchWidth.observe(view);

  const screen = followPane(pane, { draw: (text) => terminal.write(redraw(text)), say });
  const typing = terminal.onData(send);
  return {
    focus: () => terminal.focus(),
    lookAnew: screen.follow,
    /** @param {import('../model/herdr.js').PaneSize} next */
    resize(next) {
      if (next.cols === terminal.cols && next.rows === terminal.rows) return;
      terminal.resize(next.cols, next.rows);
      fit();
    },
    dispose() {
      screen.leave();
      typing.dispose();
      watchWidth.disconnect();
      terminal.dispose();
    },
  };
}

/**
 * A pane's screen followed as it changes, over a stream opened anew when it was refused, or may have gone unnoticed.
 * @param {string} pane
 * @param {{ draw: (screen: string) => void, say: (words: string) => void }} view — draw: the screen as it is now; say: why it
 *   is not to be seen, or stands still; no words: it goes on
 * @returns {{ follow: () => void, leave: () => void }} — follow: anew, as from now
 */
function followPane(pane, { draw, say }) {
  /** @type {EventSource | undefined} */
  let source;
  const follow = () => {
    source?.close();
    const opened = new EventSource(`/api/pane/stream?${new URLSearchParams({ pane })}`);
    source = opened;
    opened.addEventListener('open', () => {
      retry.stop();
      say('');
    });
    opened.addEventListener('screen', (message) => {
      const reply = JSON.parse(message.data);
      if (isRecord(reply) && typeof reply.text === 'string') draw(reply.text);
    });
    opened.addEventListener('gone', (message) => {
      const reply = JSON.parse(message.data);
      opened.close();
      say(isRecord(reply) && reply.missing === true ? 'herdr is not running: the terminal cannot be shown.' : 'This pane is closed in herdr.');
    });
    opened.addEventListener('error', () => {
      say('The viewer is out of reach: the terminal stands still until it is back.');
      // one lost the browser connects again itself; one refused, a proxy's page in its place, it does not
      if (opened.readyState === closed) retry.later();
    });
  };
  const retry = createRetry(follow);
  // the page's stream found gone and opened again, this one may be gone too: a phone's browser may not notice
  window.addEventListener(viewerBackEvent, follow);
  follow();
  return {
    follow,
    leave() {
      window.removeEventListener(viewerBackEvent, follow);
      retry.stop();
      source?.close();
    },
  };
}

/**
 * Keys to the pane in the order typed: while one request is on its way, the keys typed meanwhile wait and go together. All of a
 * page's to a pane go by one, whichever terminal of that pane was shown as they were typed.
 *
 * Paste has its place among them as it is pressed. The browser hands the clipboard over a moment later, or once its reader has
 * allowed it, and an Enter pressed meanwhile is for what is pasted, not for the line that stands there. It is not kept waiting for
 * long: another program may have the terminal by then.
 *
 * Once some are lost, none go any more, those that waited neither, until their reader says that they have looked at the
 * terminal. The rest of a command, its beginning gone, is another command: "rm -rf *" in place of "cd old && rm -rf *". No
 * pause in the typing is taken for a look, for commands are typed with pauses. So it is too once Paste has given nothing.
 *
 * A request given up may come to the viewer all the same, held up on the way. Each tells its turn, by which the viewer knows
 * one that comes after a later one, and types none of it (server/terminal.js).
 * @typedef {{ words: string | undefined, at: number }} Pasted — the clipboard's, none if it gave nothing; at: when it was given, ms
 *
 * @typedef {object} KeySender
 * @property {HTMLElement} notice — says why none go any more, with a button to type on
 * @property {(keys: string) => void} send — what the terminal produced: text, Enter as \r, arrows as escape sequences
 * @property {() => void} paste — sends what the clipboard holds
 * @property {() => boolean} isBegun — whether something was typed or pasted since the last Enter
 * @property {(onLost: () => void) => () => void} watchLoss — the terminal shown now is told once some may be lost: its reader is to
 *   look at it. Returned: what lets go of it
 *
 * @param {string} pane
 * @returns {KeySender}
 */
function createKeySender(pane) {
  /** @type {(() => void) | undefined} */
  let tellLoss;
  const typist = newId();
  let turn = 0;
  /**
   * What waits for its turn, in order: the keys typed one after another, together, and what the clipboard is to give; since — when
   * they were typed, or it was asked for, ms.
   * @type {{ data: string | Promise<Pasted>, since: number }[]}
   */
  let waiting = [];
  let isSending = false;
  let areLost = false;
  let isBegun = false;

  const why = h('span');
  const typeOn = h('button', { className: 'terminal-type-on', text: 'Type on', attrs: { type: 'button' } });
  const notice = h('div', { attrs: { hidden: '' } }, [why, typeOn]);
  /** @param {string} reason */
  const lose = (reason) => {
    waiting = [];
    areLost = true;
    why.textContent = reason;
    notice.hidden = false;
    tellLoss?.();
  };
  /** @param {string} data @returns {Promise<boolean>} — whether the viewer has typed it */
  const tell = async (data) => {
    turn += 1;
    const answer = await tellViewer('/api/pane/input', { pane, data, typist, turn }, { withinMs: keysTakenMs });
    return refusalIn(answer) === undefined;
  };
  /** Sends what waits, one after another, until nothing does. */
  const sendOn = async () => {
    if (isSending) return;
    isSending = true;
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const { words, at } = typeof next.data === 'string' ? { words: next.data, at: next.since } : await next.data;
      // the program that has the terminal by then may be another than what was typed after Paste is for
      const isLate = at - (waiting[0]?.since ?? Infinity) > behindPasteMs;
      if (words === undefined) lose(nothingPasted);
      else if (!(await tell(words))) lose(keysLost);
      else if (isLate) lose(pastedLate);
    }
    isSending = false;
  };
  /** @param {string | Promise<Pasted>} data */
  const add = (data) => {
    waiting.push({ data, since: performance.now() });
    void sendOn();
  };

  // pressed, it takes no focus: the cursor stays in the terminal, on a phone the keyboard stays up
  typeOn.addEventListener('mousedown', (event) => event.preventDefault());
  typeOn.addEventListener('click', () => {
    areLost = false;
    notice.hidden = true;
    // with no keys: the viewer is to know that whatever has not come by now comes too late
    add('');
  });
  return {
    notice,
    isBegun: () => isBegun,
    send(keys) {
      isBegun = !keys.endsWith('\r');
      if (areLost) return;
      const last = waiting.at(-1);
      if (typeof last?.data === 'string') last.data += keys;
      else add(keys);
    },
    paste() {
      isBegun = true;
      if (areLost) return;
      // asked for now, not in its turn: Safari and Firefox let a page read it only right after a press
      add(readClipboard().then((words) => ({ words, at: performance.now() })));
    },
    watchLoss(onLost) {
      tellLoss = onLost;
      return () => {
        tellLoss = undefined;
      };
    },
  };
}

/**
 * The words the clipboard holds, as a terminal takes them pasted: its lines end as Enter ends one.
 * @returns {Promise<string | undefined>} — undefined: there are none, or the browser keeps them from the page
 */
async function readClipboard() {
  /** @type {Promise<undefined>} */
  const tooLate = new Promise((resolve) => setTimeout(() => resolve(undefined), clipboardMs));
  try {
    const words = await Promise.race([navigator.clipboard.readText(), tooLate]);
    return words === '' ? undefined : words?.replace(/\r?\n/g, '\r');
  } catch {
    // refused; and a page that is not secure has no clipboard
    return undefined;
  }
}

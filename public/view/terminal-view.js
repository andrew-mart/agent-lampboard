// @ts-check
// A herdr pane's terminal on the page — a shell, nvim, another agent — mirroring the one in herdr: the screen comes
// from /api/pane/stream whenever it changes, the keys go to /api/pane/input as typed (server/terminal.js). The terminal
// has the pane's own size; on a narrow screen its font shrinks to fit the width — down to a size still readable, past
// which the terminal scrolls sideways. xterm.js — over 300 KB, most pages never show a terminal — is asked for the
// first time one is shown, not with the page.
import { isRecord } from '../model/narrow.js';
import { newId } from '../model/new-id.js';
import { redraw } from '../model/terminal.js';
import { refusalIn, tellViewer, viewerBackEvent } from './ask-viewer.js';
import { h } from './dom.js';
import { createKeyBar } from './key-bar.js';
import { createRetry } from './retry.js';

/** How long the viewer is waited for to take keys: a phone may lose the request under way, and nothing comes of it. */
const keysTakenMs = 10_000;
/** An EventSource's readyState once the browser has let go of it for good. */
const closed = 2;
const largestFont = 14;
const smallestFont = 9;
/** A monospace character's width, of the font size. */
const charWidth = 0.6;
/** What a page hears of its reader doing something. */
const acts = /** @type {const} */ (['keydown', 'pointerdown']);

/**
 * @typedef {object} TerminalOptions
 * @property {string} pane
 * @property {import('../model/herdr.js').PaneSize | undefined} size — unknown until the page has heard from herdr; the terminal
 *   takes it later through resize
 *
 * @typedef {{ element: HTMLElement, resize: (size: import('../model/herdr.js').PaneSize) => void, dispose: () => void }} MountedTerminal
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
  const element = h('div', { className: 'terminal-pane' }, [view, createKeyBar({ send: keys.send, paste: (text) => running?.paste(text), readClipboard: () => navigator.clipboard.readText() })]);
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
    notice.say(xterm === undefined ? 'The terminal could not load: the viewer is out of reach.' : '');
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
 * @returns {Promise<typeof import('@xterm/xterm') | undefined>} — undefined: it did not come, the viewer being out of reach.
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
    /** @param {string} text */
    paste: (text) => terminal.paste(text),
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
 * Once some are lost, none go any more, those that waited neither, until their reader says that they have looked at the
 * terminal. The rest of a command, its beginning gone, is another command: "rm -rf *" in place of "cd old && rm -rf *". No
 * pause in the typing is taken for a look, for commands are typed with pauses.
 *
 * A request given up may come to the viewer all the same, held up on the way. Each tells its turn, by which the viewer knows
 * one that comes after a later one, and types none of it (server/terminal.js).
 * @typedef {object} KeySender
 * @property {HTMLElement} notice — says that some are lost, with a button to type on
 * @property {(keys: string) => void} send — what the terminal produced: text, Enter as \r, arrows as escape sequences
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
  /** Typed while a request is on its way. */
  let waiting = '';
  let isTelling = false;
  let areLost = false;
  /** @param {string} keys — none: the viewer is to know that whatever has not come by now comes too late */
  const tell = async (keys) => {
    isTelling = true;
    turn += 1;
    const answer = await tellViewer('/api/pane/input', { pane, data: keys, typist, turn }, { withinMs: keysTakenMs });
    isTelling = false;
    const next = waiting;
    waiting = '';
    if (refusalIn(answer) === undefined) {
      if (next !== '') void tell(next);
      return;
    }
    areLost = true;
    notice.hidden = false;
    tellLoss?.();
  };

  const typeOn = h('button', { className: 'terminal-type-on', text: 'Type on', attrs: { type: 'button' } });
  // pressed, it takes no focus: the cursor stays in the terminal, on a phone the keyboard stays up
  typeOn.addEventListener('mousedown', (event) => event.preventDefault());
  typeOn.addEventListener('click', () => {
    areLost = false;
    notice.hidden = true;
    void tell('');
  });
  const words = h('span', { text: 'The last keys may not have reached the terminal, and none go there now: look at it before you type on.' });
  const notice = h('div', { attrs: { hidden: '' } }, [words, typeOn]);
  return {
    notice,
    send(keys) {
      if (areLost) return;
      if (isTelling) waiting += keys;
      else void tell(keys);
    },
    watchLoss(onLost) {
      tellLoss = onLost;
      return () => {
        tellLoss = undefined;
      };
    },
  };
}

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

/**
 * @param {{ pane: string, size: import('../model/herdr.js').PaneSize | undefined }} options — size: unknown until the
 *   page has heard from herdr; the terminal takes it later through resize
 * @returns {{ element: HTMLElement, resize: (size: import('../model/herdr.js').PaneSize) => void, dispose: () => void }}
 */
export function mountTerminal({ pane, size }) {
  const host = h('div', { className: 'terminal-host' });
  // of its stream, and of the keys: either may have something to say
  const [notice, ofKeys] = [createNotice(), createNotice()];
  const view = h('div', { className: 'terminal-view' }, [host, h('div', { className: 'terminal-notice', attrs: { role: 'status' } }, [notice.element, ofKeys.element])]);
  const keys = createKeySender(pane, ofKeys.say);
  /** The terminal, once xterm.js has come. */
  /** @type {ReturnType<typeof startTerminal> | undefined} */
  let running;
  let disposed = false;
  /** The pane's size as last told: the terminal starts at it. */
  let sized = size;
  const start = async () => {
    const xterm = await loadXterm();
    if (disposed) return;
    notice.say(xterm === undefined ? 'The terminal could not load: the viewer is out of reach.' : '');
    if (xterm === undefined) retry.later();
    else running = startTerminal(xterm.Terminal, { pane, size: sized, host, view, say: notice.say, send: keys.send });
  };
  const retry = createRetry(() => void start());
  window.addEventListener(viewerBackEvent, retry.now);
  void start();
  // the terminal, scrolling as it needs, over the keys a phone's keyboard lacks — style.css shows them to a finger only
  const element = h('div', { className: 'terminal-pane' }, [view, createKeyBar({ send: keys.send, paste: (text) => running?.paste(text), readClipboard: () => navigator.clipboard.readText() })]);
  return {
    element,
    resize(next) {
      sized = next;
      running?.resize(next);
    },
    dispose() {
      disposed = true;
      window.removeEventListener(viewerBackEvent, retry.now);
      retry.stop();
      running?.dispose();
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
  terminal.focus();
  const fit = () => {
    const fitting = Math.floor(view.clientWidth / (terminal.cols * charWidth));
    terminal.options.fontSize = Math.max(smallestFont, Math.min(largestFont, fitting));
  };
  const watchWidth = new ResizeObserver(fit);
  watchWidth.observe(view);

  const stopFollowing = followPane(pane, { draw: (screen) => terminal.write(redraw(screen)), say });
  const typing = terminal.onData(send);
  return {
    /** @param {string} text */
    paste: (text) => terminal.paste(text),
    /** @param {import('../model/herdr.js').PaneSize} next */
    resize(next) {
      if (next.cols === terminal.cols && next.rows === terminal.rows) return;
      terminal.resize(next.cols, next.rows);
      fit();
    },
    dispose() {
      stopFollowing();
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
 * @returns {() => void} — lets go of it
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
  return () => {
    window.removeEventListener(viewerBackEvent, follow);
    retry.stop();
    source?.close();
  };
}

/**
 * Keys to the pane in the order typed: while one request is on its way, the keys typed meanwhile wait and go together. One
 * lost, those that waited for it go nowhere: they would say something else without it, "s" and Enter for "ls" and Enter.
 * A request given up may come to the viewer all the same, held up on the way. Each tells its turn, by which the viewer knows
 * one that comes after a later one, and types none of it (server/terminal.js).
 * @param {string} pane @param {(words: string) => void} say
 */
function createKeySender(pane, say) {
  const typist = newId();
  let turn = 0;
  let waiting = '';
  let sending = false;
  const flush = async () => {
    sending = true;
    while (waiting !== '') {
      const data = waiting;
      waiting = '';
      turn += 1;
      const isTaken = refusalIn(await tellViewer('/api/pane/input', { pane, data, typist, turn }, { withinMs: keysTakenMs })) === undefined;
      if (!isTaken) waiting = '';
      say(isTaken ? '' : 'The last keys may not have reached the terminal: look before you go on.');
    }
    sending = false;
  };
  return {
    /** @param {string} data — what the terminal produced: text, Enter as \r, arrows as escape sequences */
    send(data) {
      waiting += data;
      if (!sending) void flush();
    },
  };
}

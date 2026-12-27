// The prompt box of a session without a view of it, over a viewer that the test plays by hand: what a reader does with the box,
// and what it is drawn as.
import { afterEach, beforeEach, mock } from 'node:test';
import { JSDOM } from 'jsdom';
import { createPromptBoxes } from '../public/view/prompt-box.js';
import { createViewerByHand } from './viewer-by-hand.js';

/** @typedef {import('../public/model/box-state.js').BoxState} BoxState */

const nothing = () => undefined;
// What the viewer tells of a terminal, and of a prompt sent to it.
export const idle = { state: 'live', status: 'idle', pane: 'w1:p1', queued: [] };
export const busy = { ...idle, status: 'busy' };
export const ended = { state: 'offline' };
export const taken = { ok: true, pane: 'w1:p1' };
export const refused = { ok: false, error: 'offline' };
/** It is in the box again, and nothing is typed under its id any more. */
export const isBack = { ok: true, isBack: true };
/** For any request, an answer the page does not know: the viewer is out of reach. */
export const outOfReach = null;

/**
 * Each test of the file has a browser of its own: what one leaves in its storage, or holds, is not another's. Time stands
 * still in it but for the test.
 */
export function eachInItsOwnBrowser() {
  beforeEach(() => {
    opensWindow({});
    Object.assign(globalThis, { createImageBitmap: async () => ({ width: 8, height: 8, close: nothing }) });
  });
  afterEach(() => mock.timers.reset());
}

/** A window of the browser, with its time and the events it is told of, and what it keeps. @param {Readonly<Record<string, string>>} kept */
function opensWindow(kept) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  const { window } = new JSDOM('', { url: 'http://localhost/' });
  const { document, CustomEvent, localStorage, sessionStorage } = window;
  for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value);
  Object.assign(globalThis, { window, document, CustomEvent, localStorage, sessionStorage });
}

let sessions = 0;

/**
 * A page in the browser and the box of a session on it.
 * @param {import('node:test').TestContext} t
 * @param {object} [how]
 * @param {{ viewer: ReturnType<typeof createViewerByHand>, session: string }} [how.after] - a page opened before, with the
 *   same session: in another tab, or gone by now
 * @param {import('../public/model/composer.js').Agent} [how.agent] - whose session it is, Claude Code's unless told
 */
export function openPage(t, { after, agent = 'claude' } = {}) {
  const viewer = after?.viewer ?? createViewerByHand();
  // of the test's own: a page holds what the viewer told of a session for as long as it is open, and Node is one for them all
  sessions += after === undefined ? 1 : 0;
  const session = after?.session ?? `s${sessions}`;
  /** The prompts it was told the terminals took. @type {string[]} */
  const inFeed = [];
  const boxes = createPromptBoxes({ onTaken: (_session, text) => inFeed.push(text), onGivenBack: nothing, lastInFeed: nothing, willLead: () => () => false });
  const box = boxes.of(session);
  /** What a view draws of it. @type {BoxState | undefined} */
  let drawn;
  /** @type {() => void} */
  let putAway = nothing;
  t.after(() => putAway());
  return {
    session,
    viewer,
    boxes,
    box,
    inFeed,
    /** The box as it is drawn. */
    shown() {
      if (drawn === undefined) throw new Error('The box is not shown');
      return drawn;
    },
    /** Its session is opened, nothing heard of its terminal yet. */
    show() {
      putAway = box.show(agent, (state) => {
        drawn = state;
      });
    },
    /** Its session is opened, the viewer telling of its terminal. @param {unknown} [live] */
    async open(live = idle) {
      this.show();
      await viewer.next('GET /api/live').answer(live);
    },
    /** Another session is looked at. */
    leave() {
      putAway();
      putAway = nothing;
      drawn = undefined;
    },
    /** The page is closed, or loaded anew: it waits for nothing any more, and hears of nothing. */
    isGone() {
      this.leave();
      opensWindow({ ...window.localStorage });
    },
    /** The terminal is looked at again. @param {unknown} live */
    async isLookedAt(live) {
      box.poke();
      await viewer.next('GET /api/live').answer(live);
    },
    /** @param {number} ms */
    async passes(ms) {
      mock.timers.tick(ms);
      await new Promise((done) => setImmediate(done));
    },
    /** The reader writes a prompt and sends it. @param {string} text */
    async write(text) {
      box.type(text);
      await this.send();
    },
    /** The box is sent as it is. @param {Parameters<typeof box.send>[0]} [how] */
    async send(how) {
      box.send(how);
      await settled();
    },
    /** What the viewer is told and has not answered. */
    told: () => viewer.waiting().filter((name) => name.startsWith('POST')),
    /** What the browser keeps of the box, for a page opened after this one. */
    draft: () => window.localStorage.getItem(`viewer.draft.${session}`) ?? '',
  };
}
/** @typedef {ReturnType<typeof openPage>} Page */

/** The page has done with what it was told, and what it asks for then has come to the viewer. */
export async function settled() {
  for (let turns = 0; turns < 10; turns += 1) await new Promise((done) => setImmediate(done));
}

/** @param {readonly { text: string }[]} prompts */
export const wordsOf = (prompts) => prompts.map(({ text }) => text);

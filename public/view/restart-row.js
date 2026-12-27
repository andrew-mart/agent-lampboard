// @ts-check
// The row of a session's details that restarts it in its own herdr tab, or quits its agent to the tab's shell: a first press
// asks, a second within a few seconds does it. Codex and agy resume plainly. Only Claude Code offers extra variables or
// a different launcher. The row is there while one of them runs the session in herdr (style.css: .head-detail).
import { compactAtOf } from '../model/agy-compact.js';
import { askerNames } from '../model/composer.js';
import { agentOfSession, placeOf } from '../model/herdr.js';
import { unheard } from '../model/herdr-commands.js';
import { isRecord } from '../model/narrow.js';
import { paneAddress } from '../model/page-address.js';
import { askViewer } from './ask-viewer.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/herdr.js').HerdrLayout} HerdrLayout
 * @typedef {import('../model/herdr-commands.js').Done} Done
 * @typedef {import('../model/herdr-commands.js').RestartLauncher} RestartLauncher
 */

/** How long a button waits for the second press that confirms it. */
const askingMs = 5000;

/**
 * @param {string} sessionId
 * @param {object} actions
 * @param {import('../model/herdr-commands.js').CarryOut} actions.carryOut
 * @param {import('./page-address.js').PageAddress['willLead']} actions.willLead — to the shell of an agent that quits
 */
export function createRestartRow(sessionId, { carryOut, willLead }) {
  const compact = compactAtBox(sessionId, readAgyCompact(sessionId));
  /** @param {RestartLauncher} launcher @param {'none' | 'given'} variables @returns {Promise<Done>} */
  const restart = async (launcher, variables) => {
    if (compact.element.hidden) return carryOut('restartSession', { session: sessionId, variables, launcher });
    const at = compact.asked();
    // what is no threshold restarts nothing: the box says why
    return at.ok ? carryOut('restartSession', { session: sessionId, variables, launcher, compactAt: at.compactAt }) : { ok: false, error: 'failed' };
  };
  const restarts = [
    restartButton(sessionId, { variables: 'none', launcher: 'as-it-ran', restart }),
    restartButton(sessionId, { variables: 'given', launcher: 'as-it-ran', restart }),
    restartButton(sessionId, { variables: 'none', launcher: 'other', restart }),
  ];
  const exit = exitButton(sessionId, { exit: () => carryOut('exitSession', { session: sessionId }), willLead });
  const name = h('dt', { text: 'Restart' });
  const row = h('div', { className: 'head-detail' }, [name, h('dd', { className: 'head-restarts' }, [compact.element, ...restarts.map(({ button }) => button), exit.button])]);
  return {
    row,
    /** @param {HerdrLayout} layout @param {{ isThroughGpt: boolean }} runs — how its Claude Code answers now */
    show(layout, { isThroughGpt }) {
      compact.show(layout);
      for (const { show } of restarts) show(layout, isThroughGpt);
      exit.show(layout);
      name.textContent = restarts.some(({ button }) => !button.hidden) ? 'Restart' : 'Exit';
    },
  };
}

/**
 * Where an agy session compacts, as the viewer keeps it; none — agy's own, or the viewer out of reach.
 * @param {string} sessionId
 * @returns {Promise<string | undefined>}
 */
async function readAgyCompact(sessionId) {
  const answer = await askViewer('/api/agy-compact', { session: sessionId });
  return isRecord(answer) ? compactAtOf(answer.compactAt) : undefined;
}

/**
 * The box beside an agy session's restart of where it compacts its conversation — agy's AGY_CLI_AUTO_COMPACT_OVERRIDE,
 * kept for the session by the viewer and set at every start of it from the page: what is kept for it now, to change — a
 * count of tokens, K or M of them, a share of the model's window; nothing — agy's own. What is no threshold is marked
 * so and not asked for; what is typed before the kept one comes is left as typed. There while the session runs in agy
 * in a herdr tab, the viewer having agy.
 * @param {string} sessionId
 * @param {Promise<string | undefined>} kept — the session's threshold kept now; none: agy's own
 * @returns {{ element: HTMLInputElement, asked: () => ({ ok: true, compactAt: string | null } | { ok: false }), show: (layout: HerdrLayout) => void }}
 *   — asked: the threshold to restart with — null: agy's own, as the request says it — or none, what is typed being no
 *   threshold
 */
function compactAtBox(sessionId, kept) {
  const element = h('input', { className: 'head-compact', attrs: { type: 'text', placeholder: "Compacts at agy's own", spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Where agy compacts the session' } });
  element.title = "Where agy compacts this conversation, from its next start on: tokens (700000), K or M of them (800K, 0.5M), or a share of the model's window (80%); empty — agy's own";
  let typed = false;
  /** @returns {{ ok: true, compactAt: string | null } | { ok: false }} */
  const asked = () => {
    if (element.value.trim() === '') return { ok: true, compactAt: null };
    const at = compactAtOf(element.value);
    return at === undefined ? { ok: false } : { ok: true, compactAt: at };
  };
  const mark = () => {
    element.classList.toggle('invalid', !asked().ok);
  };
  element.addEventListener('input', () => {
    typed = true;
    mark();
  });
  void kept.then((at) => {
    if (typed || at === undefined) return;
    element.value = at;
    mark();
  });
  element.hidden = true;
  return {
    element,
    asked,
    show(layout) {
      const pane = placeOf(layout, { kind: 'session', id: sessionId })?.pane;
      element.hidden = !(pane?.agent === 'agy' && layout.agy === true);
    },
  };
}

/**
 * How a button that asks for a second press stands: it asks for the first, or for the second; what it does was not done, or nothing
 * was heard of it; or it was done, and a press has nothing more to do.
 * @typedef {'ready' | 'asking' | 'failed' | 'unheard' | 'done'} Standing
 */

/** @param {import('../model/herdr-commands.js').NotDone<string>} outcome @returns {Standing} */
const notDone = ({ error }) => (error === 'no-answer' ? 'unheard' : 'failed');

/**
 * A button that does what it says at a second press within a few seconds: the first has it ask for that.
 * @param {string} className
 * @param {object} how
 * @param {(standing: Standing) => { words: string, title: string, glyph: string }} how.says
 * @param {() => Promise<Standing>} how.act — how it stands once that is over
 */
function askingButton(className, { says, act }) {
  const button = h('button', { className, attrs: { type: 'button', hidden: '' } });
  /** @type {Standing} */
  let standing = 'ready';
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let forgetting;
  /** @param {Standing} next */
  const stand = (next) => {
    clearTimeout(forgetting);
    standing = next;
    const { words, title, glyph } = says(next);
    button.classList.toggle('asking', next === 'asking');
    button.classList.toggle('failed', next === 'failed' || next === 'unheard');
    button.title = title;
    button.setAttribute('aria-label', title);
    button.replaceChildren(icon(glyph), h('span', { text: words }));
  };
  button.addEventListener('click', () => {
    if (standing === 'done') return;
    if (standing !== 'asking') {
      stand('asking');
      forgetting = setTimeout(() => stand('ready'), askingMs);
      return;
    }
    stand('ready');
    button.disabled = true;
    void act().then((next) => {
      button.disabled = false;
      stand(next);
    });
  });
  stand('ready');
  return { button, stand, standing: () => standing };
}

/**
 * @param {string} sessionId
 * @param {{
 *   variables: 'given' | 'none',
 *   launcher: 'as-it-ran' | 'other',
 *   restart: (launcher: RestartLauncher, variables: 'given' | 'none') => Promise<Done>,
 * }} how — variables: those the viewer was given set ahead of Claude Code, or none; launcher: the one it runs in, or the
 *   other; restart: the session restarted, once confirmed
 */
function restartButton(sessionId, { variables: set, launcher, restart }) {
  /** The agent in the session's tab, as herdr told it last. */
  let agent = 'Claude Code';
  let runsThroughGpt = false;
  /** The variables the session restarts with, as the viewer tells them. @type {readonly string[]} */
  let variables = [];
  /** @returns {RestartLauncher} */
  const target = () => {
    if (launcher === 'as-it-ran') return launcher;
    return runsThroughGpt ? 'claude' : 'claude-gpt';
  };
  const { button, stand, standing } = askingButton('head-restart', {
    says(state) {
      const to = target();
      const where = { 'as-it-ran': '', claude: ' in ordinary Claude Code', 'claude-gpt': ' through GPT' }[to];
      const resumed = `${agent} quits in its tab — its turn and background commands end — and resumes the session there${where}${variables.length === 0 ? '' : `, with ${variables.join(' ')}`}`;
      if (state === 'asking') return { words: 'Press again to restart', title: `Press again to restart: ${resumed}`, glyph: 'check' };
      if (state === 'failed') return { words: 'Not restarted — try again', title: 'The session could not be restarted — press to try again', glyph: 'reload' };
      if (state === 'unheard') return { words: 'No answer — it may have restarted', title: `${unheard} Press to try again`, glyph: 'reload' };
      const ready = { 'as-it-ran': variables.length === 0 ? 'Restart the session' : `Restart with ${variables.join(' ')}`, claude: 'Restart in Claude Code', 'claude-gpt': 'Restart in Claude GPT' };
      return { words: ready[to], title: `Restart the session: ${resumed}`, glyph: 'reload' };
    },
    async act() {
      const outcome = await restart(target(), set);
      return outcome.ok ? 'ready' : notDone(outcome);
    },
  });
  return {
    button,
    /** @param {HerdrLayout} layout @param {boolean} isThroughGpt */
    show(layout, isThroughGpt) {
      runsThroughGpt = isThroughGpt;
      const pane = placeOf(layout, { kind: 'session', id: sessionId })?.pane;
      const plain = set === 'none' && launcher === 'as-it-ran';
      const restarting = pane?.agent === 'claude' || (plain && (pane?.agent === 'codex' || (pane?.agent === 'agy' && layout.agy === true))) ? pane.agent : undefined;
      variables = set === 'given' ? (layout.restartEnv ?? []) : [];
      button.hidden = restarting === undefined || (set === 'given' && variables.length === 0) || (launcher === 'other' && layout.claudeGpt !== true);
      if (restarting !== undefined) agent = askerNames[restarting];
      if (standing() === 'ready' || (button.hidden && standing() === 'asking')) stand('ready');
    },
  };
}

/**
 * The button beside the restarts that quits the session's agent — Claude Code, Codex or agy — to its tab's shell: its
 * turn and background commands end, the tab stays at its shell's prompt. There while one of them runs the session in a
 * herdr tab. Once the agent quit it says so, until herdr no longer tells the agent in the tab — herdr takes a few
 * seconds to see it gone, and a press meanwhile finds nothing to quit — and the page goes on to the tab's terminal.
 * @param {string} sessionId
 * @param {{ exit: () => Promise<Done>, willLead: import('./page-address.js').PageAddress['willLead'] }} how
 */
function exitButton(sessionId, { exit, willLead }) {
  /** The agent in the session's tab, as herdr told it last. */
  let agent = 'Claude Code';
  /** The session's pane, as herdr told it last. @type {string | undefined} */
  let paneId;
  const { button, stand, standing } = askingButton('head-restart head-exit', {
    says(state) {
      const quits = `${agent} quits in its tab — its turn and background commands end — and the tab stays at its shell`;
      if (state === 'asking') return { words: 'Press again to exit', title: `Press again to exit: ${quits}`, glyph: 'check' };
      if (state === 'failed') return { words: 'Not exited — try again', title: `${agent} did not quit — press to try again`, glyph: 'shell' };
      if (state === 'unheard') return { words: 'No answer — it may have quit', title: `${unheard} Press to try again`, glyph: 'shell' };
      if (state === 'done') return { words: 'Exited to the terminal', title: `${agent} quit — the tab is at its shell`, glyph: 'check' };
      return { words: 'Exit to the terminal', title: `Exit to the terminal: ${quits}`, glyph: 'shell' };
    },
    async act() {
      // herdr looked at again once the agent quit has the session in no pane
      const from = paneId;
      const lead = willLead();
      const outcome = await exit();
      if (!outcome.ok) return notDone(outcome);
      if (from !== undefined) lead(paneAddress(from));
      return 'done';
    },
  });
  return {
    button,
    /** @param {HerdrLayout} layout */
    show(layout) {
      const quitting = agentOfSession(layout, sessionId);
      button.hidden = quitting === undefined;
      paneId = placeOf(layout, { kind: 'session', id: sessionId })?.pane.id;
      if (quitting !== undefined) agent = askerNames[quitting];
      if (button.hidden || standing() === 'ready') stand('ready');
    },
  };
}

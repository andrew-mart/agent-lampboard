// @ts-check
// A button in a session's details that restarts it: Claude Code or Antigravity CLI quits in the session's herdr tab —
// its turn and its background commands end — and starts again there resuming the session: plainly (Claude Code or agy),
// or — for Claude Code — with the variables the viewer was given (--restart-env), which that button names; or in the
// other launcher than it runs in — through GPT, or in ordinary Claude Code. A first press asks — the button says to
// press again — a second, within a few seconds, restarts; there while the session runs in Claude Code or agy (when the
// viewer has agy) in a herdr tab — the one with variables only for Claude Code while there are some, the one in the
// other launcher only for Claude Code while the viewer has Claude Code through GPT — none otherwise.
import { compactAtOf } from '../model/agy-compact.js';
import { askerNames } from '../model/composer.js';
import { placeOf } from '../model/herdr.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * The box beside an agy session's restart of where it compacts its conversation — agy's AGY_CLI_AUTO_COMPACT_OVERRIDE,
 * kept for the session by the viewer and set at every start of it from the page: what is kept for it now, to change — a
 * count of tokens, K or M of them, a share of the model's window; nothing — agy's own. What is no threshold is marked
 * so and not asked for; what is typed before the kept one comes is left as typed. There while the session runs in agy
 * in a herdr tab, the viewer having agy.
 * @param {string} sessionId
 * @param {Promise<string | undefined>} kept — the session's threshold kept now; none: agy's own
 * @returns {{ element: HTMLInputElement, asked: () => ({ ok: true, compactAt: string | null } | { ok: false }), show: (layout: import('../model/herdr.js').HerdrLayout) => void }}
 *   — asked: the threshold to restart with — null: agy's own, as the request says it — or none, what is typed being no
 *   threshold
 */
export function compactAtBox(sessionId, kept) {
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
      const pane = placeOf(layout, { kind: 'session', id: sessionId })?.tab.panes.find((one) => one.session === sessionId);
      element.hidden = !(pane?.agent === 'agy' && layout.agy === true);
    },
  };
}

/** How long the button waits for the second press that confirms a restart. */
const askingMs = 5000;

/**
 * @param {HTMLButtonElement} button
 * @param {string} sessionId
 * @param {{ variables: 'given' | 'none', launcher: 'as-it-ran' | 'other', throughGpt: () => boolean, restart: (launcher: import('../model/herdr.js').RestartLauncher) => Promise<import('../model/herdr.js').TabChange> }} how
 *   — variables: those the viewer was given set ahead of Claude Code, or none; launcher: the one it runs in, or the other;
 *   throughGpt: whether the session runs through GPT now; restart: the session restarted, once confirmed
 * @returns {(layout: import('../model/herdr.js').HerdrLayout) => void} — the button shown anew for what herdr has now
 */
export function restartButton(button, sessionId, { variables: set, launcher, throughGpt, restart }) {
  /** The agent in the session's tab, as herdr told it last. */
  let agent = 'Claude Code';
  /** The variables the session restarts with, as the viewer tells them. */
  /** @type {readonly string[]} */
  let variables = [];
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let asking;
  /** @returns {import('../model/herdr.js').RestartLauncher} */
  const target = () => (launcher === 'as-it-ran' ? 'as-it-ran' : throughGpt() ? 'claude' : 'claude-gpt');
  /** @param {'ready' | 'asking' | 'failed'} state */
  const draw = (state) => {
    const to = target();
    const where = { 'as-it-ran': '', claude: ' in ordinary Claude Code', 'claude-gpt': ' through GPT' }[to];
    const resumed = `${agent} quits in its tab — its turn and background commands end — and resumes the session there${where}${variables.length === 0 ? '' : `, with ${variables.join(' ')}`}`;
    const ready = { 'as-it-ran': variables.length === 0 ? 'Restart the session' : `Restart with ${variables.join(' ')}`, claude: 'Restart in Claude Code', 'claude-gpt': 'Restart in Claude GPT' }[to];
    const titles = { ready: `Restart the session: ${resumed}`, asking: `Press again to restart: ${resumed}`, failed: 'The session could not be restarted — press to try again' };
    const words = { ready, asking: 'Press again to restart', failed: 'Not restarted — try again' };
    button.classList.toggle('asking', state === 'asking');
    button.classList.toggle('failed', state === 'failed');
    button.title = titles[state];
    button.setAttribute('aria-label', button.title);
    button.replaceChildren(icon(state === 'asking' ? 'check' : 'reload'), h('span', { text: words[state] }));
  };
  const settle = () => {
    clearTimeout(asking);
    asking = undefined;
  };
  button.hidden = true;
  draw('ready');
  button.addEventListener('click', () => {
    if (asking === undefined) {
      asking = setTimeout(() => {
        asking = undefined;
        draw('ready');
      }, askingMs);
      draw('asking');
      return;
    }
    settle();
    draw('ready');
    button.disabled = true;
    void restart(target()).then((outcome) => {
      button.disabled = false;
      draw(outcome.ok ? 'ready' : 'failed');
    });
  });
  return (layout) => {
    const pane = placeOf(layout, { kind: 'session', id: sessionId })?.tab.panes.find((one) => one.session === sessionId);
    const restarting = pane?.agent === 'claude' || (pane?.agent === 'agy' && layout.agy === true && set === 'none' && launcher === 'as-it-ran') ? pane.agent : undefined;
    variables = set === 'given' ? (layout.restartEnv ?? []) : [];
    button.hidden = restarting === undefined || (set === 'given' && variables.length === 0) || (launcher === 'other' && layout.claudeGpt !== true);
    if (restarting !== undefined) agent = askerNames[restarting];
    if (button.hidden) settle();
    if (asking === undefined && !button.classList.contains('failed')) draw('ready');
  };
}

/**
 * The button beside the restarts that quits the session's agent — Claude Code, Codex or agy — to its tab's shell: its
 * turn and background commands end, the tab stays at its shell's prompt. A first press asks, a second within a few
 * seconds quits; there while one of them runs the session in a herdr tab. Once the agent quit it says so, until herdr
 * no longer tells the agent in the tab — herdr takes a few seconds to see it gone, and a press meanwhile finds nothing
 * to quit — and the page goes on to the tab's terminal.
 * @param {HTMLButtonElement} button
 * @param {string} sessionId
 * @param {{ exit: () => Promise<import('../model/herdr.js').TabChange>, onExited: (paneId: string) => void }} how — exit:
 *   the agent quit, once confirmed; onExited: it quit — its pane as herdr told it when Exit was pressed: herdr looked at
 *   again once it quit has the session in no pane
 * @returns {(layout: import('../model/herdr.js').HerdrLayout) => void} — the button shown anew for what herdr has now
 */
export function exitButton(button, sessionId, { exit, onExited }) {
  /** The agent in the session's tab, as herdr told it last. */
  let agent = 'Claude Code';
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let asking;
  /** The agent quit from here, herdr telling it in the tab still. */
  let exited = false;
  /** The session's pane, as herdr told it last. */
  /** @type {string | undefined} */
  let paneId;
  /** @param {'ready' | 'asking' | 'failed' | 'exited'} state */
  const draw = (state) => {
    const quits = `${agent} quits in its tab — its turn and background commands end — and the tab stays at its shell`;
    const titles = { ready: `Exit to the terminal: ${quits}`, asking: `Press again to exit: ${quits}`, failed: `${agent} did not quit — press to try again`, exited: `${agent} quit — the tab is at its shell` };
    const words = { ready: 'Exit to the terminal', asking: 'Press again to exit', failed: 'Not exited — try again', exited: 'Exited to the terminal' };
    button.classList.toggle('asking', state === 'asking');
    button.classList.toggle('failed', state === 'failed');
    button.title = titles[state];
    button.setAttribute('aria-label', button.title);
    button.replaceChildren(icon(state === 'asking' || state === 'exited' ? 'check' : 'shell'), h('span', { text: words[state] }));
  };
  const settle = () => {
    clearTimeout(asking);
    asking = undefined;
  };
  button.hidden = true;
  draw('ready');
  button.addEventListener('click', () => {
    if (exited) return;
    if (asking === undefined) {
      asking = setTimeout(() => {
        asking = undefined;
        draw('ready');
      }, askingMs);
      draw('asking');
      return;
    }
    settle();
    draw('ready');
    button.disabled = true;
    const from = paneId;
    void exit().then((outcome) => {
      button.disabled = false;
      exited = outcome.ok;
      draw(outcome.ok ? 'exited' : 'failed');
      if (outcome.ok && from !== undefined) onExited(from);
    });
  });
  return (layout) => {
    const pane = placeOf(layout, { kind: 'session', id: sessionId })?.tab.panes.find((one) => one.session === sessionId);
    const quitting = pane?.agent === 'claude' || pane?.agent === 'codex' || pane?.agent === 'agy' ? pane.agent : undefined;
    button.hidden = quitting === undefined;
    paneId = pane?.id;
    if (quitting !== undefined) agent = askerNames[quitting];
    if (button.hidden) {
      settle();
      exited = false;
      button.classList.remove('failed');
    }
    if (asking === undefined && !exited && !button.classList.contains('failed')) draw('ready');
  };
}

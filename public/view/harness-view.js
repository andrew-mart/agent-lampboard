// @ts-check
// A session's harness in the side panel: what its context consists of (context-view.js), and what its agent works with (harness-lists.js),
// each under a tab. It is asked for while the panel shows it, and drawn anew when something of it changed: what its reader unfolded
// stays so.
import { refusalWords } from '../model/harness-words.js';
import { contextParts } from './context-view.js';
import { h } from './dom.js';
import { eventParts, hooksParts, pluginsParts, rulesParts, serversParts, skillsParts } from './harness-lists.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/harness.js').Harness} Harness
 * @typedef {'context' | 'events' | 'rules' | 'skills' | 'mcp' | 'hooks' | 'plugins'} HarnessTab
 * @typedef {{ of: 'skill', key: string, state: import('../model/harness.js').SkillState, scope: 'user' | 'project' } | { of: 'server' | 'hook' | 'plugin', key: string, isOn: boolean }} SwitchAsked
 * @typedef {{ place: string | undefined, at: number | undefined }} FeedPlace — where in the feed something is, or else when it was
 *
 * What the view is given of the session.
 * @typedef {object} HarnessSource
 * @property {() => Promise<Harness | undefined>} load None when the viewer does not tell.
 * @property {(source: { line: number, part: number }) => Promise<string | undefined>} text Of a piece of the context, as the model has it.
 * @property {(asked: SwitchAsked) => Promise<{ command: string | undefined } | { error: string }>} switchTo command: to be typed in the session.
 * @property {(command: string) => Promise<boolean>} typeCommand
 * @property {(question: string) => void} askAside A side question, /btw.
 * @property {(place: FeedPlace) => void} goTo
 * @property {() => number | undefined} windowSize How many tokens the model takes at most.
 * @property {() => number} now
 *
 * What the parts of the view do.
 * @typedef {object} HarnessActs
 * @property {(key: string, head: readonly HTMLElement[], more: () => readonly HTMLElement[], words?: string, control?: HTMLElement) => HTMLElement} fold
 *   A row that unfolds; words: a line under it; control: what stands at its end.
 * @property {(key: string) => boolean} isOpen
 * @property {(key: string) => void} turn Opens it, or closes it.
 * @property {(tab: HarnessTab) => void} openTab
 * @property {(source: { line: number, part: number }, ifEmpty?: string) => HTMLElement} textOf ifEmpty: what is told of one that has no words.
 * @property {(asked: SwitchAsked, then: string) => Promise<void>} switchTo then: what is said once it is done.
 * @property {HarnessSource['goTo']} goTo
 * @property {HarnessSource['askAside']} askAside
 * @property {HarnessSource['windowSize']} windowSize
 * @property {HarnessSource['now']} now
 * @property {import('./overlays.js').Overlays} overlays
 */

/** @type {Readonly<Record<HarnessTab, { name: string, parts: (harness: Harness, acts: HarnessActs) => readonly HTMLElement[], count: (harness: Harness) => number | undefined }>>} */
const tabs = {
  context: { name: 'Context', parts: contextParts, count: () => undefined },
  events: { name: 'Events', parts: eventParts, count: ({ firings }) => firings.length },
  rules: { name: 'Rules', parts: rulesParts, count: ({ rules }) => rules.filter(({ tokens }) => tokens > 0).length },
  skills: { name: 'Skills', parts: skillsParts, count: ({ skills }) => skills.filter(({ state }) => state !== 'off').length },
  mcp: { name: 'MCP', parts: serversParts, count: ({ servers }) => servers.filter(({ status }) => status === 'connected').length },
  hooks: { name: 'Hooks', parts: hooksParts, count: ({ hooks }) => hooks.filter(({ isOff, scope }) => isOff !== true && scope !== 'session').length },
  plugins: { name: 'Plugins', parts: pluginsParts, count: ({ plugins }) => plugins.filter(({ isOn }) => isOn).length },
};
const tabNames = /** @type {readonly HarnessTab[]} */ (['context', 'events', 'rules', 'skills', 'mcp', 'hooks', 'plugins']);

/** What there is while no session is open whose harness is known. @type {HarnessSource} */
const nobody = { load: async () => undefined, text: async () => undefined, switchTo: async () => ({ error: 'no-answer' }), typeCommand: async () => false, askAside: () => undefined, goTo: () => undefined, windowSize: () => undefined, now: () => Date.now() };

/** One for the page: it follows the session that is open. @param {import('./overlays.js').Overlays} overlays */
export function createHarnessView(overlays) {
  let source = nobody;
  const said = h('div', { className: 'harness-said', attrs: { role: 'status', hidden: '' } });
  const body = h('div', { className: 'harness-body' });
  const buttons = tabNames.map((tab) => ({ tab, button: h('button', { className: 'harness-tab', attrs: { type: 'button', role: 'tab' } }) }));
  const element = h('div', { className: 'harness' }, [h('div', { className: 'harness-tabs', attrs: { role: 'tablist', 'aria-label': 'Harness' } }, buttons.map(({ button }) => button)), said, body]);
  /** @type {HarnessTab} */
  let shown = 'context';
  /** @type {Harness | undefined} */
  let harness;
  /** What is drawn, to draw it again only when that changes. */
  let drawn = '';
  /** The rows unfolded, by their keys. @type {Set<string>} */
  const opened = new Set();
  /** The texts read, by their places: a row drawn anew has its own at once. @type {Map<string, Promise<string | undefined>>} */
  const texts = new Map();

  /** @param {string | undefined} words @param {HTMLElement} [more] */
  const say = (words, more) => {
    said.replaceChildren(...(words === undefined ? [] : [h('span', { text: words }), ...(more === undefined ? [] : [more])]));
    said.hidden = words === undefined;
  };

  /** @type {HarnessActs} */
  const acts = {
    fold(key, head, more, words = '', control) {
      const caret = h('span', { className: 'harness-caret' }, [icon('chevron')]);
      const line = h('div', { className: 'harness-row-head', attrs: { role: 'button', tabindex: '0', 'aria-expanded': String(opened.has(key)) } }, [caret, ...head]);
      const under = h('div', { className: 'harness-row-more' });
      const row = h('div', { className: 'harness-row' }, [h('div', { className: 'harness-row-line' }, control === undefined ? [line] : [line, control]), ...(words === '' ? [] : [h('div', { className: 'harness-words', text: words })]), under]);
      const draw = () => {
        const isOpen = opened.has(key);
        line.setAttribute('aria-expanded', String(isOpen));
        row.classList.toggle('open', isOpen);
        under.replaceChildren(...(isOpen ? more() : []));
      };
      const turn = () => {
        if (!opened.delete(key)) opened.add(key);
        draw();
      };
      line.addEventListener('click', (event) => {
        // a file's name opens the file
        if (!(event.target instanceof window.Element) || event.target.closest('a') === null) turn();
      });
      line.addEventListener('keydown', (event) => {
        if (event.target !== line || (event.key !== 'Enter' && event.key !== ' ') || event.repeat) return;
        event.preventDefault();
        turn();
      });
      draw();
      return row;
    },
    isOpen: (key) => opened.has(key),
    turn(key) {
      if (!opened.delete(key)) opened.add(key);
      draw();
    },
    openTab: (tab) => openTab(tab),
    textOf(place, ifEmpty = 'It has no words.') {
      const key = `${place.line}:${place.part}`;
      const reading = texts.get(key) ?? source.text(place);
      texts.set(key, reading);
      const text = h('pre', { className: 'harness-text', text: 'Reading…' });
      void reading.then((words) => {
        text.textContent = words === undefined ? 'The viewer does not have the text.' : words === '' ? ifEmpty : words;
        if (words === undefined) texts.delete(key);
      });
      return text;
    },
    async switchTo(asked, then) {
      // another session may be open by the time that it is done
      const pressedOver = source;
      say('Changing it…');
      const outcome = await pressedOver.switchTo(asked);
      const command = 'error' in outcome ? undefined : outcome.command;
      const isTyped = command !== undefined && (await pressedOver.typeCommand(command));
      if (pressedOver !== source) return;
      if ('error' in outcome) return say(`Not changed: ${refusalWords(outcome.error)}.`);
      say(command === undefined ? then : isTyped ? `${command} is typed in the session. ${then}` : `Type ${command} in a session for it to take that. ${then}`);
      await reload();
    },
    goTo: (place) => source.goTo(place),
    askAside: (question) => source.askAside(question),
    windowSize: () => source.windowSize(),
    now: () => source.now(),
    overlays,
  };

  const draw = () => {
    for (const { tab, button } of buttons) {
      const count = harness === undefined ? undefined : tabs[tab].count(harness);
      button.replaceChildren(h('span', { text: tabs[tab].name }), ...(count === undefined || count === 0 ? [] : [h('span', { className: 'harness-count', text: String(count) })]));
      button.setAttribute('aria-selected', String(tab === shown));
    }
    if (harness === undefined) return body.replaceChildren(h('div', { className: 'panel-message', text: drawn === '' ? 'Reading the session…' : 'The viewer does not tell of this session.' }));
    const unknown = harness.isSetUpKnown || shown === 'context' || shown === 'events' ? [] : [h('div', { className: 'harness-about', text: "Codex's app server does not answer: only what the session itself tells is here. Start it by codex app-server daemon start." })];
    body.replaceChildren(...unknown, ...tabs[shown].parts(harness, acts));
  };
  /** @param {HarnessTab} tab */
  const openTab = (tab) => {
    shown = tab;
    say(undefined);
    draw();
    element.closest('.panel-body')?.scrollTo({ top: 0 });
  };
  for (const { tab, button } of buttons) button.addEventListener('click', () => openTab(tab));

  const reload = async () => {
    const asked = source;
    const told = await asked.load();
    // another session was opened meanwhile; or out of reach for a moment, it keeps what it has
    if (asked !== source || (told === undefined && harness !== undefined)) return;
    const now = JSON.stringify(told ?? 'none');
    if (now === drawn) return;
    drawn = now;
    harness = told;
    draw();
  };
  draw();

  return {
    element,
    reload,
    summary: () => undefined,
    /** The session that is open now; none, if nothing is known of its harness. @param {HarnessSource | undefined} next */
    follow(next = nobody) {
      source = next;
      harness = undefined;
      drawn = '';
      texts.clear();
      say(undefined);
      draw();
    },
  };
}

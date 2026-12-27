// @ts-check
// The settings of the view, as this browser keeps them (model/view-settings.js): applied to the page, most by an attribute
// of its root, which the styles go by; and what they are chosen by, over whatever the page shows.
import { actionLabel, choices, nextChoice, textSizeStep } from '../model/view-settings.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { relabelTables } from './markdown.js';
import { recall, remember } from './remembered.js';
import { activityModeEvent } from './session-view.js';

/** @typedef {import('../model/view-settings.js').SettingKey} SettingKey */
/** @typedef {'notes' | 'phrases' | 'diagnostics'} HeardKey — one that something on the page is to hear of */
/** @typedef {ReturnType<typeof createSettings>} Settings */

/** Those with a button over what is shown, in the order of the buttons, and those used rarely, behind ⋯ on a wide screen too. */
/** @type {readonly SettingKey[]} */
const atHand = ['activity', 'edits', 'service', 'outline', 'copy'];
/** @type {readonly SettingKey[]} */
const rare = ['width', 'tables', 'lamps', 'notes', 'theme', 'sound', 'phrases', 'meters', 'diagnostics'];

/**
 * The icon of a setting's button. Where it shows what a press does — folded actions unfolded, the conversation widened — it
 * goes by the option a press leads to.
 * @type {Partial<Record<SettingKey, string | Readonly<Record<string, string>>>>}
 */
const glyphs = {
  activity: { detailed: 'unfold', compact: 'fold' },
  edits: 'edit',
  service: 'eye',
  outline: 'list',
  copy: 'copy',
  width: { full: 'widen', column: 'narrow' },
  tables: 'table',
  lamps: 'agent',
  notes: 'type',
  theme: 'moon',
  sound: 'bell',
  phrases: 'type',
  meters: 'gauge',
  diagnostics: 'sliders',
};

/** @type {readonly SettingKey[]} */
const onRoot = ['service', 'outline', 'tables', 'width', 'lamps', 'meters'];
/** @type {readonly HeardKey[]} */
const heard = ['notes', 'phrases', 'diagnostics'];

/** @param {(change: () => void) => void} keepPlace — runs a change that resizes the feed, its reader staying where they were */
export function createSettings(keepPlace) {
  /** @type {Map<HeardKey, Set<() => void>>} */
  const listeners = new Map(heard.map((key) => [key, new Set()]));

  /** @param {SettingKey} key */
  const get = (key) => {
    const kept = recall(`viewer.${key}`);
    /** @type {readonly string[]} */
    const options = choices[key];
    return options.includes(kept) ? kept : (options[0] ?? '');
  };
  /** @param {SettingKey} key @param {string} value */
  const set = (key, value) => {
    remember(`viewer.${key}`, value);
    keepPlace(applyAll);
  };
  /** Another window of the browser may have chosen some of them meanwhile. */
  const applyAll = () => {
    const root = document.documentElement;
    const theme = get('theme');
    if (theme === 'auto') delete root.dataset.theme;
    else root.dataset.theme = theme;
    for (const key of onRoot) root.dataset[key] = get(key);
    // in percent of the usual size
    root.style.setProperty('--text-size', String(Number(get('size')) / 100));
    root.style.setProperty('--note-text-size', String(Number(get('noteSize')) / 100));
    for (const key of heard) {
      if (root.dataset[key] === get(key)) continue;
      root.dataset[key] = get(key);
      for (const listener of listeners.get(key) ?? []) listener();
    }
    relabelTables(document);
    if (root.dataset.activity !== get('activity') || root.dataset.edits !== get('edits')) {
      root.dataset.activity = get('activity');
      root.dataset.edits = get('edits');
      document.dispatchEvent(new Event(activityModeEvent));
    }
    for (const button of document.querySelectorAll('button[data-setting]')) if (button instanceof HTMLButtonElement) label(button);
  };

  /** A button says, and mostly shows, what a press on it does: that changes with each. @param {HTMLButtonElement} button */
  const label = (button) => {
    const key = [...atHand, ...rare].find((one) => one === button.dataset.setting);
    if (key === undefined) return;
    const words = actionLabel(key, get(key));
    button.title = words;
    button.setAttribute('aria-label', words);
    const glyph = glyphs[key];
    const shown = typeof glyph === 'object' ? glyph[nextChoice(key, get(key))] : glyph;
    // the words are hidden over a session, and shown in the menu the buttons fold into on a narrow screen
    if (shown !== undefined) button.replaceChildren(icon(shown), h('span', { className: 'head-tool-label', text: words }));
  };
  /** @param {SettingKey} key */
  const buttonOf = (key) => {
    const button = h('button', { className: 'icon-button', attrs: { type: 'button', 'data-setting': key } });
    button.addEventListener('click', () => set(key, nextChoice(key, get(key))));
    label(button);
    return button;
  };
  /** @param {'size' | 'noteSize'} key @param {string} label */
  const sizeControl = (key, label) => textSizeControl({ label, size: () => get(key), choose: (size) => set(key, size) });

  return {
    get,
    set,
    applyAll,
    /**
     * @param {HeardKey} key
     * @param {() => void} listener — called once another is chosen, and as the settings are first applied
     * @returns {() => void} — stops it hearing
     */
    onChange(key, listener) {
      listeners.get(key)?.add(listener);
      return () => void listeners.get(key)?.delete(listener);
    },
    /** What stands over a session or a terminal: made anew for each. */
    controls: () => [h('span', { className: 'head-group' }, atHand.map(buttonOf))],
    /** What stands behind ⋯ there. */
    rareControls: () => [sizeControl('size', 'Text size'), sizeControl('noteSize', 'Note text size'), ...rare.map(buttonOf)],
  };
}

/**
 * The size of the conversation's text, or of the notes': a step smaller, the size it is now, a step larger.
 * @param {{ label: string, size: () => string, choose: (size: string) => void }} setting — label: whose text; size: in
 *   percent of the usual size, as the browser keeps it; choose: another one
 */
function textSizeControl({ label, size, choose }) {
  const smaller = h('button', { className: 'text-size-step', text: 'A−', title: 'Smaller text', attrs: { type: 'button', 'aria-label': 'Smaller text' } });
  const larger = h('button', { className: 'text-size-step', text: 'A+', title: 'Larger text', attrs: { type: 'button', 'aria-label': 'Larger text' } });
  const value = h('span', { className: 'text-size-value' });
  // the size as it is now, and a step past either end not there to press
  const show = () => {
    value.textContent = `${size()}%`;
    smaller.disabled = textSizeStep(size(), -1) === size();
    larger.disabled = textSizeStep(size(), 1) === size();
  };
  /** @param {-1 | 1} step */
  const go = (step) => () => {
    choose(textSizeStep(size(), step));
    show();
  };
  smaller.addEventListener('click', go(-1));
  larger.addEventListener('click', go(1));
  show();
  return h('div', { className: 'text-size', attrs: { role: 'group', 'aria-label': label } }, [h('span', { className: 'text-size-label', text: label }), smaller, value, larger]);
}

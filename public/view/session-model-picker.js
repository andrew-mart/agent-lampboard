// @ts-check
// The model and the effort of the session shown, chosen over it: Codex's and Antigravity CLI's from a list the viewer has, by
// /model typed into its terminal past the box, whose draft and pictures stay; Claude Code's in the menu it opens there.
import { findAgyModel, parseAgyEffort, parseAgyModelsReply, pickAgyEffort, pickAgyModel } from '../model/agy-models.js';
import { codexPickerModels } from '../model/codex-models.js';
import { placeOf } from '../model/herdr.js';
import { newId } from '../model/new-id.js';
import { modelName } from '../model/session-facts.js';
import { askViewer } from './ask-viewer.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { createModelPicker } from './model-picker.js';
import { sendWords } from './send-prompt.js';

/**
 * @typedef {object} PickerHooks
 * @property {() => void} onActiveChange — the picker is there now, or is not any more: it is while the agent runs in herdr
 * @property {() => void} onOpen
 */

/**
 * @param {string} id
 * @param {PickerHooks & { agent: import('../model/composer.js').Agent, openModels: () => Promise<boolean> }} options —
 *   openModels: has Claude Code open its menu, whether it did
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createSessionModelPicker(id, { agent, openModels, onActiveChange, onOpen }, overlays) {
  if (agent === 'claude') return claudePicker(id, { openModels, onActiveChange, onOpen }, overlays);
  const hooks = { set: (/** @type {string} */ args) => typed(id, `/model ${args}`), onActiveChange, onOpen };
  return agent === 'agy' ? agyPicker(id, hooks, overlays) : codexPicker(id, hooks, overlays);
}

/** A command typed into the session's terminal, no phrase of its user's. @param {string} id @param {string} command */
async function typed(id, command) {
  const sent = await sendWords(id, { id: newId(), text: command, phrase: false });
  return sent.kind === 'taken';
}

/** @typedef {PickerHooks & { set: (args: string) => Promise<boolean> }} CatalogHooks — set: /model typed with these, whether it was taken */

/**
 * @param {string} id
 * @param {CatalogHooks} hooks
 * @param {import('./overlays.js').Overlays} overlays
 */
function agyPicker(id, hooks, overlays) {
  return createModelPicker(id, {
    ...hooks,
    agent: 'agy',
    load: async () => parseAgyModelsReply(await askViewer('/api/agy/models')),
    find: findAgyModel,
    parseEffort: parseAgyEffort,
    choose: pickAgyModel,
    chooseEffort(model, level) {
      const effort = parseAgyEffort(level);
      return effort === undefined ? undefined : pickAgyEffort(model, effort);
    },
  }, overlays);
}

/**
 * @param {string} id
 * @param {CatalogHooks} hooks
 * @param {import('./overlays.js').Overlays} overlays
 */
function codexPicker(id, hooks, overlays) {
  return createModelPicker(id, {
    ...hooks,
    agent: 'codex',
    load: async () => codexPickerModels(await askViewer('/api/codex/models')),
    find: (models, name) => models.find((model) => model.name === name),
    parseEffort: (level) => level,
    choose(model, preferred) {
      const level = model.efforts.some((one) => one.level === preferred) ? preferred : model.defaultLevel;
      const variant = model.efforts.find((one) => one.level === level);
      return { id: variant === undefined ? model.name : variant.id, model: model.name, effort: level };
    },
    chooseEffort(model, level) {
      const variant = model.efforts.find((one) => one.level === level);
      return variant === undefined ? undefined : { id: variant.id, model: model.name, effort: level };
    },
  }, overlays);
}

/**
 * Claude's catalog belongs to the running session. Its native dialog supplies the models, the effort
 * and the key for a session-only switch. Sending a model name, or /effort, would also save a default.
 * @param {string} id
 * @param {PickerHooks & { openModels: () => Promise<boolean> }} actions
 * @param {import('./overlays.js').Overlays} overlays
 */
function claudePicker(id, { openModels, onActiveChange, onOpen }, overlays) {
  const trigger = h('button', {
    className: 'fact fact-model fact-model-pick', title: 'Choose model and effort for this session',
    attrs: { type: 'button', hidden: '' },
  });
  const panel = h('div', { className: 'agy-model-popover', attrs: { role: 'status', hidden: '' } });
  /** @param {string | undefined} model @param {string | undefined} effort */
  const showCurrent = (model, effort) => {
    trigger.replaceChildren(icon('model'), h('span', { text: model === undefined ? 'Model' : modelName(model) }),
      ...(effort === undefined ? [] : [h('span', { className: 'fact-dim', text: effort })]),
      h('span', { className: 'fact-caret' }, [icon('chevron')]));
  };
  const close = () => overlays.close(panel);
  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    if (trigger.hidden || trigger.disabled) return;
    onOpen();
    trigger.disabled = true;
    panel.textContent = 'Opening Claude Code models…';
    // it goes by itself once the terminal shows them: a press elsewhere leaves it
    overlays.open(panel, { closesOn: 'escape' });
    void openModels().catch(() => false).then(() => {
      trigger.disabled = false;
      close();
    });
  });
  showCurrent(undefined, undefined);
  return {
    trigger, panel, showCurrent, close,
    /** @param {import('../model/herdr.js').HerdrLayout} layout */
    show(layout) {
      const active = placeOf(layout, { kind: 'session', id })?.tab.panes.some((pane) => pane.session === id && pane.agent === 'claude') === true;
      if (trigger.hidden === !active) return;
      trigger.hidden = !active;
      if (!active) close();
      onActiveChange();
    },
    dispose: close,
  };
}

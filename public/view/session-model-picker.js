// @ts-check
import { codexPickerModels } from '../model/codex-models.js';
import { placeOf } from '../model/herdr.js';
import { modelName } from '../model/session-facts.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { createModelPicker } from './model-picker.js';
import { createAgyModelPicker } from './agy-model-picker.js';

/**
 * @param {string} id
 * @param {{ agent: import('../model/composer.js').Agent, loadAgy: () => Promise<readonly import('../model/agy-models.js').AgyModel[]>,
 *   loadCodex: () => Promise<unknown>, send: (command: string) => Promise<boolean>,
 *   onActiveChange: () => void, onOpen: () => void }} options
 * @param {import('./overlays.js').Overlays} overlays
 */
export function createSessionModelPicker(id, { agent, loadAgy, loadCodex, send, onActiveChange, onOpen }, overlays) {
  if (agent === 'claude') return claudePicker(id, { send, onActiveChange, onOpen }, overlays);
  /** @param {string} args */
  const set = (args) => send(`/model ${args}`);
  if (agent === 'agy') return createAgyModelPicker(id, { load: loadAgy, set, onActiveChange, onOpen }, overlays);
  return createModelPicker(id, {
    agent, set, onActiveChange, onOpen,
    load: async () => codexPickerModels(await loadCodex()),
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
 * @param {{ send: (command: string) => Promise<boolean>, onActiveChange: () => void, onOpen: () => void }} actions
 * @param {import('./overlays.js').Overlays} overlays
 */
function claudePicker(id, { send, onActiveChange, onOpen }, overlays) {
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
    void send('/model').catch(() => false).then(() => {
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

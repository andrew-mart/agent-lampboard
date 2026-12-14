// @ts-check
import { codexPickerModels } from '../model/codex-models.js';
import { createModelPicker } from './model-picker.js';
import { createAgyModelPicker } from './agy-model-picker.js';

/**
 * @param {string} id
 * @param {{ agent: import('../model/composer.js').Agent, loadAgy: () => Promise<readonly import('../model/agy-models.js').AgyModel[]>,
 *   loadCodex: () => Promise<unknown>, send: (command: string) => Promise<boolean>,
 *   onActiveChange: () => void, onOpen: () => void }} options
 */
export function createSessionModelPicker(id, { agent, loadAgy, loadCodex, send, onActiveChange, onOpen }) {
  /** @param {string} args */
  const set = (args) => send(`/model ${args}`);
  if (agent !== 'codex') return createAgyModelPicker(id, { load: loadAgy, set, onActiveChange, onOpen });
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
  });
}

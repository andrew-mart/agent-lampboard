// @ts-check
import { findAgyModel, parseAgyEffort, pickAgyEffort, pickAgyModel } from '../model/agy-models.js';
import { createModelPicker } from './model-picker.js';

/** @typedef {import('../model/agy-models.js').AgyModel} AgyModel */

/**
 * @param {string} sessionId
 * @param {{ load: () => Promise<readonly AgyModel[]>, set: (modelId: string) => Promise<boolean>, onActiveChange?: () => void, onOpen?: () => void }} deps
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ trigger: HTMLButtonElement, panel: HTMLElement, show: (layout: import('../model/herdr.js').HerdrLayout) => void, showCurrent: (model: string | undefined, effort: string | undefined) => void, close: () => void, dispose: () => void }}
 */
export function createAgyModelPicker(sessionId, { load, set, onActiveChange, onOpen }, overlays) {
  return createModelPicker(sessionId, {
    agent: 'agy', load, set, onActiveChange, onOpen,
    find: findAgyModel, parseEffort: parseAgyEffort, choose: pickAgyModel,
    chooseEffort(model, level) {
      const effort = parseAgyEffort(level);
      return effort === undefined ? undefined : pickAgyEffort(model, effort);
    },
  }, overlays);
}

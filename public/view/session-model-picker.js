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
import { alongBar } from './placing.js';
import { sendWords } from './send-prompt.js';

/**
 * @typedef {object} PickerHooks
 * @property {() => void} onActiveChange — the picker is there now, or is not any more: it is while the agent runs in herdr
 * @property {() => void} onOpen
 */

/**
 * @typedef {object} ModelPicker
 * @property {HTMLButtonElement} trigger — says what the session runs on, and opens the choice
 * @property {HTMLElement} panel — the choice, for the head to hold
 * @property {(layout: import('../model/herdr.js').HerdrLayout) => void} show — what herdr has now
 * @property {(model: string | undefined, effort: string | undefined) => void} showCurrent — what the session runs on, as its status
 *   tells
 * @property {() => void} dispose
 */

/**
 * @param {string} id
 * @param {PickerHooks & { agent: import('../model/composer.js').Agent, openModels: () => Promise<boolean> }} options —
 *   openModels: has Claude Code open its menu, whether it did
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {ModelPicker}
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
  return listPicker(id, {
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
  return listPicker(id, {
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
    trigger, panel, showCurrent,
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

/**
 * @typedef {Readonly<{ name: string, efforts: readonly Readonly<{ level: string, id: string }>[] }>} Model
 * @typedef {Readonly<{ id: string, model: string, effort: string | undefined }>} Selection
 */

/**
 * An agent's models, and how one is chosen.
 * @template {Model} M
 * @typedef {object} Catalog
 * @property {'agy' | 'codex'} agent
 * @property {() => Promise<readonly M[]>} load
 * @property {(models: readonly M[], name: string | undefined) => M | undefined} find
 * @property {(told: string | undefined) => string | undefined} parseEffort — of the session's status
 * @property {(model: M, preferred: string | undefined) => Selection} choose — preferred: the effort until then, kept if the
 *   model has it
 * @property {(model: M, level: string) => Selection | undefined} chooseEffort
 */

/**
 * Subtle right-aligned hint of a model's effort choices inside the popover (e.g. "low–xhigh" or "medium").
 * @param {Model} model
 * @returns {string}
 */
function effortHint(model) {
  const first = model.efforts[0];
  const last = model.efforts.at(-1);
  if (first === undefined || last === undefined) return '';
  return first.level === last.level ? first.level : `${first.level}–${last.level}`;
}

/**
 * The model and the effort chosen from a list: a press on what the session runs on now opens it, with the efforts of that
 * model over the others. What is chosen shows at once, and is taken back if the terminal does not take it.
 * @template {Model} M
 * @param {string} sessionId
 * @param {Catalog<M> & CatalogHooks} catalogOf
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {ModelPicker}
 */
function listPicker(sessionId, { agent, load, find, parseEffort, choose, chooseEffort, set, onActiveChange, onOpen }, overlays) {
  /** What the session currently runs on, as reported by its status. @type {{ model: string | undefined, effort: string | undefined }} */
  let current = { model: undefined, effort: undefined };
  /** Optimistic target sent to the terminal, until confirmed or rejected. @type {Selection | undefined} */
  let asked;
  /** @type {readonly M[]} */
  let catalog = [];
  let loading = false;
  let loadedOnce = false;
  let active = false;

  const trigger = h('button', {
    className: 'fact fact-model fact-model-pick',
    title: 'Choose model and effort',
    attrs: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', hidden: '' },
  });
  const effortButtons = h('span', { className: 'segments', attrs: { role: 'group', 'aria-label': 'Effort of this session' } });
  const effortSection = h('div', { className: 'agy-effort-section', attrs: { hidden: '' } }, [
    h('span', { className: 'agy-picker-label', text: 'Effort' }),
    effortButtons,
  ]);
  const modelList = h('div', { className: 'agy-model-list', attrs: { role: 'group', 'aria-label': 'Models' } });
  const emptyNote = h('div', { className: 'agy-picker-empty', attrs: { hidden: '' } });
  const status = h('div', { className: 'agy-picker-status', attrs: { role: 'status' } });
  const panel = h('div', { className: 'agy-model-popover', attrs: { role: 'dialog', 'aria-label': 'Choose model and effort', hidden: '' } }, [
    effortSection,
    h('div', { className: 'agy-models-section' }, [
      h('span', { className: 'agy-picker-label', text: 'Model' }),
      emptyNote,
      modelList,
    ]),
    status,
  ]);

  const shown = () => (asked !== undefined ? { model: asked.model, effort: asked.effort } : current);

  const drawTrigger = () => {
    const state = shown();
    const parts = [icon('model'), h('span', { text: state.model ?? 'Model' })];
    if (state.effort !== undefined) parts.push(h('span', { className: 'fact-dim', text: state.effort }));
    parts.push(h('span', { className: 'fact-caret' }, [icon('chevron')]));
    trigger.replaceChildren(...parts);
  };

  /** @param {Selection} target */
  const apply = (target) => {
    const state = shown();
    if (target.model === state.model && target.effort === state.effort) return;
    asked = target;
    status.textContent = '';
    draw();
    void set(target.id)
      .catch(() => false)
      .then((taken) => {
        if (taken || asked !== target) return;
        asked = undefined;
        status.textContent = `Not set — the terminal did not take /model ${target.id}`;
        draw();
      });
  };

  const drawPanel = () => {
    const state = shown();
    const activeModel = find(catalog, state.model);
    const efforts = activeModel?.efforts ?? [];
    effortSection.hidden = efforts.length <= 1;
    effortButtons.replaceChildren(
      ...efforts.map((variant) => {
        const button = h('button', {
          className: 'segment',
          text: variant.level,
          title: `/model ${variant.id}`,
          attrs: { type: 'button', 'aria-pressed': String(variant.level === state.effort) },
        });
        button.addEventListener('click', () => {
          if (activeModel === undefined) return;
          const next = chooseEffort(activeModel, variant.level);
          if (next !== undefined) apply(next);
        });
        return button;
      }),
    );

    emptyNote.hidden = catalog.length > 0;
    if (loading) emptyNote.textContent = 'Loading models…';
    else emptyNote.textContent = loadedOnce ? 'No models available.' : '';
    modelList.replaceChildren(
      ...catalog.map((model) => {
        const selected = activeModel?.name === model.name;
        const hint = effortHint(model);
        const button = h(
          'button',
          {
            className: 'agy-model-option',
            title: model.name,
            attrs: { type: 'button', 'aria-pressed': String(selected) },
          },
          [
            h('span', { className: 'agy-model-mark' }, selected ? [icon('check')] : []),
            h('span', { className: 'agy-model-name', text: model.name }),
            ...(hint === '' ? [] : [h('span', { className: 'agy-model-hint', text: hint })]),
          ],
        );
        button.addEventListener('click', () => apply(choose(model, shown().effort)));
        return button;
      }),
    );
  };

  const draw = () => {
    drawTrigger();
    drawPanel();
  };

  const ensureLoaded = () => {
    if (catalog.length > 0 || loading) return;
    loading = true;
    drawPanel();
    void load()
      .then((models) => {
        catalog = models;
      })
      .catch(() => undefined)
      .finally(() => {
        loading = false;
        loadedOnce = true;
        drawPanel();
      });
  };

  const close = () => overlays.close(panel);
  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!panel.hidden) return close();
    onOpen();
    overlays.open(panel, alongBar(trigger));
    ensureLoaded();
  });

  draw();

  return {
    trigger,
    panel,
    show(layout) {
      const pane = placeOf(layout, { kind: 'session', id: sessionId })?.tab.panes.find((one) => one.session === sessionId);
      const nextActive = pane?.agent === agent;
      trigger.hidden = !nextActive;
      if (!nextActive) close();
      if (nextActive !== active) {
        active = nextActive;
        onActiveChange();
      }
    },
    showCurrent(model, effort) {
      const parsedEffort = parseEffort(effort);
      current = { model, effort: parsedEffort };
      if (asked !== undefined && asked.model === model && asked.effort === parsedEffort) asked = undefined;
      draw();
    },
    dispose: close,
  };
}

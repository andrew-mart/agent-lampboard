// @ts-check
// The session header owns the popover. Each agent supplies its model catalog and /model arguments.
import { placeOf } from '../model/herdr.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { alongBar } from './placing.js';

/**
 * @typedef {Readonly<{ name: string, efforts: readonly Readonly<{ level: string, id: string }>[] }>} Model
 * @typedef {Readonly<{ id: string, model: string, effort: string | undefined }>} Selection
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
 * @template {Model} M
 * @param {string} sessionId
 * @param {{ agent: 'agy' | 'codex', load: () => Promise<readonly M[]>, set: (args: string) => Promise<boolean>,
 *   onActiveChange: (() => void) | undefined, onOpen: (() => void) | undefined,
 *   find: (models: readonly M[], name: string | undefined) => M | undefined,
 *   parseEffort: (value: string | undefined) => string | undefined,
 *   choose: (model: M, preferred: string | undefined) => Selection,
 *   chooseEffort: (model: M, level: string) => Selection | undefined }} deps
 * @param {import('./overlays.js').Overlays} overlays
 * @returns {{ trigger: HTMLButtonElement, panel: HTMLElement, show: (layout: import('../model/herdr.js').HerdrLayout) => void, showCurrent: (model: string | undefined, effort: string | undefined) => void, close: () => void, dispose: () => void }}
 */
export function createModelPicker(sessionId, { agent, find, parseEffort, choose, chooseEffort, load, set, onActiveChange, onOpen }, overlays) {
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

    if (catalog.length === 0) {
      emptyNote.hidden = false;
      emptyNote.textContent = loading ? 'Loading models…' : loadedOnce ? 'No models available.' : '';
      modelList.replaceChildren();
      return;
    }
    emptyNote.hidden = true;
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
    onOpen?.();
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
        onActiveChange?.();
      }
    },
    showCurrent(model, effort) {
      const parsedEffort = parseEffort(effort);
      current = { model, effort: parsedEffort };
      if (asked !== undefined && asked.model === model && asked.effort === parsedEffort) asked = undefined;
      draw();
    },
    close,
    dispose: close,
  };
}

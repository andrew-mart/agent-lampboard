// @ts-check
// What a model and its effort are picked by: a row for each model, a button for each effort.
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * A model's row in a list of them.
 * @param {{ name: string, hint: string, title?: string, isChosen: boolean }} model
 * @param {() => void} onPick
 */
export function modelOption({ name, hint, title = name, isChosen }, onPick) {
  const row = h('button', { className: 'agy-model-option', title, attrs: { type: 'button', 'aria-pressed': String(isChosen) } }, [
    h('span', { className: 'agy-model-mark' }, isChosen ? [icon('check')] : []),
    h('span', { className: 'agy-model-name', text: name }),
    ...(hint === '' ? [] : [h('span', { className: 'agy-model-hint', text: hint })]),
  ]);
  row.addEventListener('click', onPick);
  return row;
}

/**
 * A list of models drawn anew, which may be longer than its place: it stays where it was scrolled to, the chosen one in sight.
 * @param {HTMLElement} list
 * @param {readonly HTMLElement[]} rows
 */
export function showModels(list, rows) {
  const { scrollTop } = list;
  list.replaceChildren(...rows);
  list.scrollTop = scrollTop;
  list.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' });
}

/**
 * One of a few choices in a row, of which one is chosen.
 * @param {{ text: string, title?: string, isChosen: boolean }} choice
 * @param {() => void} onPick
 */
export function segment({ text, title = text, isChosen }, onPick) {
  const button = h('button', { className: 'segment', text, title, attrs: { type: 'button', 'aria-pressed': String(isChosen) } });
  button.addEventListener('click', onPick);
  return button;
}

/**
 * Which efforts a model has, in few words: "low–xhigh" or "medium".
 * @param {{ efforts: readonly Readonly<{ level: string }>[] }} model
 */
export function effortHint({ efforts }) {
  const [first, last] = [efforts[0], efforts.at(-1)];
  if (first === undefined || last === undefined) return '';
  return first.level === last.level ? first.level : `${first.level}–${last.level}`;
}

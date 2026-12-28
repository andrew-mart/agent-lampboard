// @ts-check
// The other computers whose files open here, as the page knows them: which one a path is on the viewer tells from the
// start; whether it answers is asked anew each time — a computer goes to sleep with the page open. And the mark of one in
// the side panel, over what is on it.
import { computerHolding } from '../model/computers.js';
import { h } from './dom.js';

/**
 * @typedef {object} OtherComputers
 * @property {(path: string) => string | undefined} nameOf — the other computer a path is on; none for one on the viewer's
 *   own
 * @property {(name: string) => Promise<boolean>} answers — whether the viewer there does now
 * @property {Promise<readonly string[]>} browse — the folders whose files open there by their path
 */

/**
 * @param {Promise<import('../model/machine.js').Machine | undefined>} own — what the viewer that served the page says of
 *   itself
 * @param {() => Promise<readonly import('../model/computers.js').ComputerNow[]>} askNow — which of them answer; none told
 *   when the viewer itself is out of reach
 * @returns {OtherComputers}
 */
export function createOtherComputers(own, askNow) {
  /** @type {readonly import('../model/computers.js').OtherComputer[]} */
  let computers = [];
  const known = own.then((machine) => {
    computers = machine?.computers ?? [];
  });
  return {
    nameOf: (path) => computerHolding(computers, path)?.name,
    answers: async (name) => (await askNow()).find((computer) => computer.name === name)?.answers !== false,
    browse: known.then(async () => (computers.length === 0 ? [] : (await askNow()).flatMap(({ browse }) => browse))),
  };
}

/**
 * @typedef {object} ComputerMark
 * @property {HTMLElement} name — the other computer's, beside the name of the file
 * @property {HTMLElement} silence — a word that it does not answer: what is under it tells only that the file did not come
 * @property {(path: string | undefined) => void} show — for the file or the folder shown; none for what is on no disk
 */

/**
 * @param {Pick<OtherComputers, 'nameOf' | 'answers'>} computers
 * @returns {ComputerMark}
 */
export function createComputerMark({ nameOf, answers }) {
  const name = h('span', { className: 'panel-computer' });
  const silence = h('div', { className: 'panel-message panel-note panel-away', attrs: { role: 'status' } });
  /** How many times something was shown: a word that comes late is for what was shown before. */
  let turn = 0;
  /** @param {string | undefined} path */
  const show = (path) => {
    const mine = ++turn;
    const computer = path === undefined ? undefined : nameOf(path);
    name.hidden = computer === undefined;
    name.textContent = computer ?? '';
    silence.hidden = true;
    if (computer === undefined) return;
    void answers(computer).then((does) => {
      if (does || mine !== turn) return;
      silence.textContent = `${computer} does not answer: it may be off or asleep, or the way to it is down.`;
      silence.hidden = false;
    });
  };
  show(undefined);
  return { name, silence, show };
}

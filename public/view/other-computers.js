// @ts-check
// The other computers whose files open here, as the page knows them: which one a path is on the viewer tells from the
// start; whether it answers is asked anew each time — a computer goes to sleep with the page open.
import { computerHolding } from '../model/computers.js';

/**
 * @param {Promise<import('../model/machine.js').Machine | undefined>} own — what the viewer that served the page says of
 *   itself
 * @param {() => Promise<readonly import('../model/computers.js').ComputerNow[]>} askNow — which of them answer; none told
 *   when the viewer itself is out of reach
 * @returns {import('./file-panel.js').OtherComputers & { browse: Promise<readonly string[]> }} — browse: the folders whose
 *   files open there by their path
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

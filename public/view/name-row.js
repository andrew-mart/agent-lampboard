// @ts-check
// The row of a session's details with its short name, and the button that has the viewer make up another: a tab has one in its menu,
// and a session in no tab has it here. The row is there where the viewer makes up names.
import { whyNotDone } from '../model/herdr-commands.js';
import { h } from './dom.js';
import { icon } from './icons.js';

const words = 'Regenerate name';

/**
 * @param {string} sessionId
 * @param {{ nameAnew: import('./herdr-catch-up.js').HerdrCatchUp['nameAnew'] }} actions — nameAnew: resolves once the page has the name
 */
export function createNameRow(sessionId, { nameAnew }) {
  const now = h('span', { className: 'head-name-now' });
  const said = h('span', { text: words });
  const button = h('button', { className: 'head-restart', title: 'Give the session another name, by what is done in it of late', attrs: { type: 'button', 'aria-label': words } }, [icon('wand'), said]);
  const failed = h('span', { className: 'head-name-failed', attrs: { hidden: '' } });
  const row = h('div', { className: 'head-detail head-name', attrs: { hidden: '' } }, [h('dt', { text: 'Name' }), h('dd', { className: 'head-restarts' }, [now, button, failed])]);
  button.addEventListener('click', () => {
    button.disabled = true;
    failed.hidden = true;
    said.textContent = `${words}…`;
    void nameAnew(sessionId).then((outcome) => {
      button.disabled = false;
      said.textContent = words;
      if (outcome.ok) return;
      failed.textContent = whyNotDone(outcome, outcome.why ?? 'There is no other name.');
      failed.hidden = false;
    });
  });
  return {
    row,
    /** @param {import('../model/session-names.js').SessionNames} names */
    show(names) {
      now.textContent = names.of.get(sessionId) ?? '';
      row.hidden = !names.isOffered;
    },
  };
}

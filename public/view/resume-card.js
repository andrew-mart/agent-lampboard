// @ts-check
// In the box's place while the session does not run: where it ran, and the ways back to it — in the tab it ran in, which
// went on with another conversation, or in a new one.
import { boxOffers } from '../model/box-offers.js';
import { askerNames } from '../model/composer.js';
import { h } from './dom.js';

/**
 * Where a session ran in herdr.
 * @typedef {object} Ran
 * @property {string} workspace
 * @property {string | undefined} tab — its name, when it had one
 * @property {{ id: string, title: string, agent: import('../model/composer.js').Agent } | undefined} runningNow — the
 *   conversation its tab went on with — /clear, /new or /resume typed there — while it runs
 */

/**
 * @param {{ agent: import('../model/composer.js').Agent, reopen: () => void, resumeIn: (runningNow: string) => void }} parts —
 *   agent: whose the session is; resumeIn: /resume typed into the conversation its tab runs now
 */
export function createResumeCard({ agent, reopen, resumeIn }) {
  const where = h('span', { className: 'composer-resume-where' });
  const inItsTab = h('button', {
    className: 'composer-resume-here',
    text: 'Resume here',
    title: "Back to this conversation in its tab: /resume typed into the one it runs now, which stays in the tab's history",
    attrs: { type: 'button', hidden: '' },
  });
  const inANewOne = h('button', { className: 'composer-reopen', attrs: { type: 'button' } });
  const element = h('div', { className: 'composer-resume', attrs: { hidden: '' } }, [
    h('div', { className: 'composer-resume-text' }, [h('span', { className: 'composer-resume-state', text: 'Not running' }), where]),
    h('div', { className: 'composer-resume-actions' }, [inItsTab, inANewOne]),
  ]);
  /** @type {Ran | undefined} */
  let ran;
  inANewOne.addEventListener('click', reopen);
  inItsTab.addEventListener('click', () => {
    if (ran?.runningNow !== undefined) resumeIn(ran.runningNow.id);
  });
  /** What is drawn: it is looked at every few seconds. */
  let drawn = '';
  return {
    element,
    /**
     * @param {Ran | undefined} place — none known: it opens in a workspace of its own
     * @param {{ isOpening: boolean }} how
     */
    show(place, { isOpening }) {
      inItsTab.disabled = isOpening;
      inANewOne.disabled = isOpening;
      ran = place;
      const look = JSON.stringify(place ?? null);
      if (look === drawn) return;
      drawn = look;
      const runningNow = place?.runningNow;
      if (runningNow === undefined) {
        where.textContent = placeName(place);
        inANewOne.textContent = 'Open in herdr';
        inANewOne.title = `A tab of the workspace it ran in, named as before; ${askerNames[agent]} resumes the session there`;
      } else {
        where.replaceChildren('Its tab went on with ', h('a', { text: runningNow.title, attrs: { href: `#/${runningNow.id}` } }));
        inANewOne.textContent = 'New tab';
        inANewOne.title = `A copy of its tab in the workspace; ${askerNames[agent]} resumes the session there`;
      }
      // typed into the conversation the tab runs now: both must be of the agent whose command it is
      inItsTab.hidden = runningNow === undefined || !boxOffers[agent].takesResume || !boxOffers[runningNow.agent].takesResume;
    },
  };
}

/** @param {Ran | undefined} place */
function placeName(place) {
  if (place === undefined) return 'Opens in herdr in a new workspace named after its folder';
  return place.tab === undefined ? place.workspace : `${place.workspace} · ${place.tab}`;
}

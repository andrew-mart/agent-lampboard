// @ts-check
// Continue, over the terminal of a herdr tab with nothing running in it — as herdr brings tabs back after a restart of
// the computer: a press goes on with the conversation that ran there last, or its folder's latest, named on its hover;
// the page finds it there once it looks at herdr again, and one not started is told beside the button. A tab with an
// agent in it, or with nothing to go on with, offers nothing.
import { askerNames } from '../model/composer.js';
import { agentPaneOf, placeOf } from '../model/herdr.js';
import { whyNotDone } from '../model/herdr-commands.js';
import { tabToContinue } from '../model/history.js';
import { h } from './dom.js';

/**
 * @typedef {Pick<import('./page-state.js').PageNow, 'layout' | 'history' | 'sessions'>} Known
 * @typedef {{ tab: string, title: string }} Offer — the tab to go on in, and what its hover names
 */

/**
 * @param {import('../model/herdr.js').Opened} opened — what the page shows
 * @param {(tabId: string) => Promise<import('../model/herdr-commands.js').Done>} continueTab — the tab's conversation
 *   started in it
 */
export function createContinueButton(opened, continueTab) {
  const button = h('button', { className: 'continue-tab', text: 'Continue', attrs: { type: 'button' } });
  const told = h('span', { className: 'continue-tab-failed', attrs: { hidden: '' } });
  const element = h('span', { className: 'continue-slot', attrs: { hidden: '' } }, [button, told]);
  /** @type {Offer | undefined} */
  let offered;
  button.addEventListener('click', (event) => {
    // it stands among the header's facts, which open the details at a click
    event.stopPropagation();
    if (offered === undefined) return;
    button.disabled = true;
    told.hidden = true;
    void continueTab(offered.tab).then((outcome) => {
      if (outcome.ok) return;
      button.disabled = false;
      told.hidden = false;
      told.textContent = whyNotDone(outcome, 'Not continued: something runs in this tab, or its conversation runs already.');
    });
  });
  return {
    element,
    /** What the tab goes on with now; there is no button while that is nothing. @param {Known} now */
    show(now) {
      const offer = offerOf(opened, now);
      if (offer?.tab !== offered?.tab) {
        button.disabled = false;
        told.hidden = true;
      }
      offered = offer;
      element.hidden = offer === undefined;
      button.title = offer?.title ?? '';
    },
  };
}

/**
 * @param {import('../model/herdr.js').Opened} opened
 * @param {Known} now
 * @returns {Offer | undefined}
 */
function offerOf(opened, { layout, history, sessions }) {
  const place = placeOf(layout, opened);
  if (place === undefined || agentPaneOf(place.tab) !== undefined) return undefined;
  const next = tabToContinue(history, sessions, { workspace: place.workspace.label, tab: place.tab.label, folder: place.tab.folder });
  if (next.kind === 'running' || next.kind === 'none') return undefined;
  // one not listed is taken for Claude Code's
  const { title, agent } = sessions.find(({ id }) => id === next.session) ?? { title: undefined, agent: 'claude' };
  const named = `“${title ?? 'a conversation'}”`;
  const said = {
    'latest-in-folder': `Claude Code resumes ${named}, the latest conversation of this tab's folder, as claude --continue does`,
    conversation: `${askerNames[agent]} resumes ${named}, the conversation that ran here last`,
  };
  return { tab: place.tab.id, title: said[next.kind] };
}

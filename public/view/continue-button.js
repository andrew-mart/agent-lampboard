// @ts-check
// Continue, over the terminal of a herdr tab with nothing running in it — as herdr brings tabs back after a restart of
// the computer: a press goes on with the conversation that ran there last, or its folder's latest, named on its hover;
// the page finds it there once it looks at herdr again, and one not started is told beside the button. A tab with an
// agent in it, or with nothing to go on with, offers nothing.
import { agentPaneOf, placeOf } from '../model/herdr.js';
import { h } from './dom.js';

/**
 * @typedef {{ tab: string, title: string }} ContinueOffer — the tab to go on in, and what its hover names
 * @typedef {(where: import('../model/history.js').TabByName) => { title: string } | undefined} Continuing — what a tab
 *   with nothing running in it would go on with, told on the button; none: nothing to offer
 */

/**
 * What the open tab would go on with: none while an agent runs in it, or while there is nothing to go on with.
 * @param {import('../model/herdr.js').HerdrLayout} layout
 * @param {import('../model/herdr.js').Opened} opened
 * @param {Continuing} continuing
 * @returns {ContinueOffer | undefined}
 */
export function continueOffer(layout, opened, continuing) {
  const place = placeOf(layout, opened);
  if (place === undefined || agentPaneOf(place.tab) !== undefined) return undefined;
  const offer = continuing({ workspace: place.workspace.label, tab: place.tab.label, folder: place.tab.folder });
  return offer === undefined ? undefined : { tab: place.tab.id, title: offer.title };
}

/**
 * @param {(tabId: string) => Promise<import('../model/herdr-commands.js').Done>} continueTab — the tab's conversation
 *   started in it
 * @returns {{ element: HTMLElement, show: (offer: ContinueOffer | undefined) => void }} — show: what the open tab would
 *   go on with now, none hiding the button
 */
export function createContinueButton(continueTab) {
  const button = h('button', { className: 'continue-tab', text: 'Continue', attrs: { type: 'button' } });
  const told = h('span', { className: 'continue-tab-failed', text: 'Not continued: something runs in this tab, or its conversation runs already.', attrs: { hidden: '' } });
  const element = h('span', { className: 'continue-slot', attrs: { hidden: '' } }, [button, told]);
  /** @type {ContinueOffer | undefined} */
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
    });
  });
  return {
    element,
    show(offer) {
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

// @ts-check
// "Use by default", beside the model and the effort of a session: ticked, the new sessions of the same agent start with these. The
// viewer keeps that, the same for every device (start-choices.js); a session that is there already goes on with its own. The box stands
// ticked by itself in a session that runs on what new ones start with, and that one is given another model for itself alone. Once it is
// ticked by hand, what is chosen after that goes along: Claude Code's models are gone as soon as one is picked.
import { askerNames } from '../model/composer.js';
import { isRecord, recordOf } from '../model/narrow.js';
import { isSameStart, startChoiceName, startChoiceOf } from '../model/start-choices.js';
import { answerMs, askViewer, refusalIn, tellViewer } from './ask-viewer.js';
import { h } from './dom.js';
import { unsavedEvent } from './viewer-store.js';

/**
 * @typedef {import('../model/composer.js').Agent} Agent
 * @typedef {import('../model/start-choices.js').StartChoice} StartChoice
 * @typedef {Readonly<{ choice: StartChoice | undefined }>} Kept — what new sessions start with; no choice: with the agent's own settings
 */

const address = '/api/start-choices';
/** Why a change was not made, by the viewer's own word for it; any other is told in words. @type {Readonly<Record<string, string>>} */
const refusals = { 'no-answer': 'the viewer did not answer', 'viewer-failed': 'the viewer could not write it, its log says why' };

/** @param {Agent} agent */
export function createStartTick(agent) {
  /** Undefined until the viewer has told. @type {Kept | undefined} */
  let kept;
  /** The same as the panel was opened. @type {Kept | undefined} */
  let before;
  /** @type {StartChoice | undefined} */
  let chosen;
  /** Whether the box was ticked by hand since the panel was opened. */
  let isTicked = false;

  const box = h('input', { attrs: { type: 'checkbox' } });
  /** What they start with instead. */
  const instead = h('span', { className: 'start-tick-now' });
  const title = `New sessions of ${askerNames[agent]} that you start from this page begin with this model and effort`;
  const element = h('label', { className: 'start-tick', title }, [box, h('span', { text: 'Use by default' }), instead]);

  const draw = () => {
    const now = kept?.choice;
    element.hidden = chosen === undefined;
    box.disabled = kept === undefined;
    box.checked = isTicked || isSameStart(now, chosen);
    instead.textContent = now === undefined || box.checked ? '' : ` now ${startChoiceName(now)}`;
  };

  /** What the viewer is asked and told, one after another: of two changes sent together the first could come last. */
  let asking = Promise.resolve();
  /** @param {() => Promise<void>} ask */
  const inTurn = (ask) => {
    asking = asking.then(ask);
  };

  /** What the viewer keeps. A change made here meanwhile shows on: it is told next. */
  const read = async () => {
    const shown = kept;
    const reply = await askViewer(address, {}, { withinMs: answerMs });
    const choices = isRecord(reply) ? recordOf(reply.choices, startChoiceOf) : undefined;
    const told = choices && { choice: choices[agent] };
    if (kept === shown) kept = told;
    draw();
    return told;
  };

  /** It shows at once, and as it was before if the viewer does not keep it. @param {StartChoice | undefined} choice */
  const keep = (choice) => {
    const change = { choice };
    kept = change;
    draw();
    inTurn(async () => {
      const refusal = refusalIn(await tellViewer(address, { agent, choice: choice ?? null }));
      if (refusal === undefined) return;
      // over the page: the panel may be gone by now
      const why = `what new sessions of ${askerNames[agent]} start with — ${refusals[refusal] ?? refusal}`;
      window.dispatchEvent(new CustomEvent(unsavedEvent, { detail: { of: 'start choices', state: 'refused', why } }));
      if (kept !== change) return;
      isTicked = false;
      await read();
    });
  };

  box.addEventListener('change', () => {
    isTicked = box.checked;
    if (isTicked) keep(chosen);
    // as if it had not been ticked; with nothing else to go back to, the agent goes by its own settings
    else keep(isSameStart(before?.choice, chosen) ? undefined : before?.choice);
  });

  return {
    element,
    /** The panel is opened: what was chosen on another device since shows too. */
    open() {
      isTicked = false;
      draw();
      inTurn(async () => {
        before = await read();
      });
    },
    /** What is chosen in the panel now. @param {StartChoice | undefined} choice — none that a new session could start with: the box is not there */
    show(choice) {
      chosen = choice;
      draw();
    },
    /** The session has what was chosen in the panel. */
    goAlong() {
      if (isTicked && !isSameStart(kept?.choice, chosen)) keep(chosen);
    },
  };
}

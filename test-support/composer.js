// The prompt box of a session for a test that plays the viewer by a fetch of its own: what the box holds and the view of it
// put together as public/app.js does. The test sets up the DOM before it imports this: icons are drawn as modules load.
import { createPhraseCount } from '../public/model/phrases.js';
import { createComposer } from '../public/view/composer-view.js';
import { createPromptBoxes } from '../public/view/prompt-box.js';
import { createVoiceDock } from '../public/view/voice.js';

/** @typedef {import('../public/view/composer-view.js').ComposerParts} ComposerParts */

const nothing = () => undefined;
// Node's give no address to a picture of jsdom's
Object.assign(URL, { createObjectURL: () => 'blob:picture', revokeObjectURL: nothing });

/** What a box alone opens over its page: nothing. @type {import('../public/view/overlays.js').Overlays} */
const noOverlays = {
  open() {
    throw new Error('Nothing is to open over a box alone: give the calls the overlays of a page');
  },
  close: nothing,
  pageShows: nothing,
  handleEscape: () => false,
};
/** The dock of a page on which no call is set up. */
export const quietDock = () => createVoiceDock({}, noOverlays);

/** The row of the phrases sent most, turned off. */
const noPhrases = { count: createPhraseCount(async () => []), shown: () => false, watch: () => nothing };

/**
 * The boxes of a page: they are gone with it, and a page opened anew has others.
 * @param {{ onSent?: (text: string) => void }} [page] - onSent: a prompt the terminal took
 */
export const boxesOfPage = ({ onSent = nothing } = {}) => createPromptBoxes({ onTaken: (_session, text) => onSent(text), onGivenBack: nothing, lastInFeed: nothing, willLead: () => () => false });

/**
 * The box of a session shown: Claude Code's unless told, on a page of its own unless its boxes are given.
 * @param {string} session
 * @param {Partial<ComposerParts> & { boxes?: ReturnType<typeof boxesOfPage>, onSent?: (text: string) => void }} [how]
 */
export function openComposer(session, { onSent = nothing, boxes = boxesOfPage({ onSent }), voices, ...parts } = {}) {
  const box = boxes.of(session);
  const dock = voices ?? quietDock();
  const composer = createComposer(box, {
    agent: 'claude',
    mayTakeCursor: () => false,
    placeOf: nothing,
    phrases: noPhrases,
    voices: dock,
    onDialog: nothing,
    onAtPrompt: nothing,
    ...parts,
  });
  // the calls of the page stand beside its box
  if (voices === undefined) composer.element.prepend(dock.element);
  return { ...composer, box };
}

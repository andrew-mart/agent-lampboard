import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxWith, notHeard, outOfReach, whatCan } from '../public/model/box-state.js';
import { composerState } from '../public/model/composer.js';

/** @typedef {import('../public/model/box-state.js').Held} Held */

/** @param {import('../public/model/composer.js').LiveState} live @returns {import('../public/model/box-state.js').Terminal} */
const heard = (live) => ({ isReachable: true, live, view: composerState(live, { id: 's1', agent: 'claude' }) });
const running = /** @type {const} */ ({ state: 'live', status: 'idle', pane: 'w1:p1', dialog: undefined, queued: [] });
const idle = heard(running);
const asks = heard({ ...running, dialog: { id: 'go on', lines: ['Go on?'], options: [], ways: [], sessionOnly: false } });
const ended = heard({ state: 'offline' });
const picture = { mediaType: 'image/png', blob: new Blob(['png']), uploaded: undefined };
const sending = { text: 'Go on', images: [], upload: undefined };

/** What stands in the box and what its terminal does, and what the reader can do then. */
const cases = /** @type {[string, Partial<Held>, string][]} */ ([
  ['an empty box', { terminal: idle }, 'type sendQueue attach paste sendLater drive'],
  ['spaces alone', { terminal: idle, text: ' \n' }, 'type sendQueue attach paste sendLater drive'],
  ['words', { terminal: idle, text: 'Run it' }, 'type send sendQueue attach paste setAside drive'],
  ['a picture alone', { terminal: idle, images: [picture] }, 'type send sendQueue attach paste drive'],
  ['words, a prompt before them on its way', { terminal: idle, text: 'Run it', sending }, 'type sendAfter setAside'],
  ['words and a picture, a prompt before them on its way', { terminal: idle, text: 'Run it', images: [picture], sending }, 'type setAside'],
  ['words, their pictures being read, a prompt before them on its way', { terminal: idle, text: 'Run it', reading: { done: 0, total: 1 }, sending }, 'type setAside'],
  ['words, something else being done in the terminal', { terminal: idle, text: 'Run it', isDriving: true }, 'type setAside'],
  ['an empty box, a prompt on its way', { terminal: idle, sending }, 'type'],
  ['words, a side question being answered', { terminal: idle, text: 'Run it', sideQuestion: { question: 'Which clock?', answer: undefined } }, 'type attach paste setAside'],
  ['words, a side question refused', { terminal: idle, text: 'Run it', sideQuestion: { question: 'Which clock?', answer: undefined, refused: 'Not now.' } }, 'type send sendQueue attach paste setAside drive'],
  ['words, a side question answered', { terminal: idle, text: 'Run it', sideQuestion: { question: 'Which clock?', answer: 'This one.' } }, 'type send sendQueue attach paste setAside drive'],
  ['words, pictures being read', { terminal: idle, text: 'Run it', reading: { done: 0, total: 1 } }, 'type attach paste setAside drive'],
  ['words, the clipboard to come', { terminal: idle, text: 'Run it', pasting: 1 }, 'type attach paste drive'],
  ['words, the agent asking something', { terminal: asks, text: 'Run it' }, ''],
  ['words, the session not running', { terminal: ended, text: 'Run it' }, ''],
  ['words, the viewer out of reach: they wait', { terminal: outOfReach, text: 'Run it' }, 'type send sendQueue paste'],
  ['an empty box, the viewer out of reach', { terminal: outOfReach }, 'type sendQueue paste'],
  ['words, the viewer not heard yet', { terminal: notHeard('claude'), text: 'Run it' }, 'type paste'],
]);
for (const [what, held, can] of cases) {
  test(`With ${what} the reader can: ${can || 'nothing'}`, () => {
    const allowed = Object.entries(whatCan({ ...boxWith(''), ...held })).flatMap(([name, isAllowed]) => (isAllowed ? [name] : []));

    assert.equal(allowed.join(' '), can);
  });
}

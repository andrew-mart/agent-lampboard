import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { boxWith, notHeard, outOfReach, whatCan } from '../public/model/box-state.js';
import { composerState } from '../public/model/composer.js';

const { window } = new JSDOM('<!doctype html><html><body><input id="search"></body></html>', { url: 'http://localhost/' });
const { document, localStorage, sessionStorage, CustomEvent, HTMLElement, Element } = window;
Object.assign(globalThis, { window, document, localStorage, sessionStorage, CustomEvent, HTMLElement, Element, requestAnimationFrame: () => 0 });
const { boxesOfPage, openComposer, quietDock } = await import('../test-support/composer.js');

/** @typedef {import('../public/model/composer.js').Agent} Agent */
/** @typedef {import('../public/model/box-state.js').Held} Held */

const idle = /** @type {const} */ ({ state: 'live', status: 'idle', pane: 'w1:p1', dialog: undefined, queued: [] });
const busy = /** @type {const} */ ({ ...idle, status: 'busy' });
const ended = /** @type {const} */ ({ state: 'offline' });

/**
 * The view over a stand-in for the box of a session, which notes what it is asked, and is drawn as the test tells.
 * @param {import('node:test').TestContext} t
 * @param {{ agent?: Agent, isTouch?: boolean, placeOf?: import('../test-support/composer.js').ComposerParts['placeOf'], voices?: ReturnType<typeof quietDock> }} [how]
 */
function viewOf(t, { agent = 'claude', isTouch = false, placeOf = () => undefined, voices = quietDock() } = {}) {
  Object.assign(globalThis, { matchMedia: () => ({ matches: isTouch }), fetch: async () => Response.json([]) });
  /** @type {unknown[][]} */
  const asked = [];
  const real = boxesOfPage().of('s1');
  /** @param {string} name @returns {(...args: unknown[]) => void} — a press comes with its event, of which the box makes nothing */
  const note = (name) => (...args) => void asked.push([name, ...args.filter((arg) => !(arg instanceof window.Event))]);
  const noted = Object.fromEntries(Object.keys(real).map((name) => [name, note(name)]));
  /** @type {(state: import('../public/model/box-state.js').BoxState) => void} */
  let draw = () => undefined;
  let terminalIsBusy = false;
  /** @param {Partial<Held>} held @param {import('../public/model/composer.js').LiveState} live */
  const drawnAs = (held, live) => {
    terminalIsBusy = live.state === 'live' && live.status === 'busy';
    const terminal = { isReachable: true, live, view: composerState(live, { id: 's1', agent }) };
    const state = { ...boxWith(''), terminal, ...held };
    draw({ ...state, can: whatCan(state) });
  };
  /** @type {ReturnType<typeof boxesOfPage>} */
  const boxes = {
    of: () => ({
      ...real,
      ...noted,
      session: 's1',
      stop() {
        asked.push(['stop']);
        return terminalIsBusy;
      },
      show(_agent, drawIt) {
        draw = drawIt;
        drawnAs({}, idle);
        return () => undefined;
      },
    }),
    sendWaiting: () => undefined,
  };
  const composer = openComposer('s1', { agent, boxes, voices, placeOf });
  window.document.body.append(composer.element, composer.clearCli);
  t.after(() => {
    composer.dispose();
    composer.element.remove();
    composer.clearCli.remove();
  });
  const input = composer.element.querySelector('.composer-input');
  assert.ok(input instanceof window.HTMLTextAreaElement);
  /** @param {string} selector */
  const find = (selector) => {
    const found = window.document.querySelector(selector);
    assert.ok(found instanceof window.HTMLElement, selector);
    return found;
  };
  return {
    composer,
    input,
    find,
    /** What it was asked since the last time. */
    asked: () => asked.splice(0),
    /** @param {Partial<Held>} held @param {import('../public/model/composer.js').LiveState} [live] */
    drawnAs: (held, live = idle) => drawnAs(held, live),
    /** @param {string} selector */
    press: (selector) => find(selector).click(),
    /** @param {KeyboardEventInit} init @returns {KeyboardEvent} */
    key(init) {
      const event = new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      input.dispatchEvent(event);
      return event;
    },
  };
}

const prompt = { id: 'p1', text: 'Then commit', at: '2026-11-10T12:00:00.000Z' };
const inLine = { ...prompt, how: {} };
/** The buttons over the box and in it, whose, with what in the box, and what each asks of it. */
const buttons = /** @type {const} */ ([
  ['claude', { text: 'Run the tests' }, idle, '.composer-send', ['send']],
  ['claude', { text: 'Run the tests' }, idle, '.composer-later', ['setAside']],
  ['claude', { text: 'Run the tests', wasCut: true }, idle, '.composer-through-file', ['send', { throughFile: true }]],
  ['claude', {}, idle, '.head-clear-cli', ['clearTerminal']],
  ['claude', {}, busy, '.composer-stop', ['stop']],
  ['agy', { text: 'Stop that' }, busy, '.composer-send-now', ['send', { now: true }]],
  ['codex', { queued: ['Then commit'] }, busy, '.composer-queued-now', ['sendQueue']],
  ['codex', { queued: ['Then commit'] }, busy, '.composer-queued-edit', ['takeBackQueue']],
  ['claude', { later: [prompt] }, idle, '.later-into', ['takeLater', prompt]],
  ['claude', { later: [prompt] }, idle, '.later-send', ['sendLater', prompt]],
  ['claude', { waiting: [{ ...inLine, refused: 'Not now.' }] }, idle, '.composer-waiting-again', ['sendWaitingAgain', 'p1']],
  ['claude', { waiting: [inLine] }, idle, '.composer-waiting-back', ['takeWaiting', 'p1']],
  ['claude', { sideQuestion: { question: 'Which clock?', answer: 'A real one.' } }, idle, '.side-answer-close', ['closeSideQuestion']],
  ['claude', { sideQuestion: { question: 'Which clock?', answer: undefined, refused: 'Not now.' } }, idle, '.side-answer-again', ['askAgain']],
  ['claude', {}, ended, '.composer-reopen', ['reopen']],
]);
for (const [agent, held, live, selector, asks] of buttons) {
  test(`${agent}: ${selector} asks the box to ${asks[0]}`, (t) => {
    const view = viewOf(t, { agent });
    view.drawnAs(held, live);

    view.press(selector);

    assert.deepEqual(view.asked(), [asks]);
  });
}

test('The session is gone back to in the tab it ran in by /resume typed into the conversation that runs there now', (t) => {
  /** @param {string} id */
  const wentOnWith = (id) => ({ workspace: 'web', tab: 'tests', runningNow: { id, title: 'Coupons', agent: /** @type {const} */ ('claude') } });
  let place = wentOnWith('s2');
  const view = viewOf(t, { placeOf: () => place });
  view.drawnAs({}, ended);
  place = wentOnWith('s3');
  view.drawnAs({}, ended);

  view.press('.composer-resume-here');

  assert.deepEqual(view.asked(), [['resumeIn', 's3']]);
});

test('An upload is given up by its cross; the pictures going stand in the box before those picked since, and none is taken out of it', (t) => {
  const view = viewOf(t);
  const [first, second] = ['one', 'two'].map((name) => ({ mediaType: 'image/png', blob: new Blob([name], { type: 'image/png' }), uploaded: undefined }));
  assert.ok(first && second);
  const tiles = () => [...window.document.querySelectorAll('.attachment')];
  const locked = () => tiles().map((tile) => tile.querySelector('button')?.disabled);
  view.drawnAs({ text: 'Look at this', images: [first] });
  const [tile] = tiles();
  const inTheBox = locked();
  view.press('.attachment-remove');

  const upload = { done: 0, total: 1, percent: 0, loadedBytes: 0, totalBytes: 3, bytesPerSec: 0 };
  view.drawnAs({ sending: { id: 'p1', text: 'Look at this', images: [first], upload }, images: [second] });
  const going = [locked(), tiles()[0] === tile];
  view.press('.composer-upload-cancel');
  view.drawnAs({ images: [second] });

  assert.deepEqual([inTheBox, going, locked()], [[false], [[true, true], true], [false]]);
  assert.deepEqual(view.asked(), [['detach', first], ['cancelUpload']]);
});

test('Enter sends, with Ctrl past the queue; Alt+Enter sets aside; Shift+Enter, and Enter that picks a word, are the field\'s own', (t) => {
  const view = viewOf(t);
  view.drawnAs({ text: 'Run the tests' });
  const enter = { key: 'Enter' };
  const keys = [
    enter,
    { ...enter, ctrlKey: true },
    { ...enter, metaKey: true },
    { ...enter, altKey: true },
    { ...enter, shiftKey: true },
    { ...enter, isComposing: true },
    { ...enter, altKey: true, isComposing: true },
    // in Safari the word is over by the time the key comes
    { ...enter, keyCode: 229 },
    { key: 'e', altKey: true },
  ];

  const isTaken = keys.map((init) => view.key(init).defaultPrevented);

  assert.deepEqual(isTaken, [true, true, true, true, false, false, false, false, false]);
  assert.deepEqual(view.asked(), [['send', { now: false }], ['send', { now: true }], ['send', { now: true }], ['setAside']]);
});

// The cursor may come to the box with the key down still: from a tab's name, from a button pressed by it
test('Enter held down neither sends nor sets aside', (t) => {
  const view = viewOf(t);
  view.drawnAs({ text: 'Run the tests' });

  const isTaken = [{}, { ctrlKey: true }, { altKey: true }].map((held) => view.key({ key: 'Enter', repeat: true, ...held }).defaultPrevented);

  assert.deepEqual([isTaken, view.asked()], [[true, true, true], []]);
});

test('The button that sends does not load the page anew, as a form does', (t) => {
  const view = viewOf(t);
  const submit = new window.Event('submit', { cancelable: true });

  view.find('.composer-box').dispatchEvent(submit);

  assert.deepEqual([submit.defaultPrevented, view.asked()], [true, [['send']]]);
});

test('On a phone Enter is a new line, held down as well; Alt+Enter, of a keyboard put to it, sets aside', (t) => {
  const view = viewOf(t, { isTouch: true });
  view.drawnAs({ text: 'Run the tests' });

  const isTaken = [{}, { repeat: true }, { altKey: true }].map((how) => view.key({ key: 'Enter', ...how }).defaultPrevented);

  assert.deepEqual([isTaken, view.asked()], [[false, false, true], [['setAside']]]);
});

test('Esc stops the agent and goes no further; held down, it was pressed for what it closed; other keys are the page\'s to hear', (t) => {
  const view = viewOf(t);
  view.drawnAs({}, busy);
  /** @type {string[]} */
  const heardByPage = [];
  const heard = (/** @type {KeyboardEvent} */ { key }) => heardByPage.push(key);
  window.document.addEventListener('keydown', heard);
  t.after(() => window.document.removeEventListener('keydown', heard));

  const isTaken = [{ key: 'Escape' }, { key: 'Escape', repeat: true }, { key: 't', altKey: true }].map((init) => view.key(init).defaultPrevented);

  assert.deepEqual([view.asked(), isTaken, heardByPage], [[['stop']], [true, false, false], ['t']]);
});

test('Shift+← takes the last queued back from Codex into an empty box; with words in it, or with nothing queued, it selects', (t) => {
  const left = { key: 'ArrowLeft', shiftKey: true };
  const queued = ['Then commit'];
  const view = viewOf(t, { agent: 'codex' });
  let isHeardByPage = false;
  const heard = () => (isHeardByPage = true);
  window.document.addEventListener('keydown', heard);
  t.after(() => window.document.removeEventListener('keydown', heard));

  view.drawnAs({ queued }, busy);
  const isTaken = view.key(left).defaultPrevented;
  const asked = [view.asked(), isHeardByPage];
  view.key({ ...left, repeat: true });
  for (const modifier of ['ctrlKey', 'altKey', 'metaKey', 'isComposing']) view.key({ ...left, [modifier]: true });
  for (const init of [{ key: 'ArrowLeft' }, { key: 'ArrowRight', shiftKey: true }]) view.key(init);
  for (const held of [{ queued, text: 'Half a thought' }, {}]) {
    view.drawnAs(held, busy);
    view.key(left);
  }

  assert.deepEqual([isTaken, asked, view.asked()], [true, [[['takeBackQueue']], false], []]);
});

test('Shift+← is the field\'s own for an agent whose terminal gives back all that is queued', (t) => {
  const view = viewOf(t, { agent: 'agy' });
  view.drawnAs({ queued: ['Then commit'] }, busy);

  assert.deepEqual([view.key({ key: 'ArrowLeft', shiftKey: true }).defaultPrevented, view.asked()], [false, []]);
});

/** Pictures come to the page: pasted over what has the cursor, or dropped. @param {'paste' | 'drop'} how @param {readonly File[]} files */
function filesCome(how, files, target = window.document.body) {
  const event = new window.Event(how, { bubbles: true, cancelable: true });
  Object.defineProperty(event, how === 'paste' ? 'clipboardData' : 'dataTransfer', { value: { files, types: ['Files'] } });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

test('Pictures pasted anywhere on the page, or dropped on the box, are attached; pasted where something else is written, or for a session that takes none, they are not', (t) => {
  const view = viewOf(t);
  const [shot, notes] = [new File(['png'], 'shot.png', { type: 'image/png' }), new File(['words'], 'notes.txt', { type: 'text/plain' })];
  view.drawnAs({});
  const seen = [];
  const search = view.find('#search');
  // a note's editor has its words in lines, each an element of its own
  const line = document.createElement('p');
  const editor = document.body.appendChild(document.createElement('div'));
  editor.setAttribute('contenteditable', 'true');
  editor.append(line);
  t.after(() => editor.remove());

  seen.push([filesCome('paste', [shot, notes]), document.activeElement === view.input, view.asked()]);
  seen.push([filesCome('paste', [shot], view.input), filesCome('drop', [shot], view.find('.composer-box')), view.asked().length]);
  seen.push([filesCome('paste', [notes]), filesCome('paste', []), filesCome('paste', [shot], search), filesCome('paste', [shot], line), view.asked()]);
  view.drawnAs({}, ended);
  seen.push([filesCome('paste', [shot]), view.asked()]);
  // dropped, the browser would open it in place of the page
  seen.push([filesCome('drop', [shot], view.find('.composer-box')), view.asked()]);

  assert.deepEqual(seen, [[true, true, [['attach', [shot]]]], [true, true, 2], [false, false, false, false, []], [false, []], [true, []]]);
});

test('What is dragged over the box is let in when it is files; words dropped there are the field\'s own', (t) => {
  const view = viewOf(t);
  /** @param {string} how @param {readonly string[]} types */
  const isTaken = (how, types) => {
    const event = new window.Event(how, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: { types, files: [] } });
    view.input.dispatchEvent(event);
    return event.defaultPrevented;
  };

  assert.deepEqual([isTaken('dragover', ['Files']), isTaken('dragover', ['text/plain']), isTaken('drop', ['text/plain'])], [true, false, false]);
});

test('A point of an answer that is pressed goes after the words in the box, the cursor under it', (t) => {
  const view = viewOf(t);
  view.drawnAs({ text: 'As you say.' });

  view.composer.answerPoint('👉 How large?');

  assert.equal(view.input.value, 'As you say.\n\n👉 How large?\n\n');
  assert.deepEqual([view.input.selectionStart, view.asked()], [view.input.value.length, [['type', view.input.value]]]);
});

test('A picture pasted on a phone does not bring its keyboard up', (t) => {
  const view = viewOf(t, { isTouch: true });
  view.drawnAs({});

  filesCome('paste', [new File(['png'], 'shot.png', { type: 'image/png' })]);

  assert.deepEqual([document.activeElement === view.input, view.asked().length], [false, 1]);
});

test('What has not changed is not drawn anew: the button under the finger stays', (t) => {
  const view = viewOf(t);
  const held = { waiting: [inLine], later: [prompt], sideQuestion: { question: 'Which clock?', answer: 'A real one.' }, answered: [] };
  view.drawnAs(held);
  const parts = () => ['.composer-waiting-back', '.later-into', '.side-answer-text'].map(view.find);
  const before = parts();

  view.drawnAs({ ...held, notice: { text: 'Stopping…', tone: 'ok' } });

  assert.deepEqual(parts().map((part, at) => part === before[at]), [true, true, true]);
  assert.equal(view.find('.composer-status').textContent, 'Stopping…');
});

// Asked something right after a prompt, the agent cannot have the draft back in its box yet: whoever wrote it is told where it is
for (const [agent, draftKey, says] of /** @type {const} */ ([
  ['claude', 'Ctrl+S', 'A draft from the terminal’s box is not back there yet. Claude Code keeps it: Ctrl+S in the empty box there brings it back.'],
  ['codex', '↑', 'A draft from the terminal’s box is not back there yet. Codex keeps it: ↑ in the empty box there brings it back.'],
])) {
  test(`${agent}: a draft that the agent keeps for the terminal's box is told of until it is back there`, (t) => {
    const view = viewOf(t, { agent });
    const said = [{ ...idle, draftKey }, { ...busy, draftKey }, idle].map((live) => {
      view.drawnAs({}, live);
      return view.find('.composer-kept-draft').textContent;
    });

    assert.deepEqual(said, [says, says, '']);
  });
}

test('The box of a computer without herdr is not there: its sessions take no prompts from the page', (t) => {
  const view = viewOf(t);
  const seen = [idle, /** @type {const} */ ({ state: 'herdr-missing' })].map((live) => {
    view.drawnAs({}, live);
    return view.composer.element.hidden;
  });

  assert.deepEqual(seen, [false, true]);
});

test('Before the viewer tells of the terminal, and out of its reach, the box is there to be written in, with nothing to stop or to open again', (t) => {
  const view = viewOf(t);
  const parts = ['.composer', '.composer-box', '.composer-stop', '.composer-resume'];

  const seen = [notHeard('claude'), outOfReach].map((terminal) => {
    view.drawnAs({ terminal });
    return parts.filter((selector) => !view.find(selector).hidden);
  });

  assert.deepEqual(seen, [['.composer', '.composer-box'], ['.composer', '.composer-box']]);
});

/** What is offered in the box, by whose session it is and what its terminal does. */
const offered = /** @type {const} */ ([
  ['claude', idle, []],
  ['claude', busy, ['.composer-stop']],
  ['agy', busy, ['.composer-stop', '.composer-send-now']],
  ['agy', idle, []],
  ['codex', busy, ['.composer-stop']],
  ['claude', ended, ['.composer-resume']],
]);
for (const [agent, live, controls] of offered) {
  test(`${agent}, ${'status' in live ? live.status : live.state}: ${controls.join(' and ') || 'nothing more'} is offered`, (t) => {
    const view = viewOf(t, { agent });
    view.drawnAs({}, live);

    const all = ['.composer-stop', '.composer-send-now', '.composer-resume', '.composer-through-file', '.composer-queued', '.composer-waiting', '.side-answer'];
    const shown = all.filter((selector) => window.document.querySelector(selector) instanceof window.HTMLElement && !view.find(selector).hidden);

    assert.deepEqual(shown, controls);
    assert.equal(view.find('.composer-box').hidden, live.state === 'offline', 'the box makes way for the card of a session that ended');
  });
}

test('One that waits says how it stands: refused, it can be sent again; on its way, it cannot be taken back', (t) => {
  const view = viewOf(t);
  view.drawnAs({
    waiting: [
      { ...inLine, id: 'p1', isGoing: true },
      { ...inLine, id: 'p2', after: 'p1' },
      { ...inLine, id: 'p3', refused: 'The session is no longer running.' },
      { ...inLine, id: 'p4', after: 'p0' },
      { ...inLine, id: 'p5', told: { lastInFeed: undefined } },
      { ...inLine, id: 'p6', told: { lastInFeed: undefined, postponed: 'A menu is open in the terminal.' } },
    ],
  });

  const rows = [...window.document.querySelectorAll('.composer-waiting-row')].map((row) => {
    const canPress = [...row.querySelectorAll('button')].filter(({ hidden, disabled }) => !hidden && !disabled);
    return [row.querySelector('.composer-waiting-state')?.textContent, canPress.map(({ textContent }) => textContent), row.classList.contains('refused')];
  });

  assert.deepEqual(rows, [
    ['Goes now…', [], false],
    ['Goes after the one before it', ['Back to the box'], false],
    ['The session is no longer running.', ['Send again', 'Back to the box'], true],
    ['Waits to be sent', ['Back to the box'], false],
    ['Sent, and not answered yet', ['Back to the box'], false],
    ['A menu is open in the terminal.', ['Back to the box'], false],
  ]);
  assert.equal(view.find('.composer-waiting').hidden, false);
});

test('A prompt that waits is told with its images; one whose images did not all come can be sent without them, if it has words', (t) => {
  const view = viewOf(t);
  view.drawnAs({
    waiting: [
      { ...inLine, id: 'p1', uploads: ['one.png'] },
      { ...inLine, id: 'p2', text: '', uploads: ['one.png', 'two.png'], refused: 'Not now.' },
      { ...inLine, id: 'p3', picturesToCome: true },
      { ...inLine, id: 'p4', text: '', picturesToCome: true },
    ],
  });

  const rows = [...window.document.querySelectorAll('.composer-waiting-row')].map((row) => {
    const again = row.querySelector('.composer-waiting-again');
    assert.ok(again instanceof window.HTMLButtonElement);
    return [...['.composer-waiting-text', '.composer-waiting-state'].map((part) => row.querySelector(part)?.textContent), !again.hidden];
  });

  const notAll = 'Its images are not all with the viewer: they go up from another page, or went with it.';
  assert.deepEqual(rows, [['Then commit · 1 image', 'Waits to be sent', false], ['2 images', 'Not now.', true], ['Then commit', notAll, true], ['Images', notAll, false]]);
});

test('The button that sends tells how a prompt goes, on hover too', (t) => {
  const view = viewOf(t);
  const send = view.find('.composer-send');

  const seen = /** @type {const} */ (['sending', 'sent', 'arrow']).map((sign) => {
    view.drawnAs({ sign });
    return [send.dataset.state, send.title, send.getAttribute('aria-label'), send.querySelector('.send-spinner') !== null];
  });

  assert.deepEqual(seen, [
    ['sending', 'Sending to the terminal…', 'Sending to the terminal…', true],
    ['sent', 'Sent to the terminal', 'Sent to the terminal', false],
    [undefined, 'Send (Enter)', 'Send', false],
  ]);
});

test('Pictures being read, or going up, are told in the row of the buttons, one read alone is not; only an upload can be given up', (t) => {
  const view = viewOf(t);
  const pill = view.find('.composer-upload');
  const upload = { done: 1, total: 2, percent: 50, loadedBytes: 3, totalBytes: 6, bytesPerSec: 0 };

  const seen = [{}, { reading: { done: 0, total: 1 } }, { reading: { done: 1, total: 4 } }, { sending: { id: 'p1', text: '', images: [], upload } }].map((held) => {
    view.drawnAs(held);
    const bar = pill.querySelector('progress');
    return pill.hidden ? 'nothing' : [pill.querySelector('.composer-upload-label')?.textContent, bar?.value, view.find('.composer-upload-cancel').hidden];
  });

  assert.deepEqual(seen, ['nothing', 'nothing', ['Preparing 1 of 4', 25, true], ['1 of 2 · 50%', 50, false]]);
});

test('Side answers are leafed through from the latest on, the one being answered after them', (t) => {
  const view = viewOf(t);
  const answered = [{ question: 'Which clock?', answer: 'A real one.' }, { question: 'And the port?', answer: '8080.' }];
  const seen = () => [
    view.find('.side-answer-question').textContent,
    view.find('.side-answer-text').textContent?.trim(),
    ...['.side-answer-place', '.side-answer-earlier', '.side-answer-later'].map((part) => {
      const found = window.document.querySelector(part);
      return found instanceof window.HTMLButtonElement ? found.disabled : found?.textContent;
    }),
  ];
  const steps = [];

  view.drawnAs({ answered: answered.slice(0, 1), sideQuestion: answered[0] });
  steps.push(seen());
  view.drawnAs({ answered, sideQuestion: { question: 'And the tests?', answer: undefined } });
  steps.push(seen());
  for (let times = 0; times < 2; times += 1) {
    view.press('.side-answer-earlier');
    steps.push(seen());
  }

  assert.deepEqual(steps, [
    ['Which clock?', 'A real one.', undefined, undefined, undefined],
    ['And the tests?', 'Answering…', '3/3', false, true],
    ['And the port?', '8080.', '2/3', false, false],
    ['Which clock?', 'A real one.', '1/3', true, false],
  ]);
});

test('A side question that was refused says why in place of an answer, and can be asked again while the terminal can be asked something', (t) => {
  const view = viewOf(t);
  const sideQuestion = { question: 'Which clock?', answer: undefined, refused: 'Not now.' };
  const seen = [];

  for (const held of [{}, { isDriving: true }]) {
    view.drawnAs({ sideQuestion, ...held });
    seen.push([view.find('.side-answer-text').textContent, view.find('.side-answer-again').matches(':disabled')]);
  }

  assert.deepEqual(seen, [['Not now.Ask again', false], ['Not now.Ask again', true]]);
});

test('A table that the terminal drew of lines in a side answer is a table again', (t) => {
  const view = viewOf(t);
  const answer = 'In config.js:\n\n┌──────┬───────┐\n│ Name │ Value │\n├──────┼───────┤\n│ port │ 8080  │\n└──────┴───────┘';

  view.drawnAs({ sideQuestion: { question: 'Which port?', answer } });

  const cells = [...window.document.querySelectorAll('.side-answer-table tr')].map((row) => [...row.children].map(({ tagName, textContent }) => `${tagName} ${textContent}`));
  assert.deepEqual(cells, [['TH Name', 'TH Value'], ['TD port', 'TD 8080']]);
});

test('What the terminal drew of lines in a side answer that is no table is shown as drawn', (t) => {
  const view = viewOf(t);
  const box = '┌──────┬──────┐\n│ a │ b │ c │\n└──────┴──────┘';

  view.drawnAs({ sideQuestion: { question: 'Which port?', answer: box } });

  assert.equal(view.find('pre').textContent, box);
});

test('A session that ended says where it ran as the page learns it, and offers the ways back that lead there', (t) => {
  const tab = { workspace: 'web', tab: 'tests' };
  /** @param {Agent} agent */
  const wentOn = (agent) => ({ ...tab, runningNow: { id: 's2', title: 'Coupons', agent } });
  /** @type {ReturnType<import('../test-support/composer.js').ComposerParts['placeOf']>} */
  let place;
  const view = viewOf(t, { placeOf: () => place });
  const seen = [];

  for (place of [undefined, { ...tab, runningNow: undefined }, wentOn('claude'), wentOn('codex'), { workspace: 'web', tab: undefined, runningNow: undefined }]) {
    view.drawnAs({}, ended);
    const offered = [...view.find('.composer-resume').querySelectorAll('button')].filter((button) => !button.hidden);
    seen.push([view.find('.composer-resume-text').textContent, ...offered.map((button) => button.textContent)]);
  }

  assert.deepEqual(seen, [
    ['Not runningOpens in herdr in a new workspace named after its folder', 'Open in herdr'],
    ['Not runningweb · tests', 'Open in herdr'],
    ['Not runningIts tab went on with Coupons', 'Resume here', 'New tab'],
    ['Not runningIts tab went on with Coupons', 'New tab'],
    ['Not runningweb', 'Open in herdr'],
  ]);
});

test('A session is gone back to by /resume in the tab it ran in only where it and the conversation there are both of Claude Code', (t) => {
  /** @type {readonly (readonly [Agent, Agent])[]} */
  const pairs = [['claude', 'claude'], ['claude', 'agy'], ['codex', 'claude'], ['agy', 'agy']];

  const offered = pairs.map(([agent, now]) => {
    const view = viewOf(t, { agent, placeOf: () => ({ workspace: 'web', tab: 'tests', runningNow: { id: 's2', title: 'Coupons', agent: now } }) });
    view.drawnAs({}, ended);
    return view.composer.element.querySelector('.composer-resume-here:not([hidden])') !== null;
  });

  assert.deepEqual(offered, [true, false, false, false]);
});

test('The field is labelled with the agent it writes to', (t) => {
  /** @type {readonly Agent[]} */
  const agents = ['claude', 'codex', 'agy'];

  assert.deepEqual(agents.map((agent) => viewOf(t, { agent }).input.getAttribute('aria-label')), ['Prompt for Claude', 'Prompt for Codex', 'Prompt for agy']);
});

test('The way back to a session that ended tells which agent resumes it, whatever its tab runs now', (t) => {
  const tab = { workspace: 'web', tab: 'tests' };
  const another = { id: 's2', title: 'Coupons', agent: /** @type {const} */ ('claude') };
  /** @type {ReturnType<import('../test-support/composer.js').ComposerParts['placeOf']>} */
  let place;
  const view = viewOf(t, { agent: 'codex', placeOf: () => place });
  const told = [];

  for (place of [{ ...tab, runningNow: undefined }, { ...tab, runningNow: another }]) {
    view.drawnAs({}, ended);
    told.push(view.find('.composer-reopen').title.split('; ')[1]);
  }

  assert.deepEqual(told, ['Codex resumes the session there', 'Codex resumes the session there']);
});

test('A session that ended is opened again once at a time', (t) => {
  const view = viewOf(t);

  const seen = [false, true].map((isReopening) => {
    view.drawnAs({ isReopening }, ended);
    return ['.composer-reopen', '.composer-resume-here'].map((selector) => view.find(selector).matches(':disabled'));
  });

  assert.deepEqual(seen, [[false, false], [true, true]]);
});

test('What cannot be done now cannot be pressed', (t) => {
  const view = viewOf(t, { agent: 'codex' });
  const inTheBox = ['.composer-input', '.composer-send', '.composer-later', '.composer-attach', '.composer-paste', '.composer-clear'];
  const controls = [...inTheBox, '.composer-queued-now', '.head-clear-cli', '.composer-stop', '.composer-through-file'];
  const disabled = () => controls.filter((selector) => window.document.querySelector(selector)?.matches(':disabled'));
  const held = { text: 'Run the tests', queued: ['Then commit'] };
  const seen = [];

  for (const change of [{}, { wasCut: true, sending: { id: 'p1', text: 'Go on', images: [], upload: undefined } }, { sideQuestion: { question: 'Which clock?', answer: undefined } }, { isStopping: true }]) {
    view.drawnAs({ ...held, ...change }, busy);
    seen.push(disabled());
  }
  view.drawnAs({ text: '' }, { ...idle, dialog: { id: 'go on', lines: ['Go on?'], options: [], ways: [], sessionOnly: false } });
  seen.push(disabled());

  assert.deepEqual(seen, [
    [],
    ['.composer-send', '.composer-attach', '.composer-paste', '.composer-queued-now', '.head-clear-cli', '.composer-through-file'],
    ['.composer-send', '.composer-queued-now', '.head-clear-cli', '.composer-through-file'],
    ['.composer-stop'],
    ['.composer-input', '.composer-send', '.composer-later', '.composer-attach', '.composer-paste', '.composer-clear', '.head-clear-cli', '.composer-through-file'],
  ]);
});

test('Only the box of a Codex session has a call to begin', (t) => {
  const has = (/** @type {const} */ (['claude', 'codex', 'agy'])).map((agent) => viewOf(t, { agent }).composer.voiceOptions !== undefined);

  assert.deepEqual(has, [false, true, false]);
});

test('A call of Codex can be begun while its session runs, and ends with it, not with its box; the screen shown in it goes into the box as a picture', (t) => {
  const dock = quietDock();
  /** @type {string[]} */
  const endedCalls = [];
  let isLeft = false;
  /** @type {(picture: File) => void} */
  let snapshot = () => undefined;
  /** @type {ReturnType<typeof quietDock>} */
  const voices = {
    ...dock,
    attach: (session) => ({ ...dock.attach(session), onSnapshot: (add) => void (snapshot = add), stop: () => void endedCalls.push(session), detach: () => (isLeft = true) }),
  };
  const view = viewOf(t, { agent: 'codex', voices });
  const options = view.composer.voiceOptions;
  const [button] = view.composer.element.querySelectorAll('.composer-tools > button[aria-label*="voice" i]');
  assert.ok(options && button instanceof window.HTMLButtonElement);
  const seen = [];

  for (const live of [busy, ended]) {
    view.drawnAs({}, live);
    seen.push([button.disabled, options.disabled, [...endedCalls]]);
  }
  const screen = new File(['jpg'], 'screen.jpg', { type: 'image/jpeg' });
  snapshot(screen);
  view.composer.dispose();

  assert.deepEqual(seen, [[false, false, []], [true, true, ['s1']]]);
  assert.deepEqual([view.asked(), endedCalls, isLeft], [[['attach', [screen]]], ['s1'], true]);
});

test('What is said under the box goes from there once there is nothing to say', (t) => {
  const view = viewOf(t);
  const said = () => [view.find('.composer-status').textContent, view.find('.composer-status').dataset.tone];

  view.drawnAs({ notice: { text: 'Not stopped', tone: 'error' } });
  const during = said();
  view.drawnAs({});

  assert.deepEqual([during, said()], [['Not stopped', 'error'], ['', 'ok']]);
});

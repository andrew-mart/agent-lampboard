import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { toldOf } from '../server/dialog-answer.js';
import { choiceDialog } from '../server/claude-dialog.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { createDialogCard } = await import('../public/view/dialog-card.js');

/**
 * @typedef {import('../public/model/dialog.js').Dialog} Dialog
 * @typedef {import('../public/model/dialog.js').DialogAnswer} DialogAnswer
 * @typedef {import('../public/model/dialog.js').DialogReply} DialogReply
 */

/**
 * @param {Partial<import('../public/model/dialog.js').DialogOption> & { label: string }} option
 * @returns {import('../public/model/dialog.js').DialogOption}
 */
const optionOf = (option) => ({ current: false, takesWords: false, ...option });
/** @param {Partial<Dialog> & Pick<Dialog, 'id' | 'lines' | 'options' | 'ways'>} dialog @returns {Dialog} */
const dialogOf = (dialog) => ({ sessionOnly: false, ...dialog });
/** @param {string} label */
const way = (label) => ({ label, leaves: false });
/** @param {string} label */
const wayOut = (label) => ({ label, leaves: true });

/** The first of two questions, with an answer of one's own. */
const colour = dialogOf({
  id: 'colour',
  lines: ['Colour · Sizes', 'Which colour do you prefer?'],
  options: [optionOf({ number: '1', label: 'Red', detail: 'Warm', current: true }), optionOf({ number: '2', label: 'Green' }), optionOf({ number: '3', label: 'Type something.', takesWords: true }), optionOf({ number: '4', label: 'Chat about this' })],
  ways: [way('← Previous'), way('Next →'), wayOut('Cancel (Esc)')],
});
/** The second: several answers, one ticked. */
const sizes = dialogOf({
  id: 'sizes',
  lines: ['Colour · Sizes', 'Which sizes?'],
  options: [optionOf({ number: '1', label: 'Small', checked: true, current: true }), optionOf({ number: '2', label: 'Large', checked: false }), optionOf({ number: '3', label: 'Type something', checked: false, takesWords: true })],
  ways: [way('Submit'), wayOut('Cancel (Esc)')],
});
/** @param {string} set */
const effortAt = (set) => ({ levels: ['low', 'medium', 'high'].map((name) => ({ name, current: name === set })), about: 'Balanced speed and quality' });

let sessions = 0;
/**
 * A card above the box, showing a question, its answers written down. The terminal takes each, unless told, and asks the same
 * after it.
 * @param {Dialog | undefined} dialog
 * @param {{ session?: string, asker?: string, reply?: DialogReply | Promise<DialogReply> }} [viewer] - session: one of the card's own,
 *   unless told
 */
function cardShowing(dialog, { session = `session ${sessions += 1}`, asker = 'Claude Code', reply = { ok: true } } = {}) {
  /** @type {DialogAnswer[]} */
  const answers = [];
  const { element, show, shut } = createDialogCard({
    session,
    asker,
    async answer(given) {
      answers.push(given);
      return reply;
    },
  });
  show(dialog);
  window.document.body.replaceChildren(element);
  /** @param {string} name */
  const button = (name) => {
    const found = [...element.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(name));
    assert.ok(found, `no button ${name}`);
    return found;
  };
  const ownWords = () => {
    const field = element.querySelector('input');
    assert.ok(field instanceof window.HTMLInputElement);
    return field;
  };
  return {
    element,
    show,
    shut,
    answers,
    button,
    /** Presses a button, and lets the answer go. @param {string} name */
    async press(name) {
      button(name).click();
      await settled();
    },
    /** @param {string} selector */
    texts: (selector) => [...element.querySelectorAll(selector)].map((one) => one.textContent),
    ownWords,
    /** Types an answer of one's own. @param {string} words */
    write(words) {
      ownWords().value = words;
      ownWords().dispatchEvent(new window.Event('input', { bubbles: true }));
    },
  };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

// What the agent asks shows above the box, under its name, its choices as buttons. An answer names the question it was given
// to, for no other to get it, and what was pressed by its place there
test('A press answers the question shown with the choice that stands there', async () => {
  const { texts, press, answers } = cardShowing(colour, { asker: 'Codex' });

  await press('Green');

  assert.deepEqual({ asker: texts('.dialog-card-asker'), said: texts('.dialog-line'), answers: texts('.dialog-option') }, { asker: ['Codex asks'], said: ['Colour · Sizes', 'Which colour do you prefer?'], answers: ['1RedWarm', '2Green', '4Chat about this'] });
  assert.deepEqual(answers, [{ dialog: 'colour', pressed: { option: 1 }, words: '' }]);
});

// One's own words are asked for where the terminal takes them — among the answers, not under them all, out of sight in a card
// scrolled by long ones — and go with their place, on one line, by the button or by Enter; none, and nothing goes
test('One’s own words answer from their line among the choices', async () => {
  const { press, answers, ownWords, button } = cardShowing(colour);
  const isBeforeChat = ownWords().compareDocumentPosition(button('Chat about this')) & window.Node.DOCUMENT_POSITION_FOLLOWING;

  await press('Answer');
  ownWords().value = '  Purple,\t as before ';
  await press('Answer');
  const other = cardShowing(sizes);
  other.ownWords().value = 'Medium';
  other.ownWords().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));

  assert.ok(isBeforeChat);
  assert.deepEqual(answers, [{ dialog: 'colour', pressed: { option: 2 }, words: 'Purple, as before' }]);
  assert.deepEqual(other.answers, [{ dialog: 'sizes', pressed: { option: 2 }, words: 'Medium' }]);
});

// Which of several answers are ticked shows on them; one's own words are added to them, not the answer alone
test('A question of several answers shows those ticked', () => {
  const { texts, element } = cardShowing(sizes);

  assert.deepEqual({ answers: texts('.dialog-option-label'), pressed: [...element.querySelectorAll('.dialog-option')].map((one) => one.getAttribute('aria-pressed')), own: texts('.dialog-own-send') }, { answers: ['☑ Small', '☐ Large'], pressed: ['true', 'false'], own: ['Add'] });
});

// An answer ticked there is the same question still, in another state: the card shows it as it stands now
test('An answer ticked in the terminal shows ticked at the next look', () => {
  const { show, texts } = cardShowing(sizes);

  show({ ...sizes, id: 'sizes, both ticked', options: sizes.options.map((option) => ({ ...option, checked: option.label === 'Large' ? true : option.checked })) });

  assert.deepEqual(texts('.dialog-option-label'), ['☑ Small', '☑ Large']);
});

// The ways on from a question stand under its answers as the viewer tells them; what leaves it stands apart. With nothing
// asked the card is gone
test('The ways on from a question are pressed as they stand, and the card goes with the question', async () => {
  const { texts, press, answers, show, element } = cardShowing(colour);
  const ways = { all: texts('.dialog-nav button'), leaving: texts('.dialog-nav .dialog-cancel') };

  for (const way of ['Next', 'Previous', 'Cancel']) {
    show(colour);
    await press(way);
  }
  show(undefined);

  assert.deepEqual(ways, { all: ['← Previous', 'Next →', 'Cancel (Esc)'], leaving: ['Cancel (Esc)'] });
  assert.deepEqual(answers.map(({ pressed }) => pressed), [{ way: 1 }, { way: 0 }, { way: 2 }]);
  assert.deepEqual([element.hidden, element.childElementCount], [true, 0]);
});

// What is asked next may read word for word the same: a second tap, or Enter in one's own words, is no answer to it before the page
// has looked, nor while the first is on its way, though it looks meanwhile
test('dialogCard_Should_TakeNoSecondAnswer_UntilTheTerminalWasLookedAtAgain', async () => {
  /** @type {(reply: DialogReply) => void} */
  let arrive = () => undefined;
  const { show, press, answers, ownWords } = cardShowing(colour, { reply: new Promise((resolve) => (arrive = resolve)) });
  ownWords().value = 'Purple';
  const again = async () => {
    await press('Green');
    ownWords().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
    await settled();
    return answers.length;
  };

  const first = await again();
  show(colour);
  const onItsWay = await again();
  arrive({ ok: true });
  const beforeLook = await again();
  show(colour);
  const afterLook = await again();

  assert.deepEqual({ first, onItsWay, beforeLook, afterLook }, { first: 1, onItsWay: 1, beforeLook: 1, afterLook: 2 });
});

// The page looks at the terminal every few seconds: what is being typed stays, as long as the same is asked
test('One’s own words are not taken away while they are typed', () => {
  const { show, ownWords } = cardShowing(colour);
  ownWords().value = 'Pur';

  show({ ...colour });
  const kept = ownWords().value;
  show(sizes);

  assert.deepEqual([kept, ownWords().value], ['Pur', '']);
});

// The card is made anew as its session is opened again, and goes while the terminal cannot be read; one goes to another question and back. What is written on it is for
// the question it was written under, until it is sent
test('One’s own words not sent yet come back with their question, and with no other', async () => {
  const session = 'one opened again';
  const card = cardShowing(colour, { session });
  // typed so far: a space after a word
  card.write('Purple ');
  /** The words in the line of a question, as a card shows it. @param {ReturnType<typeof cardShowing>} by @param {readonly (Dialog | undefined)[]} asked */
  const wordsIn = (by, ...asked) => {
    for (const dialog of asked) by.show(dialog);
    return by.ownWords().value;
  };

  const goneForAMoment = wordsIn(card, undefined, colour);
  await card.press('Next');
  const next = wordsIn(card, sizes);
  const goneBackTo = wordsIn(card, colour);
  await cardShowing(colour, { session, reply: { ok: false, error: 'send-failed' } }).press('Answer');
  const notTaken = cardShowing(colour, { session });
  const ofAnother = cardShowing(colour).ownWords().value;
  const words = { goneForAMoment, next, goneBackTo, notTaken: notTaken.ownWords().value, ofAnother };
  await notTaken.press('Answer');

  assert.deepEqual(words, { goneForAMoment: 'Purple ', next: '', goneBackTo: 'Purple ', notTaken: 'Purple ', ofAnother: '' });
  assert.deepEqual([notTaken.answers.map((given) => given.words), cardShowing(colour, { session }).ownWords().value], [['Purple'], '']);
});

// the tabs over it are ticked with its answers, and the cursor goes along them; drawn the same later, it is another question
test('One’s own words half written stay with their question as an answer of it is ticked, and with no other', () => {
  /** @param {string} tabs @param {string} question @param {readonly string[]} rows @param {number} since */
  const asked = (tabs, question, rows, since) => {
    const read = choiceDialog(['● Two questions.', '─'.repeat(60), tabs, question, ...rows, 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel'].join('\n'));
    assert.ok(read);
    return toldOf({ ...read, since });
  };
  const [none, one] = [['❯ 1. [ ] Small', '  2. [ ] Large', '  3. [ ] Type something'], ['  1. [ ] Small', '❯ 2. [✔] Large', '  3. [ ] Type something']];
  const card = cardShowing(asked('←  ☒ Colour  ☐ Sizes  ✔ Submit  →', 'Which sizes do you need?', none, 7));
  card.write('And one for chil');

  const words = [
    asked('←  ☒ Colour  ☒ Sizes  ✔ Submit  →', 'Which sizes do you need?', one, 7),
    asked('←  ☒ Colour  ☒ Sizes  ✔ Submit  →', 'Which ones do you have?', one, 7),
    asked('←  ☒ Colour  ☐ Sizes  ✔ Submit  →', 'Which sizes do you need?', none, 8),
  ].map((dialog) => {
    card.show(dialog);
    return card.ownWords().value;
  });

  assert.deepEqual(words, ['And one for chil', '', '']);
});

// The next question may be asked, and written for, while the answer to the one before is on its way still; or the reader may write on in the same line
for (const [pressed, asked] of /** @type {const} */ ([['Answer', sizes], ['Green', sizes], ['Answer', colour]])) {
  test(`What is written for ${asked.id} while “${pressed}” for colour is on its way is kept once that is taken`, async () => {
    const session = `one asked for ${asked.id} after ${pressed}`;
    /** @type {(reply: DialogReply) => void} */
    let arrive = () => undefined;
    const card = cardShowing(colour, { session, reply: new Promise((resolve) => (arrive = resolve)) });
    card.write('Purple');

    await card.press(pressed);
    card.show(asked);
    card.write('Medium');
    arrive({ ok: true });
    await settled();

    assert.equal(cardShowing(asked, { session }).ownWords().value, 'Medium');
  });
}

// Codex adds a line of its own to answers among which one is called as that is
test('Of two lines for one’s own words each has its own back', () => {
  const session = 'one asked with two lines';
  const twice = dialogOf({ ...colour, options: ['Other', 'Type your answer'].map((label) => optionOf({ label, takesWords: true })) });
  const lines = () => [...cardShowing(twice, { session }).element.querySelectorAll('input')];

  const [, second] = lines();
  assert.ok(second);
  second.value = 'Purple';
  second.dispatchEvent(new window.Event('input', { bubbles: true }));

  assert.deepEqual(lines().map(({ value }) => value), ['', 'Purple']);
});

// What was asked is asked still, as far as is known: the card stays under the reader's hands
test('While the terminal is out of reach the question stays with what is written for it, and nothing can be sent', async () => {
  const { show, shut, write, press, answers, ownWords, texts, element } = cardShowing(colour);
  const field = ownWords();
  const fold = () => element.querySelector('.dialog-card-fold')?.matches(':enabled');
  const tryAll = async () => {
    await press('Green');
    await press('Answer');
    field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
    await settled();
  };

  shut();
  write('Purple');
  await tryAll();
  const away = { sent: answers.length, says: texts('.dialog-card-status'), canFold: fold() };
  show(colour);
  const back = { isSameField: ownWords() === field, words: field.value, says: texts('.dialog-card-status') };
  await press('Answer');

  assert.deepEqual(away, { sent: 0, says: ['The terminal is out of reach: an answer can be given once it is back.'], canFold: true });
  assert.deepEqual([back, answers.map(({ words }) => words)], [{ isSameField: true, words: 'Purple', says: [''] }, ['Purple']]);
});

test('An answer lost as the terminal went out of reach can be given again once it is back, and says so until then', async () => {
  /** @type {(reply: DialogReply) => void} */
  let arrive = () => undefined;
  const { show, shut, press, answers, texts } = cardShowing(colour, { reply: new Promise((resolve) => (arrive = resolve)) });

  await press('Green');
  shut();
  arrive({ ok: false, error: 'send-failed' });
  await settled();
  await press('Green');
  // the next look finds it away still
  shut();
  const away = [answers.length, texts('.dialog-card-status')];
  show(colour);
  await press('Green');
  await press('Green');

  assert.deepEqual([away, answers.length], [[1, ['The answer did not reach the terminal.']], 3]);
});

// An answer the terminal did not get can be given again at once, and the card says what became of it
/** @type {readonly [error: Extract<DialogReply, { ok: false }>['error'], says: string][]} */
const refusals = [
  ['no-dialog', 'Your answer came too late: the question had changed in the terminal.'],
  ['box-not-empty', 'A draft in the terminal’s box is in the way of your answer: send or clear it there first.'],
  ['send-failed', 'The answer did not reach the terminal.'],
];
for (const [error, says] of refusals) {
  test(`An answer refused as ${error} is told, and can be given again`, async () => {
    const { texts, press, answers } = cardShowing(colour, { reply: { ok: false, error } });

    await press('Green');
    const told = texts('.dialog-card-status');
    await press('Green');

    assert.deepEqual({ told, answers: answers.length }, { told: [says], answers: 2 });
  });
}

// A refused answer brings the page to look at the terminal, and what is asked there by now takes the place of what was answered:
// the reason is told under that, or nobody would see it. Under what is asked after that it would speak of the wrong answer
test('Why an answer was refused is told under what is asked by then, and goes with that', async () => {
  const { show, press, texts } = cardShowing(colour, { reply: { ok: false, error: 'no-dialog' } });
  /** @param {Dialog} dialog */
  const toldUnder = (dialog) => {
    show(dialog);
    return texts('.dialog-card-status').join();
  };

  await press('Green');
  const byThen = [toldUnder(sizes), toldUnder(colour)];
  await press('Green');
  const stillTheSame = [toldUnder(colour), toldUnder(sizes)];

  const late = 'Your answer came too late: the question had changed in the terminal.';
  assert.deepEqual({ byThen, stillTheSame }, { byThen: [late, ''], stillTheSame: [late, ''] });
});

// Words typed into one's own answer are what Enter answers with: the Answer button is lit, as the one Enter presses — the
// choice the terminal's cursor is on no longer; the words gone, or the field left, that choice is lit again
test('dialogCard_Should_LightAnswerButton_WhileOwnWordsAreTyped_AsWhatEnterPresses', () => {
  const { texts, ownWords } = cardShowing(colour);
  const own = ownWords();
  const lit = () => texts('button.current');
  /** @param {string} words */
  const type = (words) => {
    own.value = words;
    own.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  const before = lit();
  own.focus();
  type('Purple');
  const typed = lit();
  type('');
  const emptied = lit();
  type('Teal');
  own.blur();
  const left = lit();

  assert.deepEqual({ before, typed, emptied, left }, { before: ['1RedWarm'], typed: ['Answer'], emptied: ['1RedWarm'], left: ['1RedWarm'] });
});

// The card folds to its head — who asks, and the question's own line — leaving the conversation the room; it stays
// folded as long as something is asked, the question changing or not — a choice ticked, another question gone to — and
// the next thing asked, once this is answered, shows unfolded
test('dialogCard_Should_FoldToItsHead_StayFoldedWhileAsked_AndUnfoldForWhatIsAskedNext', () => {
  const { element, show } = cardShowing(colour);
  const fold = () => element.querySelector('.dialog-card-head')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const seen = () => ({
    folded: element.classList.contains('folded'),
    expanded: element.querySelector('.dialog-card-fold')?.getAttribute('aria-expanded'),
    question: element.querySelector('.dialog-card-question')?.textContent,
  });

  fold();
  const folded = seen();
  show(sizes);
  const otherQuestion = seen();
  fold();
  const unfolded = seen();
  fold();
  show(undefined);
  show(colour);
  const next = seen();

  assert.deepEqual(
    { folded, otherQuestion, unfolded, next },
    {
      folded: { folded: true, expanded: 'false', question: 'Which colour do you prefer?' },
      otherQuestion: { folded: true, expanded: 'false', question: 'Which sizes?' },
      unfolded: { folded: false, expanded: 'true', question: 'Which sizes?' },
      next: { folded: false, expanded: 'true', question: 'Which colour do you prefer?' },
    },
  );
});

// The effort of the model under the cursor stands right under it, the level set lit, what it does beside them. The models have no
// numbers here, and no badge for one
test('The effort of a model stands under the model it is for', async () => {
  const models = dialogOf({
    id: 'models',
    lines: ['Switch Model'],
    options: ['Carbon', 'Argon', 'Neon'].map((label) => optionOf({ label, current: label === 'Argon' })),
    effort: effortAt('medium'),
    ways: [wayOut('Back (Esc)')],
  });
  const { element, texts, press, answers } = cardShowing(models);
  const order = [...element.querySelectorAll('.dialog-option-label, .dialog-levels')].map((part) => (part.matches('.dialog-levels') ? 'effort' : part.textContent));

  await press('high');

  assert.deepEqual(order, ['Carbon', 'Argon', 'effort', 'Neon']);
  assert.deepEqual({ set: texts('.dialog-level.current'), about: texts('.dialog-levels-about'), numbers: texts('.dialog-option-number') }, { set: ['medium'], about: ['Balanced speed and quality'], numbers: [] });
  assert.deepEqual(answers.map(({ pressed }) => pressed), [{ level: 2 }]);
});

/** Claude Code's own models, each with what it says of it. @type {readonly (readonly [name: string, about: string])[]} */
const ownModels = [
  ['Default (recommended)', 'Opus 5.6 · For complex work and everyday tasks'],
  ['Opus', 'Opus 5.6 · For complex work and everyday tasks'],
  ['Fable', 'Fable 5.2 · For your toughest challenges'],
  ['Sonnet', 'Sonnet 5.6 · Most efficient for simpler tasks'],
  ['Haiku', 'Haiku 5.5 · Fastest for quick answers'],
];
/**
 * Claude Code's /model as 2.1.358 draws it, the cursor on the model in use, read off the terminal.
 * @param {string} inUse
 * @param {typeof ownModels} [models]
 */
const modelsAsked = (inUse, models = ownModels) => {
  const rows = models.map(([name, about], at) => `  ${name === inUse ? '❯' : ' '} ${at + 1}. ${(name === inUse ? `${name} ✔` : name).padEnd(25)}${about}`);
  const asked = choiceDialog(['▔'.repeat(80), '  Select model', '  Your pick is the default for new sessions. For other models, use --model.', '', ...rows, '', '  ◈ Max effort ←/→ to adjust', '', '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'].join('\n'));
  assert.ok(asked);
  return toldOf(asked);
};
/**
 * A card over Claude Code's models, and what the viewer was told that new sessions start with.
 * @param {import('node:test').TestContext} t
 * @param {Dialog} dialog
 * @param {DialogReply} [reply]
 */
async function cardOfModels(t, dialog, reply = { ok: true }) {
  /** @type {unknown[]} */
  const starts = [];
  const { fetch } = globalThis;
  t.after(() => void (globalThis.fetch = fetch));
  globalThis.fetch = async (_address, init) => {
    if (init?.method === 'POST') starts.push(JSON.parse(String(init.body)).choice);
    return Response.json({ ok: true, choices: {} });
  };
  const card = cardShowing(dialog, { reply });
  await settled();
  return {
    ...card,
    starts,
    async useByDefault() {
      card.element.querySelector('input')?.click();
      await settled();
    },
  };
}

// The list is gone once a model is picked: whoever wants it for new sessions too has ticked that before
test('What a session of Claude Code runs on is used by default for new ones once that is ticked, and so is what is picked for it then', async (t) => {
  /** @param {string} inUse @param {string} picked @param {DialogReply} [reply] */
  const startsAfter = async (inUse, picked, reply) => {
    const { press, useByDefault, starts } = await cardOfModels(t, modelsAsked(inUse), reply);
    await useByDefault();
    await press(picked);
    return starts;
  };
  const opus = { model: 'opus', effort: 'max' };

  assert.deepEqual([await startsAfter('Opus', 'Haiku'), await startsAfter('Opus', 'low'), await startsAfter('Default (recommended)', 'Sonnet')], [
    [opus, { model: 'haiku', effort: 'max' }],
    [opus, { model: 'opus', effort: 'low' }],
    [opus, { model: 'sonnet', effort: 'max' }],
  ]);
  assert.deepEqual(await startsAfter('Opus', 'Haiku', { ok: false, error: 'no-dialog' }), [opus]);
});

// Ordinary Claude Code, which new sessions are started in, has none of the models that it has through GPT
test('A model that is none of Claude’s own is not offered to be used by default', async (t) => {
  const { element } = await cardOfModels(t, modelsAsked('GPT-6 Sol', [['Default (recommended)', ''], ['GPT-6 Sol', 'Custom model (gpt-6-sol)'], ['GPT-6.1 Sol', 'Custom model (gpt-6.1-sol)']]));

  assert.equal(element.querySelector('label')?.hidden, true);
});

// A model picked for the session alone is a panel of the page's own: it says so, the effort, which goes with any model, stands
// over them, and the way out over it all, in sight however long the list. Nothing folds it, though what was asked before was
// folded
test('A model for this session alone is picked in a panel of its own', async () => {
  const { element, texts, press, answers, show } = cardShowing(colour);
  element.querySelector('.dialog-card-head')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const models = dialogOf({
    id: 'models',
    lines: ['Select model'],
    options: [optionOf({ number: '2', label: 'Opus', current: true }), optionOf({ number: '3', label: 'Haiku' })],
    effort: effortAt('low'),
    ways: [way('↑ Previous'), wayOut('Cancel'), way('↓ Next')],
    sessionOnly: true,
  });
  show(models);
  const order = [...element.querySelectorAll('header, .dialog-levels, .dialog-options, .dialog-nav')].map((part) => part.className);
  const parts = { isPanel: element.classList.contains('dialog-model'), folded: element.classList.contains('folded'), heading: texts('header strong, header label:not([hidden]), header button'), under: texts('.dialog-nav button') };

  for (const name of ['Cancel', '↓ Next', 'Haiku', 'high']) {
    show(models);
    await press(name);
  }

  assert.deepEqual(order, ['dialog-model-heading', 'dialog-levels', 'dialog-options', 'dialog-nav']);
  assert.deepEqual(parts, { isPanel: true, folded: false, heading: ['Model and effort', 'Use by default', 'Cancel'], under: ['↑ Previous', '↓ Next'] });
  assert.deepEqual(answers.map(({ pressed }) => pressed), [{ way: 1 }, { way: 2 }, { option: 1 }, { level: 2 }]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body><input id="search"><button id="edit"></button></body></html>');
/** What is to be done as the page is laid out next. @type {(() => void)[]} */
let frame = [];
Object.assign(globalThis, { window, document: window.document, HTMLElement: window.HTMLElement, requestAnimationFrame: (/** @type {() => void} */ run) => frame.push(run) });
const { createPromptField } = await import('../public/view/prompt-field.js');

/**
 * The field over a box that holds what is typed in it, as the page has them.
 * @param {{ text?: string, sending?: { text: string }, isTouch?: boolean }} [held] - what the box holds as the field is made
 */
function fieldOver({ text = '', sending, isTouch = false } = {}) {
  /** @type {{ text: string, sending: { text: string } | undefined }} */
  let box = { text, sending };
  /** @param {Partial<typeof box>} change */
  const holds = (change) => {
    box = { ...box, ...change };
    field.show(box);
  };
  const field = createPromptField({ agent: 'claude', isTouch, onType: (typed) => holds({ text: typed }) });
  window.document.querySelector('textarea')?.remove();
  window.document.body.append(field.input);
  field.show(box);
  return {
    input: field.input,
    fold: field.fold,
    put: field.put,
    allow: field.allow,
    /** The box holds something else now. */
    holds,
    /** Words typed where the cursor is. @param {string} words */
    type(words) {
      field.input.focus();
      field.input.setRangeText(words, field.input.selectionStart, field.input.selectionEnd, 'end');
      field.input.dispatchEvent(new window.Event('input'));
    },
    box: () => box,
  };
}
/** @param {string} id */
const focus = (id) => window.document.getElementById(id)?.focus();
const focused = () => window.document.activeElement?.id || window.document.activeElement?.tagName.toLowerCase();

test('A prompt sent stands in the field until it is taken, and what is typed meanwhile is the box\'s', () => {
  const { input, holds, type, box } = fieldOver();
  type('Run the tests');

  holds({ text: '', sending: { text: 'Run the tests' } });
  type('\nThen commit');
  const meanwhile = [input.value, box().text];
  holds({ sending: undefined });

  assert.deepEqual(meanwhile, ['Run the tests\nThen commit', 'Then commit']);
  assert.equal(input.value, 'Then commit');
});

test('What is typed next after a prompt was sent follows it, wherever in it the cursor stood', () => {
  const { input, holds, type, box } = fieldOver();
  type('Run the tests');
  input.setSelectionRange(4, 4);

  holds({ text: '', sending: { text: 'Run the tests' } });
  type(' Then the rest');
  const meanwhile = [input.value, box().text];
  holds({ sending: undefined });

  assert.deepEqual([meanwhile, input.value], [['Run the tests Then the rest', 'Then the rest'], 'Then the rest']);
});

test('Words typed before a prompt on its way, and after it, are told from it, though they have its letters', () => {
  const { input, holds, type, box } = fieldOver();
  type('No ');
  holds({ text: '', sending: { text: 'No ' } });
  /** @param {number} at @param {string} words */
  const typeAt = (at, words) => {
    input.setSelectionRange(at, at);
    type(words);
    return box().text;
  };

  const seen = [typeAt(0, 'Not now. '), typeAt(input.value.length, 'Now go on'), typeAt(3, ' No,')];
  holds({ sending: undefined });

  assert.deepEqual(seen, ['Not now. ', 'Not now.\n\nNow go on', 'Not No, now.\n\nNow go on']);
  assert.equal(input.value, 'Not No, now.\n\nNow go on');
});

test('What is deleted after a prompt on its way, or before it, leaves it standing; all deleted, nothing of it is in the box', () => {
  const { input, holds, type, box } = fieldOver();
  type('Run the tests');
  holds({ text: '', sending: { text: 'Run the tests' } });
  type(' Then commit');
  /** @param {number} from @param {number} to */
  const cut = (from, to) => {
    input.setSelectionRange(from, to);
    type('');
    return [input.value, box().text];
  };

  const seen = [cut(18, 25)];
  input.setSelectionRange(0, 0);
  type('First ');
  seen.push(cut(0, 5), cut(0, input.value.length));
  holds({ sending: undefined });

  assert.deepEqual(seen, [['Run the tests Then', 'Then'], [' Run the tests Then', 'Then'], ['', '']]);
  assert.equal(input.value, '');
});

test('The same words typed after a prompt on its way are the reader\'s, the prompt deleted before them', () => {
  const { input, holds, type, box } = fieldOver();
  type('Go on');
  holds({ text: '', sending: { text: 'Go on' } });
  type(' Go on too');

  input.setSelectionRange(0, 6);
  type('');

  assert.deepEqual([input.value, box().text], ['Go on too', 'Go on too']);
});

test('A prompt changed in its middle while it is on its way is the words of the reader, all of them', () => {
  const { input, holds, type, box } = fieldOver();
  type('Run the tests');
  holds({ text: '', sending: { text: 'Run the tests' } });

  input.setSelectionRange(4, 4);
  type('them too, ');
  const meanwhile = box().text;
  holds({ sending: undefined });

  assert.deepEqual([meanwhile, input.value], ['Run them too, the tests', 'Run them too, the tests']);
  assert.equal(input.selectionStart, 'Run them too, '.length);
});

test('Words typed among those of a prompt on its way are not taken for more of it, though they begin as the rest of it does', () => {
  const { input, holds, type, box } = fieldOver();
  type('Fix the total');
  holds({ text: '', sending: { text: 'Fix the total' } });

  input.setSelectionRange(8, 8);
  type('totals and the ');

  assert.equal(box().text, 'Fix the totals and the total');
});

test('The cursor of a reader who changed a prompt on its way stays at the end of the words, if it is there', () => {
  const { input, holds, type } = fieldOver();
  type('Run the tests');
  input.setSelectionRange(3, 7);
  holds({ text: '', sending: { text: 'Run the tests' } });

  input.setSelectionRange(4, 4);
  type('them too, ');
  input.setSelectionRange(input.value.length, input.value.length);
  holds({ sending: undefined });

  assert.deepEqual([input.selectionStart, input.selectionEnd], [input.value.length, input.value.length]);
});

test('The cursor stays where it is among the words typed since a prompt was sent, after it or before it, as that is taken or comes back', () => {
  const seen = [];
  for (const isBefore of [false, true]) {
    for (const comesBack of [false, true]) {
      const { input, holds, type, box } = fieldOver();
      type('Run the tests');
      holds({ text: '', sending: { text: 'Run the tests' } });
      if (isBefore) input.setSelectionRange(0, 0);
      type('Then comit ');
      const mended = input.value.indexOf('it ');
      input.setSelectionRange(mended, mended);

      holds({ sending: undefined, text: `${comesBack ? 'Run the tests\n\n' : ''}${box().text}` });
      type('m');
      seen.push(input.value);
    }
  }

  const [taken, back] = ['Then commit ', 'Run the tests\n\nThen commit '];
  assert.deepEqual(seen, [taken, back, taken, back]);
});

test('A prompt that comes back refused is in the field once, before what was typed meanwhile', () => {
  const { input, holds, type } = fieldOver();
  type('Run the tests');
  holds({ text: '', sending: { text: 'Run the tests' } });
  type(' Then commit');

  holds({ text: 'Run the tests\n\nThen commit', sending: undefined });

  assert.equal(input.value, 'Run the tests\n\nThen commit');
});

test('A prompt that comes back as it was sent has the cursor where it stood, unless something was typed or it was moved meanwhile', () => {
  const seen = [];
  for (const meanwhile of ['', ' too', 'moved']) {
    const { input, holds, type, box } = fieldOver();
    type('Run the tests');
    input.setSelectionRange(3, 7);
    holds({ text: '', sending: { text: 'Run the tests' } });
    if (meanwhile === 'moved') input.setSelectionRange(1, 1);
    else if (meanwhile !== '') type(meanwhile);

    holds({ sending: undefined, text: `Run the tests${box().text === '' ? '' : `\n\n${box().text}`}` });
    seen.push([input.value, input.selectionStart, input.selectionEnd]);
  }

  assert.deepEqual(seen, [['Run the tests', 3, 7], ['Run the tests\n\ntoo', 18, 18], ['Run the tests', 1, 1]]);
});

test('The field does not change under a word that the keyboard composes: what came of the prompt before it shows once the word is written', () => {
  const { input, holds, type, box } = fieldOver();
  const composition = (/** @type {'start' | 'end'} */ when) => input.dispatchEvent(new window.Event(`composition${when}`));
  type('Run the tests');
  holds({ text: '', sending: { text: 'Run the tests' } });

  composition('start');
  type(' th');
  holds({ sending: undefined });
  type('en');
  const meanwhile = [input.value, box().text];
  composition('end');

  assert.deepEqual([meanwhile, input.value, box().text], [['Run the tests then', 'then'], 'then', 'then']);
  assert.equal(input.selectionStart, 'then'.length);
});

test('Words that come while the keyboard composes one are in the box all the while, and in the field with it once it is written', () => {
  /** What a prompt was sent as, and what the box holds, one after another, as the word is half written. */
  const cases = [
    { sent: 'Run the tests', typed: ' th', come: ['Run the tests\n\nth'] },
    { sent: undefined, typed: 'th', come: ['Run the tests\n\nth'] },
    // the box is drawn once more, something else having changed in it
    { sent: undefined, typed: 'th ', come: ['th\n\nAnd push', 'th\n\nAnd push'] },
    // they end with the same letters
    { sent: undefined, typed: 'th', come: ['th\n\nDo the math'] },
    { sent: undefined, typed: 'th', come: ['Run the tests\n\nth', 'Run the tests\n\nth\n\nAnd push', 'First of all\n\nRun the tests\n\nth\n\nAnd push', 'First of all\n\nRun the tests\n\nth\n\nAnd push\n\nAll of it'] },
    // put in place of what was typed: that is not lost for it
    { sent: undefined, typed: 'th', come: ['And push'] },
  ];
  const seen = cases.map(({ sent, typed, come }) => {
    const { input, holds, type, box } = fieldOver();
    if (sent !== undefined) {
      type(sent);
      holds({ text: '', sending: { text: sent } });
    }
    input.focus();
    input.dispatchEvent(new window.Event('compositionstart'));
    type(typed);
    const before = input.value;

    for (const text of come) holds({ text, sending: undefined });
    const isLeftAlone = input.value === before;
    type('en');
    const meanwhile = box().text;
    input.dispatchEvent(new window.Event('compositionend'));
    const isInField = input.value === meanwhile;
    type('!');

    return [isLeftAlone, meanwhile, isInField, box().text === `${meanwhile}!`];
  });

  assert.deepEqual(seen, [
    [true, 'Run the tests\n\nthen', true, true],
    [true, 'Run the tests\n\nthen', true, true],
    [true, 'th en\n\nAnd push', true, true],
    [true, 'then\n\nDo the math', true, true],
    [true, 'First of all\n\nRun the tests\n\nthen\n\nAnd push\n\nAll of it', true, true],
    [true, 'And push\n\nthen', true, true],
  ]);
});

test('Words set aside, or sent to follow the prompt on its way, before the keyboard is done with the last of them are not in the box again', () => {
  const seen = [];
  for (const sending of [undefined, { text: 'Run the tests' }]) {
    for (const { come, next } of [{ come: '', next: '' }, { come: '', next: ' And push' }, { come: 'First of all\n\nThen commit', next: ' And push' }]) {
      const { input, holds, type, box } = fieldOver();
      if (sending !== undefined) {
        type(sending.text);
        holds({ text: '', sending });
      }
      input.focus();
      input.dispatchEvent(new window.Event('compositionstart'));
      type('Then commit');

      if (come !== '') holds({ text: come });
      holds({ text: '' });
      if (next !== '') type(next);
      input.dispatchEvent(new window.Event('compositionend'));
      const meanwhile = box().text;
      holds({ sending: undefined });
      seen.push([meanwhile, input.value]);
    }
  }

  const each = [['', ''], ['And push', 'And push'], ['And push', 'And push']];
  assert.deepEqual(seen, [...each, ...each]);
});

test('A prompt sent while the keyboard composes its last word is not the reader\'s own words any more', () => {
  const { input, holds, type, box } = fieldOver();
  input.focus();
  input.dispatchEvent(new window.Event('compositionstart'));
  type('Run the tests');

  holds({ text: '', sending: { text: 'Run the tests' } });
  type('\nThen commit');
  const meanwhile = box().text;
  input.dispatchEvent(new window.Event('compositionend'));
  holds({ sending: undefined });

  assert.deepEqual([meanwhile, input.value], ['Then commit', 'Then commit']);
});

test('A prompt sent before the keyboard is done with its last word is gone from the field once it is taken', () => {
  const { input, holds, type } = fieldOver();
  input.focus();
  input.dispatchEvent(new window.Event('compositionstart'));
  type('Run the tests');

  // a phone that leaves the cursor in the field as a button is pressed does not end the word
  holds({ text: '', sending: { text: 'Run the tests' } });
  holds({ sending: undefined });

  assert.equal(input.value, '');
});

test('A command picked for the word that the keyboard composes ends it: once sent and taken, it is gone from the field, what was typed since left', () => {
  const { input, holds, type, put } = fieldOver();
  input.focus();
  input.dispatchEvent(new window.Event('compositionstart'));
  type('/com');

  // a browser need not say that the word is over then: Chrome does not
  put({ text: '/compact ', at: 9 });
  holds({ text: '', sending: { text: '/compact ' } });
  type('Then commit');
  holds({ sending: undefined });

  assert.equal(input.value, 'Then commit');
});

test('Words typed into a field made while a prompt is on its way are the reader\'s own, though they are the same words', () => {
  const { input, holds, type, box } = fieldOver({ sending: { text: 'Go on' } });
  const atFirst = input.value;
  type('Go on');

  holds({ sending: { text: 'Go on' } });
  const meanwhile = box().text;
  holds({ sending: undefined });

  assert.deepEqual([atFirst, meanwhile, input.value], ['', 'Go on', 'Go on']);
});

test('Words given back while a prompt is on its way are shown, and the reader goes on from them', () => {
  const { input, holds, type, box } = fieldOver();
  type('Run the tests');
  holds({ text: '', sending: { text: 'Run the tests' } });

  holds({ text: 'Then commit' });
  type(', and push');

  assert.deepEqual([input.value, box().text], ['Then commit, and push', 'Then commit, and push']);
});

test('The cursor stays in the words it is in as others come before them, and goes after those asked for', () => {
  const { input, holds, type } = fieldOver();
  type('Keep it short ');
  input.setSelectionRange(4, 4);

  holds({ text: 'Then commit\n\nKeep it short ' });
  type(' all');
  const before = input.value;
  // put after the words there, a blank line between them in place of the space at their end
  holds({ text: 'Then commit\n\nKeep all it short\n\nAnd push' });

  assert.equal(before, 'Then commit\n\nKeep all it short ');
  assert.equal(input.selectionStart, input.value.length);
});

test('Words that come take the cursor from a button, not from a field the reader writes in, and not on a phone', () => {
  const seen = [];
  for (const [from, isTouch] of /** @type {const} */ ([['edit', false], ['search', false], ['edit', true]])) {
    const { holds } = fieldOver({ isTouch });
    focus(from);
    holds({ text: 'Then commit' });
    seen.push(focused());
  }

  assert.deepEqual(seen, ['textarea', 'search', 'edit']);
});

test('The cursor of a reader whose field was shut under their hands is where it was once it opens, unless they went elsewhere', () => {
  const seen = [];
  for (const [from, to, isTouch] of /** @type {const} */ ([['field', undefined, false], ['field', 'edit', false], ['field', 'search', false], ['edit', undefined, false], ['field', undefined, true]])) {
    const { input, type, allow } = fieldOver({ isTouch });
    type('Run the tests');
    input.setSelectionRange(4, 4);
    if (from !== 'field') focus(from);

    allow(false);
    // a browser takes the cursor out of a field that is shut
    focus('edit');
    window.document.getElementById('edit')?.blur();
    allow(false);
    if (to !== undefined) focus(to);
    allow(true);
    seen.push([focused(), input.selectionStart, input.disabled]);
  }

  assert.deepEqual(seen, [['textarea', 4, false], ['textarea', 4, false], ['search', 4, false], ['body', 4, false], ['body', 4, false]]);
});

test('A box emptied, its prompt taken, leaves the cursor where it is', () => {
  const { input, holds, type } = fieldOver();
  type('Run the tests');
  holds({ text: '', sending: { text: 'Run the tests' } });
  focus('edit');

  holds({ sending: undefined });

  assert.deepEqual([input.value, focused()], ['', 'edit']);
});

test('The same words typed again, once the terminal has taken them, are in the box', () => {
  const { holds, type, box } = fieldOver();
  type('Go on');
  holds({ text: '', sending: { text: 'Go on' } });
  holds({ sending: undefined });

  type('Go on');

  assert.equal(box().text, 'Go on');
});

test('Words that came are put in the field once: what else changes in the box leaves the cursor where it is', () => {
  const { holds } = fieldOver();
  // as a terminal on Windows gives them: a field keeps other ends of lines
  holds({ text: 'Run the tests\r\nThen commit' });
  focus('edit');

  holds({});

  assert.equal(focused(), 'edit');
});

test('A button that puts words in the box puts the cursor where they are to go on', () => {
  const { input, put, box } = fieldOver({ text: 'Fix the totals' });

  put({ text: 'Fix /compact the totals', at: 12 });

  assert.deepEqual([box().text, input.selectionStart, input.selectionEnd, focused()], ['Fix /compact the totals', 12, 12, 'textarea']);
});

/** Nothing is laid out here: a line is 20 high, and the field no lower than it was made. @param {HTMLTextAreaElement} input */
const layOut = (input) =>
  Object.defineProperty(input, 'scrollHeight', { get: () => Math.max(input.value.split('\n').length * 20, Number.parseInt(input.style.height) || 0) });

test('The field is as tall as its words, typed in it or come by themselves', () => {
  const { input, holds, type } = fieldOver();
  layOut(input);

  type('Run the tests');
  const heights = [input.style.height];
  for (const text of ['Run the tests\n\nThen commit', 'Then commit']) {
    holds({ text });
    heights.push(input.style.height);
  }

  assert.deepEqual(heights, ['20px', '60px', '20px']);
});

test('A field made with words is as tall as they are once the page is laid out, and can be folded; an empty one is not measured for it', () => {
  const seen = ['', 'One\nTwo\nThree\nFour\nFive'].map((text) => {
    frame = [];
    const { input, fold } = fieldOver({ text });
    layOut(input);
    for (const run of frame) run();
    return [input.style.height, !fold.hidden];
  });

  assert.deepEqual(seen, [['', false], ['100px', true]]);
});

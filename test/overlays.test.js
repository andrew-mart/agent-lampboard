import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { giveDialogs } from '../test-support/browser-dialogs.js';
import { stillHeld } from '../test-support/still-held.js';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
Object.assign(globalThis, { window, document: window.document });
giveDialogs(window);
const { document } = window;
const { pageAround } = await import('../test-support/around-view.js');

/**
 * An element of a page, in it.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {{ hidden?: boolean, into?: Element }} [how]
 */
function put(tag, { hidden = false, into = document.body } = {}) {
  const element = document.createElement(tag);
  element.hidden = hidden;
  into.append(element);
  return element;
}

/** A page of nothing but what a test puts in it. @param {import('node:test').TestContext} t */
function emptyPage(t) {
  document.body.replaceChildren();
  const page = pageAround(window);
  t.after(page.leave);
  return page;
}

// Escape closes one thing at a time, the one opened last first; with nothing left to close it is the page's own
test('Escape closes what was opened last, one thing at a press, and is the page\'s own with nothing left', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  const list = put('div', { hidden: true });
  page.overlays.open(menu);
  page.overlays.open(list);
  const shown = () => ({ menu: !menu.hidden, list: !list.hidden, agentStopped: page.agentStopped() });

  const seen = [shown()];
  for (let press = 0; press < 3; press++) {
    page.escape();
    seen.push(shown());
  }

  assert.deepEqual(seen, [
    { menu: true, list: true, agentStopped: 0 },
    { menu: true, list: false, agentStopped: 0 },
    { menu: false, list: false, agentStopped: 0 },
    { menu: false, list: false, agentStopped: 1 },
  ]);
});

// A browser has uses of its own for the key — a search box is emptied by it, a window leaves the full screen — and none for
// one that has closed something
test('An Escape that closed something is kept from the browser, any other is left to it', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  const item = put('button', { into: menu });
  const keptAt = (/** @type {Element} */ target) => {
    page.overlays.open(menu);
    return page.escape(target).defaultPrevented;
  };

  assert.deepEqual({ inIt: keptAt(item), outside: keptAt(document.body), nothingOpen: page.escape(document.body).defaultPrevented }, { inIt: true, outside: true, nothingOpen: false });
});

// Held down a moment too long, the key is pressed again by the browser: that is one press still, and it neither closes the
// next thing nor stops the agent
test('An Escape held down closes one thing', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  const list = put('div', { hidden: true });
  page.overlays.open(menu);
  page.overlays.open(list);
  const shown = () => ({ menu: !menu.hidden, list: !list.hidden, agentStopped: page.agentStopped() });
  const hold = () => {
    page.escape();
    page.escape(undefined, { repeat: true });
    return shown();
  };

  assert.deepEqual([hold(), hold()], [
    { menu: true, list: false, agentStopped: 0 },
    { menu: false, list: false, agentStopped: 0 },
  ]);
});

test('An Escape held down with nothing open is the page\'s once', (t) => {
  const page = emptyPage(t);

  for (const repeat of [false, true, true]) page.escape(undefined, { repeat });

  assert.equal(page.agentStopped(), 1);
});

// A terminal sends each press on to its program, where Escape stops the agent: what is held down was for the menu alone.
// Pressed anew, with nothing open, it is the program's, held down or not
test('The rest of an Escape held down is kept from what has the focus', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  const terminal = put('textarea');
  let heard = 0;
  terminal.addEventListener('keydown', () => void (heard += 1));
  page.overlays.open(menu);
  terminal.focus();
  const hold = () => {
    heard = 0;
    for (const repeat of [false, true, true]) page.escape(terminal, { repeat });
    return heard;
  };

  assert.deepEqual({ closingTheMenu: hold(), nothingOpen: hold() }, { closingTheMenu: 0, nothingOpen: 3 });
});

/** A key pressed where the cursor is, or — held down — pressed there again by the browser. @param {string} key @param {{ repeat?: boolean }} [how] */
function keyDown(key, { repeat = false } = {}) {
  const event = new window.KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}

/** A terminal with the cursor in it, which hears every key. */
function terminalWithCursor() {
  const terminal = put('textarea');
  /** @type {string[]} */
  const heard = [];
  terminal.addEventListener('keydown', ({ key }) => void heard.push(key));
  terminal.focus();
  return { terminal, heard };
}

// A name taken a moment after Enter gives the cursor back to a terminal, the finger on the key still: it was pressed for the
// name, and what stands in the terminal is neither to be sent nor to be rubbed out. Pressed anew the key is the terminal's
for (const key of ['Enter', 'Backspace']) {
  test(`The rest of ${key} held down is kept from what has the cursor once the form it was pressed in has closed`, (t) => {
    const page = emptyPage(t);
    const { heard } = terminalWithCursor();
    const form = put('form', { hidden: true });
    const name = put('input', { into: form });
    page.overlays.open(form);
    name.focus();

    keyDown(key);
    page.overlays.close(form);
    const rest = [keyDown(key, { repeat: true }), keyDown(key, { repeat: true })].map((event) => event.defaultPrevented);
    const ofTheRest = heard.length;
    keyDown(key);

    assert.deepEqual({ rest, ofTheRest, anew: heard }, { rest: [true, true], ofTheRest: 0, anew: [key] });
  });
}

// The list of recent tabs takes Enter wherever the cursor is, before anything there hears it, and leaves the cursor where it was
test('The rest of an Enter held down is heard by nothing once it has closed a list over what has the cursor', (t) => {
  const page = emptyPage(t);
  const { heard } = terminalWithCursor();
  const tabs = put('div', { hidden: true });
  page.overlays.open(tabs);
  let chosen = 0;
  const choose = () => {
    chosen += 1;
    page.overlays.close(tabs);
  };
  window.addEventListener('keydown', choose, true);
  t.after(() => window.removeEventListener('keydown', choose, true));

  for (const repeat of [false, true, true]) keyDown('Enter', { repeat });

  assert.deepEqual({ chosen, heard }, { chosen: 1, heard: ['Enter'] });
});

// Enter on "Close this tab" asks whether to, the cursor at the button that says yes: held a moment too long it would say so
test('Enter held down on what asks a question does not answer it', (t) => {
  const page = emptyPage(t);
  const asking = put('button');
  const question = put('div', { hidden: true });
  const yes = put('button', { into: question });
  asking.focus();

  keyDown('Enter');
  page.overlays.open(question);
  yes.focus();
  const rest = keyDown('Enter', { repeat: true }).defaultPrevented;
  const anew = keyDown('Enter').defaultPrevented;

  assert.deepEqual({ rest, anew }, { rest: true, anew: false });
});

// A menu goes by itself at times, its button gone, while its user holds a key elsewhere: words are rubbed out on
test('A key held down where words are written goes on there, whatever closes meanwhile', (t) => {
  const page = emptyPage(t);
  const { heard } = terminalWithCursor();
  const menu = put('div', { hidden: true });
  page.overlays.open(menu);

  keyDown('Backspace');
  page.overlays.close(menu);
  const rest = [keyDown('Backspace', { repeat: true }), keyDown('Backspace', { repeat: true })].map((event) => event.defaultPrevented);

  assert.deepEqual({ rest, heard }, { rest: [false, false], heard: ['Backspace', 'Backspace', 'Backspace'] });
});

/** A press lands. @param {Element} element */
const pointerDown = (element) => void element.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }));

// A press outside closes what is open the moment it lands; one in it, or on its button — which closes it itself — does not
test('A press outside closes what is open, one in it or on its button does not', (t) => {
  const page = emptyPage(t);
  const button = put('button');
  const menu = put('div', { hidden: true });
  const item = put('button', { into: menu });
  const feed = put('main');
  page.overlays.open(menu, { opener: button });

  pointerDown(item);
  pointerDown(button);
  const kept = !menu.hidden;
  pointerDown(feed);

  assert.deepEqual({ kept, after: !menu.hidden }, { kept: true, after: false });
});

// Opened from inside another — an icon picker from a tab's menu — wherever it stands in the page: a press in it is no
// press outside the one it was opened from, and one outside both closes both
test('A press in what was opened from a menu leaves the menu open', (t) => {
  const page = emptyPage(t);
  const button = put('button');
  const menu = put('div', { hidden: true });
  const item = put('button', { into: menu });
  const picker = put('div', { hidden: true });
  const emoji = put('button', { into: picker });
  const feed = put('main');
  const shown = () => ({ menu: !menu.hidden, picker: !picker.hidden });
  page.overlays.open(menu, { opener: button });
  page.overlays.open(picker, { opener: item });

  pointerDown(emoji);
  const pressedInPicker = shown();
  pointerDown(menu);
  const pressedInMenu = shown();
  page.overlays.open(picker, { opener: item });
  pointerDown(feed);

  assert.deepEqual(
    { pressedInPicker, pressedInMenu, pressedOutside: shown() },
    { pressedInPicker: { menu: true, picker: true }, pressedInMenu: { menu: true, picker: false }, pressedOutside: { menu: false, picker: false } },
  );
});

// A form in a menu, and an icon picker of the form's: the picker is the form's before it is the menu's
test('A press in what was opened from a form in a menu leaves all three open', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  const form = put('form', { hidden: true, into: menu });
  const button = put('button', { into: form });
  const picker = put('div', { hidden: true });
  page.overlays.open(menu);
  page.overlays.open(form);
  page.overlays.open(picker, { opener: button });

  pointerDown(picker);

  assert.deepEqual([menu, form, picker].map((one) => !one.hidden), [true, true, true]);
});

// A question asked in a menu closes as another item of the menu is pressed, and its view draws the menu anew: what was pressed
// is in the menu no more by then, but it was, and the menu stays
test('A press in a menu leaves it open, though what it closes has the menu drawn anew', (t) => {
  const { page, button, list: menu, item } = pageWithList(t);
  const question = put('div', { hidden: true });
  page.overlays.open(menu, { opener: button });
  page.overlays.open(question, { opener: put('button', { into: menu }), onClose: () => menu.replaceChildren(put('button')) });

  pointerDown(item);

  assert.deepEqual({ menu: !menu.hidden, question: !question.hidden }, { menu: true, question: false });
});

// The question waits for the click, for what is pressed in the menu to be there still, and the menu waits with it: a press
// outside the two closes both together
test('A menu closes at a click outside with what closes on a click, opened from it', (t) => {
  const { page, button, list: menu, item } = pageWithList(t);
  const question = put('div', { hidden: true });
  page.overlays.open(menu, { opener: button });
  page.overlays.open(question, { opener: item, closesOn: 'click' });
  const now = () => ({ menu: !menu.hidden, question: !question.hidden });

  pointerDown(document.body);
  const landed = now();
  page.press(document.body);

  assert.deepEqual({ landed, clicked: now() }, { landed: { menu: true, question: true }, clicked: { menu: false, question: false } });
});

// A question asked in a menu is answered, or left by Escape: a press outside leaves it, and the menu it stands in
test('What Escape alone closes stays at a press outside, with the menu it was opened from', (t) => {
  const page = emptyPage(t);
  const button = put('button');
  const menu = put('div', { hidden: true });
  const question = put('div', { into: menu });
  const feed = put('main');
  page.overlays.open(menu, { opener: button });
  page.overlays.open(question, { closesOn: 'escape' });

  page.press(feed);
  const pressed = !menu.hidden;
  page.escape(feed);
  const escaped = !menu.hidden;
  page.press(feed);

  assert.deepEqual({ pressed, escaped, pressedAgain: !menu.hidden, agentStopped: page.agentStopped() }, { pressed: true, escaped: true, pressedAgain: false, agentStopped: 0 });
});

// The menu on a name comes as the button goes down, by Ctrl and a click on a Mac: that click, let go of, is of the press that
// opened it
test('What opens as a press lands is open still at its click', (t) => {
  const page = emptyPage(t);
  const name = put('span');
  const menu = put('div', { hidden: true });
  const desks = put('div', { hidden: true });
  page.overlays.open(desks, { closesOn: 'escape' });
  name.addEventListener('mousedown', () => page.overlays.open(menu));

  page.press(name);

  assert.equal(menu.hidden, false);
});

// A form keeps what is typed in it while a scroll begins outside it — a finger put down, the scrollbar taken: a press that
// comes to no click. One that does closes it
test('What closes on a click stays while a press outside comes to none', (t) => {
  const page = emptyPage(t);
  const form = put('form', { hidden: true });
  const feed = put('main');
  page.overlays.open(form, { closesOn: 'click' });

  pointerDown(feed);
  const scrolled = !form.hidden;
  page.press(feed);

  assert.deepEqual({ scrolled, clicked: !form.hidden }, { scrolled: true, clicked: false });
});

// The edge of the sidebar drawn wider, or words of an answer selected to be copied into the form, come to a click as well:
// they are no press elsewhere, and what is typed stays. A hand that trembles in a click is
test('A press drawn across the page leaves a form open', (t) => {
  const page = emptyPage(t);
  const form = put('form', { hidden: true });
  const edge = put('div');
  page.overlays.open(form, { closesOn: 'click' });

  page.press(edge, { drawnBy: 60 });
  const drawn = !form.hidden;
  page.press(edge, { drawnBy: 2 });

  assert.deepEqual({ drawn, pressed: !form.hidden }, { drawn: true, pressed: false });
});

// The hand slips in a click, and what was pressed does what it is for all the same: the page goes to another session, a head
// folds. Its user has gone on to that
test('A click that slipped on something that acts on it closes a form', (t) => {
  const page = emptyPage(t);
  const form = put('form', { hidden: true });
  const isLeftOpenBy = (/** @type {'a' | 'button' | 'summary' | 'label'} */ tag) => {
    page.overlays.open(form, { closesOn: 'click' });
    page.press(put('span', { into: put(tag) }), { drawnBy: 12 });
    return !form.hidden;
  };

  assert.deepEqual([isLeftOpenBy('a'), isLeftOpenBy('button'), isLeftOpenBy('summary'), isLeftOpenBy('label')], [false, false, false, false]);
});

// A phone gives a tap beside a link to the link: the click comes at some way from the finger
test('A tap whose click comes at a link beside it closes a form', (t) => {
  const page = emptyPage(t);
  const form = put('form', { hidden: true });
  const link = put('a');
  page.overlays.open(form, { closesOn: 'click' });

  page.press(document.body, { letGoOn: link, drawnBy: 14, byFinger: true });

  assert.equal(form.hidden, true);
});

// Tab leads out of the form to a button of the page, and Enter presses it: no press landed there, and where the one before
// did — in the form, a word selected in it — tells nothing
test('A button elsewhere pressed by a key closes a form', (t) => {
  const page = emptyPage(t);
  const form = put('form', { hidden: true });
  const field = put('input', { into: form });
  const button = put('button');
  page.overlays.open(form, { closesOn: 'click' });

  pointerDown(field);
  button.click();

  assert.equal(form.hidden, true);
});

// A shade over all the page is itself what is pressed beside the panel in it. It covers what is under it: the focus it
// takes goes back. Text drawn out of the panel is let go of on the shade, and is no press there; one that slips on the shade is
test('A shade over the page closes at a press beside what it shows, the focus going back', (t) => {
  const page = emptyPage(t);
  const button = put('button');
  const shade = put('div', { hidden: true });
  const panel = put('section', { into: shade });
  const field = put('input', { into: panel });
  const now = () => ({ open: !shade.hidden, focus: document.activeElement === button });
  /** @param {Element} from @param {Element} to @param {number} [drawnBy] */
  const press = (from, to, drawnBy = 0) => {
    button.focus();
    page.overlays.open(shade, { opener: button, closesOn: 'shade' });
    field.focus();
    page.press(from, { letGoOn: to, drawnBy });
    return now();
  };

  const [stays, closes] = [{ open: true, focus: false }, { open: false, focus: true }];
  assert.deepEqual(
    { onPanel: press(panel, panel), drawnOut: press(field, shade, 60), beside: press(shade, shade), slipped: press(shade, shade, 12) },
    { onPanel: stays, drawnOut: stays, beside: closes, slipped: closes },
  );
});

/** A field with an Escape of its own, as the prompt's box has: pressed in it, the page does not hear it. */
function fieldWithEscape() {
  const field = put('textarea');
  const heard = { times: 0 };
  field.addEventListener('keydown', (event) => {
    event.stopPropagation();
    heard.times += 1;
  });
  return { field, heard };
}

// The name typed in a form is selected by drawing the mouse over it and out of the form: let go there it comes to a click
// outside, but the press began in the form
test('A press that began in a form leaves it open wherever it is let go', (t) => {
  const page = emptyPage(t);
  const form = put('form', { hidden: true });
  const field = put('input', { into: form });
  page.overlays.open(form, { closesOn: 'click' });

  page.press(field, { letGoOn: document.body });
  const drawnOut = !form.hidden;
  page.press(document.body);

  assert.deepEqual({ drawnOut, pressedOutside: !form.hidden }, { drawnOut: true, pressedOutside: false });
});

// The prompt's box may take the focus while a menu is open — its session has just become ready: Escape is the menu's
// first, or it would stop the agent under it
test('Escape closes an open menu before the field it is pressed in hears it', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  const { field, heard } = fieldWithEscape();
  page.overlays.open(menu);

  page.escape(field);
  const first = { open: !menu.hidden, heard: heard.times };
  page.escape(field);

  assert.deepEqual({ first, second: heard.times, agentStopped: page.agentStopped() }, { first: { open: false, heard: 0 }, second: 1, agentStopped: 0 });
});

// What stays open beside the page while its user works elsewhere on it leaves a field its Escape: the prompt's box stops
// the agent by it, a list of desks open or not. Pressed anywhere else, it closes the list
test('What Escape alone closes leaves a field outside its own Escape', (t) => {
  const page = emptyPage(t);
  const desks = put('div', { hidden: true });
  const { field, heard } = fieldWithEscape();
  page.overlays.open(desks, { closesOn: 'escape' });

  page.escape(field);
  const inField = { open: !desks.hidden, heard: heard.times };
  page.escape(document.body);

  assert.deepEqual({ inField, onPage: !desks.hidden, agentStopped: page.agentStopped() }, { inField: { open: true, heard: 1 }, onPage: false, agentStopped: 0 });
});

// What was asked for in a form may come once the form was left and opened again, for something else: that one is not over
test('Who opened an element closes the opening of their own, not one since', (t) => {
  const page = emptyPage(t);
  const form = put('form', { hidden: true });
  const first = page.overlays.open(form);
  page.escape(document.body);
  const second = page.overlays.open(form);
  const now = () => ({ first: first.isOpen(), second: second.isOpen(), shown: !form.hidden });

  first.close();
  const kept = now();
  second.close();

  assert.deepEqual({ kept, then: now() }, { kept: { first: false, second: true, shown: true }, then: { first: false, second: false, shown: false } });
});

// A menu gives its buttons' place to a form: it has been open all along
test('An element told anew while it is open is one opening', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  const withButtons = page.overlays.open(menu);
  const withForm = page.overlays.open(menu, { closesOn: 'click' });

  withForm.close();

  assert.deepEqual([withButtons.isOpen(), withForm.isOpen(), menu.hidden], [false, false, true]);
});

/** Something asked, its answer on the way. */
function onItsWay() {
  /** @type {(answer: string) => void} */
  let answered = () => undefined;
  /** @type {(error: Error) => void} */
  let brokenOff = () => undefined;
  /** @type {Promise<string>} */
  const answer = new Promise((resolve, reject) => {
    answered = resolve;
    brokenOff = reject;
  });
  return { answer, comes: () => answered('taken'), 'breaks off': () => brokenOff(new Error('no viewer there')) };
}

// A form sends what is typed in it, and may have to tell that it was not taken: until that is known it stays, whatever is
// pressed elsewhere, and what it was opened from with it
for (const [how, told] of /** @type {const} */ ([['comes', 'taken'], ['breaks off', 'no viewer there']])) {
  test(`What waits for an answer is closed by no press outside until that ${how}`, async (t) => {
    const page = emptyPage(t);
    const menu = put('div', { hidden: true });
    const form = put('form', { into: menu, hidden: true });
    const asked = onItsWay();
    page.overlays.open(menu);
    const opening = page.overlays.open(form, { closesOn: 'click' });
    const shown = () => ({ menu: !menu.hidden, form: !form.hidden });

    const kept = opening.keepOpen(asked.answer).catch(({ message }) => message);
    page.press(document.body);
    const meanwhile = shown();
    asked[how]();
    const answer = await kept;
    page.press(document.body);

    assert.deepEqual({ meanwhile, answer, then: shown() }, { meanwhile: { menu: true, form: true }, answer: told, then: { menu: false, form: false } });
  });
}

test('What waits for an answer closes by Escape, but for one pressed in a field outside', (t) => {
  const page = emptyPage(t);
  const form = put('form', { hidden: true });
  const { field, heard } = fieldWithEscape();
  void page.overlays.open(form).keepOpen(onItsWay().answer);

  page.escape(field);
  const inField = { open: !form.hidden, heard: heard.times };
  page.escape(document.body);

  assert.deepEqual({ inField, onPage: !form.hidden }, { inField: { open: true, heard: 1 }, onPage: false });
});

test('What waits for two answers stays until both are there', async (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  const opening = page.overlays.open(menu);
  const [first, second] = [onItsWay(), onItsWay()];
  const kept = [first, second].map(({ answer }) => opening.keepOpen(answer));

  second.comes();
  await kept[1];
  page.press(document.body);
  const afterOne = !menu.hidden;
  first.comes();
  await kept[0];
  page.press(document.body);

  assert.deepEqual({ afterOne, afterBoth: !menu.hidden }, { afterOne: true, afterBoth: false });
});

test('What is closed and opened again waits for nothing asked before', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  void page.overlays.open(menu).keepOpen(onItsWay().answer);

  page.overlays.close(menu);
  page.overlays.open(menu);
  page.press(document.body);

  assert.equal(menu.hidden, true);
});

// A widget in a popup may have something of its own open — an emoji's skin tones — and closes it by Escape itself
test('Escape taken by what is in a popup leaves the popup open', (t) => {
  const page = emptyPage(t);
  const popup = put('div', { hidden: true });
  const widget = put('div', { into: popup });
  widget.addEventListener('keydown', (event) => event.stopPropagation(), { once: true });
  page.overlays.open(popup);

  page.escape(widget);
  const first = !popup.hidden;
  page.escape(widget);

  assert.deepEqual({ first, second: !popup.hidden }, { first: true, second: false });
});

// Closed, an element is as it was before it opened: hidden again, or out of the page; what was in sight all along — a
// toolbar whose menu opened — stays. Its button says by aria-expanded whether it is open
test('An element is shown while it is open and put back as it was, its button telling which', (t) => {
  const page = emptyPage(t);
  const button = put('button');
  const list = put('div', { hidden: true });
  const picture = Object.assign(document.createElement('div'), { hidden: true });
  const toolbar = put('div');
  const now = () => ({ list: !list.hidden, button: button.getAttribute('aria-expanded'), picture: picture.isConnected && !picture.hidden, toolbar: !toolbar.hidden });

  page.overlays.open(list, { opener: button });
  page.overlays.open(picture);
  page.overlays.open(toolbar);
  const opened = now();
  for (const element of [toolbar, picture, list]) page.overlays.close(element);

  assert.deepEqual(
    { opened, closed: now() },
    { opened: { list: true, button: 'true', picture: true, toolbar: true }, closed: { list: false, button: 'false', picture: false, toolbar: true } },
  );
});

// A name's box takes the place of the row it names, and gives it back. In Safari the row's button has no focus as it is
// pressed: the focus goes to it all the same
test('What opens in the place of another element gives the place back as it closes', (t) => {
  const page = emptyPage(t);
  const list = put('div');
  const [before, row, after] = [put('a', { into: list }), put('button', { into: list }), put('a', { into: list })];
  const box = document.createElement('input');

  page.overlays.open(box, { insteadOf: row });
  box.focus();
  const opened = [...list.children];
  page.escape();

  assert.deepEqual({ opened, closed: [...list.children], focus: document.activeElement === row }, { opened: [before, box, after], closed: [before, row, after], focus: true });
});

// A click may close a name on its way to what it is for, and the name's list be drawn anew: the row clicked, or the button,
// is gone from the page as it hears of the click. What it opens would come out where no one looks for it, and take the next
// Escape
test('What is opened from a button or a row gone from the page does not open, and who opened it is told', (t) => {
  const page = emptyPage(t);
  const [button, row] = [put('button'), put('div')];
  button.remove();
  row.remove();
  const [list, box] = [document.createElement('div'), document.createElement('input')];
  /** @type {string[]} */
  const told = [];

  const openings = [
    page.overlays.open(list, { opener: button, onClose: (by) => told.push(`list by ${by}`) }),
    page.overlays.open(box, { insteadOf: row, onClose: (by) => told.push(`box by ${by}`) }),
  ];
  for (const opening of openings) opening.close();
  page.escape(document.body);

  assert.deepEqual(
    { open: openings.map((one) => one.isOpen()), inPage: [list, box].map((one) => one.isConnected), told, agentStopped: page.agentStopped() },
    { open: [false, false], inPage: [false, false], told: ['list by press', 'box by press'], agentStopped: 1 },
  );
});

// The one who opened it is told once it is closed, and by whom: a form drops what was typed on Escape and keeps it on a
// press outside. What was opened from it closes first
test('Who opened it is told by whom it was closed, what was opened from it closing first', (t) => {
  const page = emptyPage(t);
  /** @type {string[]} */
  const told = [];
  const form = put('form', { hidden: true });
  const folder = put('button', { into: form });
  const folders = put('div', { hidden: true });
  const feed = put('main');
  const open = () => {
    page.overlays.open(form, { onClose: (by) => told.push(`form by ${by}`) });
    page.overlays.open(folders, { opener: folder, onClose: (by) => told.push(`folders by ${by}`) });
  };

  open();
  page.escape(folders);
  page.overlays.open(folders, { opener: folder, onClose: (by) => told.push(`folders by ${by}`) });
  page.press(feed);
  open();
  page.overlays.close(form);
  page.overlays.close(form);

  assert.deepEqual(told, ['folders by escape', 'folders by press', 'form by press', 'folders by view', 'form by view']);
});

// "Close this tab?" is asked of one tab. With the page gone to another, by its reader or by itself, it would stand there over
// the wrong one; the form of a new workspace is as good there. A tab may go on in another session: a name being typed for it is
// typed on
test('What belongs to a session or a tab goes as the page shows another, what belongs to none stays', (t) => {
  const page = emptyPage(t);
  /** @type {string[]} */
  const told = [];
  /** @param {string} name @param {{ of?: string, into?: HTMLElement }} how */
  const open = (name, { of, into }) => {
    const element = put('div', { hidden: true, ...(into && { into }) });
    page.overlays.open(element, { of, onClose: (by) => told.push(`${name} by ${by}`) });
    return element;
  };
  open('rewind', { of: 's1' });
  open('question', { into: open('menu', { of: 'w1:t1' }) });
  open('form', {});
  const closedAt = (/** @type {readonly (string | undefined)[]} */ shown) => {
    page.overlays.pageShows(shown);
    return told.splice(0);
  };

  assert.deepEqual([closedAt(['s1', 'w1:t1']), closedAt(['s2', 'w1:t1']), closedAt(['s3', undefined])], [[], ['rewind by page'], ['question by page', 'menu by page']]);
});

// A form may be over as the box opened from it closes: closed by it, the form is closed once, and what is open beside it is
// open still
test('A form closed by what was opened from it is closed once', (t) => {
  const page = emptyPage(t);
  const desks = put('div', { hidden: true });
  const form = put('form', { hidden: true });
  const folder = put('div', { hidden: true, into: form });
  let told = 0;
  page.overlays.open(desks, { closesOn: 'escape' });
  page.overlays.open(form, { onClose: () => void (told += 1) });
  page.overlays.open(folder, { onClose: () => page.overlays.close(form) });

  page.overlays.close(form);
  const kept = !desks.hidden;
  page.escape(document.body);

  assert.deepEqual({ told, kept, escaped: !desks.hidden, agentStopped: page.agentStopped() }, { told: 1, kept: true, escaped: false, agentStopped: 0 });
});

/** A page with a field, a button that opens a list and the list with an item in it. @param {import('node:test').TestContext} t */
function pageWithList(t) {
  const page = emptyPage(t);
  const field = put('input');
  const button = put('button');
  const list = put('div', { hidden: true });
  const item = put('button', { into: list });
  return { page, field, button, list, item };
}

// The focus goes back where it came from once the list it went into closes — by Escape, by an item picked — but not at a
// press outside, which takes the focus where it lands
test('The focus goes back where it came from, except at a press outside', (t) => {
  const { page, field, button, list, item } = pageWithList(t);
  const closing = {
    escape: () => void page.escape(),
    view: () => page.overlays.close(list),
    press: () => pointerDown(document.body),
  };
  /** @param {() => void} close */
  const focusAfter = (close) => {
    field.focus();
    page.overlays.open(list, { opener: button });
    item.focus();
    close();
    return document.activeElement === field;
  };

  assert.deepEqual({ escape: focusAfter(closing.escape), view: focusAfter(closing.view), press: focusAfter(closing.press) }, { escape: true, view: true, press: false });
});

// Safari gives a pressed button no focus: nothing had it as the list opened, nor has it as an item of the list is pressed,
// and the button gets it — where it is: the page may have been scrolled away from it, and does not go back
test('The focus goes to the button where nothing had it before, the page as it is scrolled', (t) => {
  const { page, button, list, item } = pageWithList(t);
  page.press(button, { takesFocus: false });
  /** @type {(FocusOptions | undefined)[]} */
  const focused = [];
  const focus = button.focus.bind(button);
  button.focus = (how) => {
    focused.push(how);
    focus(how);
  };

  page.overlays.open(list, { opener: button });
  page.press(item, { takesFocus: false });
  page.overlays.close(list);

  assert.deepEqual({ focused, has: document.activeElement === button }, { focused: [{ preventScroll: true }], has: true });
});

// An icon picked from a tab's menu, by a press that takes the focus nowhere. The menu's item is off while the icon is on its way,
// and gets no focus back; the press was the menu's too, whose button gets it
test('A press in what was opened from a menu is one in the menu for the focus as well', (t) => {
  const { page, button, list, item } = pageWithList(t);
  const picker = put('div', { hidden: true });
  page.overlays.open(list, { opener: button });
  page.overlays.open(picker, { opener: item });

  page.press(picker, { takesFocus: false });
  item.disabled = true;
  page.overlays.close(list);

  assert.equal(document.activeElement, button);
});

// A new tab's form with its folder's box open, and its icons, opened with the cursor in that box: each gives the focus back to
// where it took it from, and in the end the form's button has it
test('What was opened from a form closes with it, the one opened last first, the focus back at the form\'s button', (t) => {
  const { page, button, list: form, item: folderButton } = pageWithList(t);
  const folder = put('div', { hidden: true });
  const box = put('input', { into: folder });
  const icons = put('div', { hidden: true });
  const icon = put('button', { into: icons });
  button.focus();
  page.overlays.open(form, { opener: button });
  folderButton.focus();
  page.overlays.open(folder, { opener: folderButton });
  box.focus();
  page.overlays.open(icons, { opener: put('button', { into: form }) });
  icon.focus();

  page.overlays.close(form);

  assert.equal(document.activeElement, button);
});

// A list left open beside the feed is closed later, by the news that made it out of date or by Escape. Its user reads the feed
// by then, and scrolls it by the keys: the focus is on nothing, and is not taken to the list's button
test('The focus is not taken back from one who has pressed elsewhere since', (t) => {
  const { page, button, list, item } = pageWithList(t);
  const feed = put('main');
  /** @param {() => void} close */
  const focusAfter = (close) => {
    button.focus();
    page.overlays.open(list, { opener: button, closesOn: 'escape' });
    item.focus();
    page.press(feed);
    close();
    return { open: !list.hidden, focus: document.activeElement === document.body ? 'nothing' : 'something' };
  };

  const left = { open: false, focus: 'nothing' };
  assert.deepEqual([focusAfter(() => page.overlays.close(list)), focusAfter(() => void page.escape())], [left, left]);
});

// A view may draw itself anew as it closes what it opened: the button that had the focus is gone, and the one drawn in its
// place gets it
test('The focus goes to the button as it is drawn anew', (t) => {
  const { page, button, list, item } = pageWithList(t);
  const anew = document.createElement('button');
  button.focus();
  page.overlays.open(list, { opener: button, onClose: () => button.replaceWith(anew), openerAnew: () => anew });
  item.focus();

  page.escape();

  assert.equal(document.activeElement, anew);
});

// Whoever opened it may want the focus elsewhere — a folder's box left by Escape goes back to the tab's name — and what
// took the focus meanwhile keeps it
test('The focus stays where it went meanwhile, or where who opened it puts it', (t) => {
  const { page, field, button, list, item } = pageWithList(t);
  button.focus();
  page.overlays.open(list, { opener: button, onClose: () => field.focus() });
  item.focus();
  page.escape();
  const put = document.activeElement === field;

  button.focus();
  page.overlays.open(list, { opener: button });
  field.focus();
  page.overlays.close(list);

  assert.deepEqual({ put, meanwhile: document.activeElement === field }, { put: true, meanwhile: true });
});

// A path half typed over the pins, scrolled away as the feed is read on; a question in a panel put away, a list in a drawer
// slid off the screen: its user sees nothing to close, and Escape is the page's at once. So it is with the focus on the
// button left behind: the desks go out of sight under it by the wheel alone
test('What is open out of sight leaves Escape to the page', (t) => {
  const page = emptyPage(t);
  const button = put('button');
  const form = put('div', { hidden: true });
  page.overlays.open(form, { opener: button, closesOn: 'escape' });
  const after = (/** @type {Element} */ focused) => {
    page.escape(focused);
    return { form: !form.hidden, agentStopped: page.agentStopped() };
  };

  page.goesOutOfSight(form);
  const away = [after(document.body), after(button)];
  page.comesIntoSight(form);

  assert.deepEqual({ away, back: after(button) }, { away: [{ form: true, agentStopped: 1 }, { form: true, agentStopped: 2 }], back: { form: false, agentStopped: 2 } });
});

// The list a name is typed in may be scrolled under it, the cursor still in the name: Escape is the name's
test('Escape pressed in what is open closes it, in sight or not', (t) => {
  const page = emptyPage(t);
  const name = put('input', { hidden: true });
  page.overlays.open(name, { closesOn: 'click' });
  name.focus();

  page.goesOutOfSight(name);
  page.escape();

  assert.deepEqual({ name: !name.hidden, agentStopped: page.agentStopped() }, { name: false, agentStopped: 0 });
});

// What is gone from the page is out of sight before the browser has told so
test('What is open in a row gone from the page leaves Escape to the page', (t) => {
  const page = emptyPage(t);
  const row = put('div');
  page.overlays.open(put('div', { hidden: true, into: row }));

  row.remove();
  page.escape(document.body);

  assert.equal(page.agentStopped(), 1);
});

// A note in the side panel gives way to a file and is come back to: a form left open in it is open still, whatever was
// opened, closed or pressed on the page meanwhile
test('What is open in a view taken out of the page is open still as the view comes back', (t) => {
  const page = emptyPage(t);
  const note = put('section');
  const form = put('div', { hidden: true, into: note });
  const menu = put('div', { hidden: true });
  page.overlays.open(form, { closesOn: 'escape' });

  note.remove();
  page.overlays.open(menu);
  for (let press = 0; press < 2; press++) page.escape(document.body);
  page.press(document.body);
  const away = { form: !form.hidden, menu: !menu.hidden, agentStopped: page.agentStopped() };
  document.body.append(note);
  page.escape(document.body);

  assert.deepEqual({ away, back: { form: !form.hidden, agentStopped: page.agentStopped() } }, { away: { form: true, menu: false, agentStopped: 1 }, back: { form: false, agentStopped: 1 } });
});

// Its user goes from session to session with the desks left open beside each: a session let go of, a long conversation in it,
// is not to be held by what was open there, or by the key pressed there last
test('A view let go of takes along what was open in it', async (t) => {
  const page = emptyPage(t);
  /** @type {WeakRef<object>[]} */
  const sessions = [];
  const leaveOneWithDesksOpen = () => {
    const session = { feed: 'a long one' };
    const outline = put('aside');
    page.overlays.open(put('div', { hidden: true, into: outline }), { closesOn: 'escape', onClose: () => void session.feed });
    put('textarea', { into: outline }).dispatchEvent(new window.KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    sessions.push(new WeakRef(session));
    outline.remove();
  };
  for (let session = 0; session < 5; session++) leaveOneWithDesksOpen();
  // jsdom itself holds what an event came to last: the key is let go of elsewhere
  document.body.dispatchEvent(new window.KeyboardEvent('keyup', { key: 'a', bubbles: true }));

  assert.equal(await stillHeld(sessions), 0);
});

// A row drawn anew takes along what was open in it, and who opened it is not told of it at a press later: a list drawn anew
// under a press would lose it
test('What its view drew anew is not closed by a press later', (t) => {
  const page = emptyPage(t);
  const [withMenu, withName] = [put('div'), put('div')];
  let told = 0;
  const onClose = () => void (told += 1);
  page.overlays.open(withMenu, { onClose });
  page.overlays.open(withName, { closesOn: 'click', onClose });

  withMenu.remove();
  withName.remove();
  page.press(document.body);

  assert.equal(told, 0);
});

// However long the note is out of the page, and whatever is opened and dropped meanwhile, the form in it closes as ever
test('What is open in a view out of the page closes once the view is back, however much was open meanwhile', (t) => {
  const page = emptyPage(t);
  const note = put('section');
  const button = put('button', { into: note });
  const form = put('div', { hidden: true, into: note });
  page.overlays.open(form, { opener: button, closesOn: 'escape' });
  note.remove();
  for (let row = 0; row < 100; row++) {
    const menu = put('div');
    page.overlays.open(menu);
    menu.remove();
  }

  document.body.append(note);
  page.overlays.close(form);
  const closed = { form: !form.hidden, told: button.getAttribute('aria-expanded') };
  page.overlays.open(form, { opener: button, closesOn: 'escape' });
  page.escape(document.body);

  assert.deepEqual({ closed, escaped: !form.hidden, agentStopped: page.agentStopped() }, { closed: { form: false, told: 'false' }, escaped: false, agentStopped: 0 });
});

// The code editor closes its list of completions by Escape itself, and says so by keeping the key from the browser: the
// page, which would put the editor's panel away, has nothing to do
test('An Escape an editor took for a list of its own is not the page\'s', (t) => {
  const page = emptyPage(t);
  const editor = put('div');
  editor.addEventListener('keydown', (event) => event.preventDefault(), { once: true });

  page.escape(editor);
  const listClosed = page.agentStopped();
  page.escape(editor);

  assert.deepEqual([listClosed, page.agentStopped()], [0, 1]);
});

// The browser closes a dialog of its own by Escape itself, after the page heard the key: the page has nothing to do, and
// the key is left to the browser
test('Escape in the browser\'s own dialog is left to the browser', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  page.overlays.open(menu);
  const dialog = put('dialog');
  const opening = page.overlays.open(dialog, { closesOn: 'shade' });

  const escape = page.escape(dialog);
  const during = { agentStopped: page.agentStopped(), prevented: escape.defaultPrevented, menu: !menu.hidden };
  opening.close();
  page.escape(document.body);

  assert.deepEqual(
    { during, after: { agentStopped: page.agentStopped(), menu: !menu.hidden } },
    { during: { agentStopped: 0, prevented: false, menu: true }, after: { agentStopped: 0, menu: false } },
  );
});

// An answer may hold a dialog in its text: that one is no more than text
test('A dialog in the conversation\'s text leaves Escape to the page', (t) => {
  const page = emptyPage(t);
  put('dialog').open = true;

  page.escape(document.body);

  assert.equal(page.agentStopped(), 1);
});

/** The browser has said by now that a dialog was closed. */
const saidByBrowser = () => new Promise((resolve) => setTimeout(resolve));

test('A dialog opens over all the page as the browser has it, and closes as anything open', async (t) => {
  const page = emptyPage(t);
  const button = put('button');
  const dialog = document.createElement('dialog');
  const yes = put('button', { into: dialog });
  /** @type {string[]} */
  const told = [];
  const now = () => ({ isModal: dialog.matches(':modal'), inPage: dialog.isConnected, cursor: document.activeElement === yes ? 'yes' : document.activeElement === button && 'button' });
  button.focus();

  const opening = page.overlays.open(dialog, { closesOn: 'escape', onClose: (by) => told.push(by) });
  const opened = now();
  opening.close();
  await saidByBrowser();

  assert.deepEqual({ opened, closed: now(), told }, { opened: { isModal: true, inPage: true, cursor: 'yes' }, closed: { isModal: false, inPage: false, cursor: 'button' }, told: ['view'] });
});

// Escape, or a phone's Back, is for the browser's own dialog, and closed by it, it is over
test('A dialog that the browser closes by itself is closed for who opened it', async (t) => {
  const page = emptyPage(t);
  const dialog = document.createElement('dialog');
  /** @type {string[]} */
  const told = [];
  const opening = page.overlays.open(dialog, { closesOn: 'escape', onClose: (by) => told.push(by) });

  const isLeftToBrowser = !page.escape(dialog).defaultPrevented;
  dialog.close();
  await saidByBrowser();

  assert.deepEqual([isLeftToBrowser, told, opening.isOpen(), dialog.isConnected, page.agentStopped()], [true, ['escape'], false, false, 0]);
});

test('A dialog opened again at once is not over by what the browser says of the first time', async (t) => {
  const page = emptyPage(t);
  const dialog = document.createElement('dialog');
  page.overlays.open(dialog).close();
  const second = page.overlays.open(dialog);

  await saidByBrowser();
  const kept = [second.isOpen(), dialog.open];
  dialog.close();
  await saidByBrowser();

  assert.deepEqual([kept, second.isOpen()], [[true, true], false]);
});

// A view drawn anew while its menu is open tells of the menu's new button: opened again, the menu stays where it is in the
// order, and the focus goes back where it first came from
test('An element opened again while it is open takes what it is told anew', (t) => {
  const page = emptyPage(t);
  const field = put('input');
  const [button, buttonAnew] = [put('button'), put('button')];
  const menu = put('div', { hidden: true });
  const item = put('button', { into: menu });
  const list = put('div', { hidden: true });
  /** @type {string[]} */
  const told = [];
  const shown = () => ({ menu: !menu.hidden, list: !list.hidden });
  field.focus();
  page.overlays.open(menu, { opener: button, onClose: () => told.push('first') });
  page.overlays.open(list, { opener: item });
  item.focus();

  page.overlays.open(menu, { opener: buttonAnew, onClose: () => told.push('anew') });
  const expanded = [button, buttonAnew].map((one) => one.getAttribute('aria-expanded'));
  page.escape();
  const escaped = shown();
  pointerDown(buttonAnew);
  const pressed = shown();
  page.escape();

  assert.deepEqual(
    { expanded, escaped, pressed, escapedAgain: shown(), told, focus: document.activeElement === field },
    { expanded: ['false', 'true'], escaped: { menu: true, list: false }, pressed: { menu: true, list: false }, escapedAgain: { menu: false, list: false }, told: ['anew'], focus: true },
  );
});

// Put in its place as it opens, it is put there again as the page scrolls under it, the window changes or its view tells
// of it anew — not as it scrolls itself, a long list, nor once it is closed
test('An element is put in its place as it opens and as the page moves', (t) => {
  const page = emptyPage(t);
  const feed = put('main');
  const list = put('div', { hidden: true });
  let placed = 0;
  const place = (/** @type {HTMLElement} */ element) => {
    if (element === list && !list.hidden) placed += 1;
  };
  /** How many times it was put in its place by an act. @param {() => void} act */
  const placedBy = (act) => {
    placed = 0;
    act();
    return placed;
  };
  const scroll = (/** @type {Element} */ element) => element.dispatchEvent(new window.Event('scroll'));
  const resize = () => window.dispatchEvent(new window.Event('resize'));

  assert.deepEqual(
    {
      opened: placedBy(() => page.overlays.open(list, { place })),
      openedAnew: placedBy(() => page.overlays.open(list, { place })),
      feedScrolled: placedBy(() => scroll(feed)),
      windowChanged: placedBy(resize),
      scrolledItself: placedBy(() => scroll(list)),
      closed: placedBy(() => {
        page.overlays.close(list);
        resize();
      }),
    },
    { opened: 1, openedAnew: 1, feedScrolled: 1, windowChanged: 1, scrolledItself: 0, closed: 0 },
  );
});

// A question asked in a menu makes it wider: the menu is put in its place again, or it would go past the screen's edge
test('What is open is put in its place again as something opens in it', (t) => {
  const page = emptyPage(t);
  const menu = put('div', { hidden: true });
  /** @type {number[]} */
  const placedWith = [];
  page.overlays.open(menu, { place: (element) => void placedWith.push(element.childElementCount) });
  const question = put('div', { into: menu });

  page.overlays.open(question, { closesOn: 'escape' });

  assert.deepEqual(placedWith, [0, 1]);
});

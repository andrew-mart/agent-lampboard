import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// the icons are drawn as their module loads: the DOM is set up first
Object.assign(globalThis, { window, document: window.document });
const { createPinButton } = await import('../public/view/pin-button.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);

const spec = 'D:\\dev\\shop\\docs\\spec.md';

// The 📌 over a file pins it beside the open session — to its project or to it alone, as chosen once pressed — and,
// pressed while the file is pinned, unpins it; there is none over no file, or while no session is open
test('pinButton_Should_PinFileWhereChosen_UnpinItWhenPinned_AndBeThereOnlyWithSessionOpen', () => {
  /** @type {readonly import('../public/model/pins.js').PinScope[] | undefined} */
  let scopes = [];
  /** @type {string[][]} */
  const asked = [];
  const pin = createPinButton({
    scopesOf: () => scopes,
    pin: async (path, scope) => {
      asked.push(['pin', path, scope]);
      return 'pinned';
    },
    unpin: (path) => void asked.push(['unpin', path]),
  }, page.overlays);
  window.document.body.replaceChildren(pin.element);
  const button = () => pin.element.querySelector('.panel-pin');
  const choice = () => pin.element.querySelector('.panel-pin-choice');
  const press = (/** @type {string} */ selector) => pin.element.querySelector(selector)?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  pin.show(undefined);
  const overNoFile = pin.element.hidden;
  pin.show(spec);
  const unpinned = { shown: !pin.element.hidden, pressed: button()?.getAttribute('aria-pressed') };
  press('.panel-pin');
  const choosing = choice()?.hasAttribute('hidden') === false;
  press('.panel-pin-to-folder');
  const chosen = choice()?.hasAttribute('hidden');
  scopes = ['folder'];
  pin.refresh();
  const pressed = button()?.getAttribute('aria-pressed');
  press('.panel-pin');
  scopes = undefined;
  pin.refresh();

  assert.deepEqual(
    { overNoFile, unpinned, choosing, chosen, pressed, asked, noSession: pin.element.hidden },
    {
      overNoFile: true,
      unpinned: { shown: true, pressed: 'false' },
      choosing: true,
      chosen: true,
      pressed: 'true',
      asked: [
        ['pin', spec, 'folder'],
        ['unpin', spec],
      ],
      noSession: true,
    },
  );
});

// On a phone the panel head's buttons scroll sideways, and a row that scrolls cuts off whatever hangs below it: the choice
// is placed on the screen instead, by the 📌, and goes along as the row scrolls — hung leftward from it, or rightward at
// the screen's left edge, where only the ends of its words would show
test('The choice of where to pin stands at the pin on the screen, wherever its row is scrolled', () => {
  const pin = createPinButton({ scopesOf: () => [], pin: async () => 'pinned', unpin: () => undefined }, page.overlays);
  window.document.body.replaceChildren(pin.element);
  const button = pin.element.querySelector('.panel-pin');
  const choice = pin.element.querySelector('.panel-pin-choice');
  assert.ok(button instanceof window.HTMLElement && choice instanceof window.HTMLElement);
  let pinAt = 200;
  button.getBoundingClientRect = () => new window.DOMRect(pinAt, 100, 32, 32);
  choice.getBoundingClientRect = () => new window.DOMRect(0, 0, 112, 71);
  const at = () => [choice.style.left, choice.style.top];
  pin.show(spec);

  page.press(button);
  const leftward = at();
  pinAt = 17;
  pin.element.dispatchEvent(new window.Event('scroll'));

  assert.deepEqual({ leftward, scrolled: at() }, { leftward: ['120px', '136px'], scrolled: ['17px', '136px'] });
});

// Escape closes the choice, or the word of why a file was not pinned, and the file stays open in the panel: the page, which
// would close the panel, has nothing to do. So does a press outside, or the 📌 again
test('Escape closes what is under the pin and leaves the panel open', async () => {
  const pin = createPinButton({ scopesOf: () => [], pin: async () => 'failed', unpin: () => undefined }, page.overlays);
  window.document.body.replaceChildren(pin.element);
  const button = pin.element.querySelector('.panel-pin');
  const under = () => [...pin.element.querySelectorAll('.panel-pin-choice')].filter((one) => one instanceof window.HTMLElement && !one.hidden).map((one) => one.textContent);
  pin.show(spec);

  page.press(button);
  const choice = under();
  page.escape();
  const escaped = under();
  page.press(button);
  page.press(button);
  const pressedAgain = under();
  page.press(button);
  page.press(pin.element.querySelector('.panel-pin-to-folder'));
  await new Promise((done) => setTimeout(done, 0));
  const refused = under();
  page.escape(window.document.body);
  const refusalEscaped = under();
  page.press(button);
  page.press(window.document.body);

  assert.deepEqual(
    { choice, escaped, pressedAgain, refused, refusalEscaped, pressedOutside: under(), pageHadToAct: page.agentStopped() },
    { choice: ['To the deskTo this session'], escaped: [], pressedAgain: [], refused: ['The viewer did not pin it.'], refusalEscaped: [], pressedOutside: [], pageHadToAct: 0 },
  );
});

// The file is pinned from another window meanwhile: there is nothing to choose any more, and a choice would pin it twice
test('The choice of where to pin a file goes as the file is pinned elsewhere', () => {
  /** @type {readonly import('../public/model/pins.js').PinScope[]} */
  let scopes = [];
  const pin = createPinButton({ scopesOf: () => scopes, pin: async () => 'pinned', unpin: () => undefined }, page.overlays);
  window.document.body.replaceChildren(pin.element);
  pin.show(spec);
  page.press(pin.element.querySelector('.panel-pin'));
  const isOpen = () => pin.element.querySelector('.panel-pin-choice')?.closest('[hidden]') === null;
  const opened = isOpen();

  scopes = ['folder'];
  pin.refresh();

  assert.deepEqual([opened, isOpen()], [true, false]);
});

// A pin the viewer refuses — no file at the path any more, or for some other reason — says why by the 📌; one made says nothing
test('pinButton_Should_SayWhyFileWasNotPinned', async () => {
  /** @type {import('../public/view/pins-store.js').PinOutcome} */
  let outcome = 'not-found';
  const pin = createPinButton({ scopesOf: () => [], pin: async () => outcome, unpin: () => undefined }, page.overlays);
  window.document.body.replaceChildren(pin.element);
  const press = (/** @type {string} */ selector) => pin.element.querySelector(selector)?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const told = () => {
    const status = pin.element.querySelector('[role="status"]');
    return status instanceof window.HTMLElement && !status.hidden ? status.textContent : '';
  };
  const pinned = async () => {
    press('.panel-pin');
    press('.panel-pin-to-folder');
    await new Promise((done) => setTimeout(done, 0));
    return told();
  };
  pin.show(spec);

  const refused = await pinned();
  outcome = 'failed';
  const unexplained = await pinned();
  outcome = 'pinned';
  const made = await pinned();

  assert.deepEqual({ refused, unexplained, made }, { refused: 'Nothing there: no file or folder.', unexplained: 'The viewer did not pin it.', made: '' });
});

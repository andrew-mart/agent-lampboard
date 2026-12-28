// Who reads a page under test (page.js): what a person does with it — presses, types, swipes — and what they see on it.
// Things on the page are known by the names they show.

/**
 * What a browser does not show: put away by its attribute, a dialog not open — or, by the page's styles, which jsdom does not
 * apply, a session's feed kept out of sight, and a document under what lies over it in the side panel.
 */
const unseen = '[hidden], dialog:not([open]), .parked, .file-panel:not(.paired) .panel-main.under';
/** What a session is shown in, and a terminal. */
const partsOfPage = { feed: '.scroller', box: '.composer-input', outline: '.outline', terminal: '.terminal-pane' };
/** What can be pressed. */
const pressable = 'a, button, label, input, textarea, summary, [contenteditable="true"], [role="button"], [role="option"], [role="separator"], .cm-lp-table td';

/**
 * @param {{
 *   window: () => import('jsdom').DOMWindow,
 *   device: import('./browser.js').Device,
 *   settled: () => Promise<void>,
 *   passes: (ms: number) => Promise<void>,
 * }} page — window: the page's now; settled: once the page has done with what was done to it; passes: time going by
 */
export function createReader({ window: windowNow, device, settled, passes }) {
  /** What the page shows at a selector, in order. @param {string} selector */
  const shown = (selector) => [...windowNow().document.querySelectorAll(selector)].filter((element) => element.closest(unseen) === null);
  /** @param {string} selector */
  const texts = (selector) => shown(selector).map(textOf);
  const root = () => windowNow().document.documentElement;

  const pointerType = device === 'computer' || device === 'Mac' ? 'mouse' : 'touch';
  /**
   * A mouse — on a phone a finger — put down, moved or lifted.
   * @param {string} type @param {EventTarget} target @param {number} [at] - so far across the screen, and as far down
   */
  const pointer = (type, target, at = 0) => {
    const { PointerEvent } = windowNow();
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType, clientX: at, clientY: at }));
  };
  /** The cursor goes where a mouse is put down: into what takes it, or out of where it was. @param {HTMLElement} element */
  const takeCursor = (element) => {
    const { document, HTMLElement } = windowNow();
    const before = document.activeElement;
    element.focus();
    if (document.activeElement === before && before !== element && before instanceof HTMLElement) before.blur();
  };
  /** @param {Element} element */
  const press = async (element) => {
    const { HTMLElement, MouseEvent } = windowNow();
    pointer('pointerdown', element);
    // a page keeps the cursor where it is by having the mouse down for its own
    const isLeft = element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    if (isLeft && element instanceof HTMLElement) takeCursor(element);
    pointer('pointerup', element);
    if (element instanceof HTMLElement) element.click();
    await settled();
  };
  /**
   * What is named so and can be pressed: a button, a link, a field — by the words on it, or its name on hover. In a row with
   * buttons of its own a button's name is the button's.
   * @param {string} name @param {{ in?: string, of?: string }} [where] - as for press
   */
  const pressableNamed = (name, { in: holder = 'body', of: message } = {}) => {
    /** @param {Element} element */
    const isOfMessage = (element) => message === undefined || messageOf(element) === message;
    const found = shown(pressable).filter((element) => namesOf(element).includes(name) && element.closest(holder) !== null && isOfMessage(element));
    const innermost = found.filter((element) => !found.some((other) => other !== element && element.contains(other)));
    const [only] = innermost;
    if (only === undefined || innermost.length > 1) throw new Error(`${innermost.length} things to press are named "${name}"`);
    return only;
  };
  /**
   * One of things in a row or a column dragged by the mouse and let go: past another of them, or on what takes it
   * elsewhere. jsdom lays nothing out: they stand a hundred pixels apart, both across and down.
   * @param {readonly Element[]} things @param {string} name — the one dragged @param {Element | undefined} target
   */
  const drag = async (things, name, target) => {
    const { document, DOMRect } = windowNow();
    const thing = named(things, name);
    if (thing === undefined || target === undefined) throw new Error(`No "${name}" to drag, or nowhere to let it go`);
    things.forEach((one, at) => Object.assign(one, { getBoundingClientRect: () => new DOMRect(100 * at, 100 * at, 100, 100) }));
    document.elementFromPoint = () => target;
    const [start, end] = [100 * things.indexOf(thing) + 50, 100 * things.indexOf(target) + 99];
    pointer('pointerdown', thing, start);
    pointer('pointermove', thing, start + 10);
    pointer('pointermove', thing, end);
    pointer('pointerup', thing, end);
    await settled();
  };
  /**
   * A finger drawn over the screen and lifted: what it moves is drawn under it before, and slides the rest of the way after.
   * @param {Element} target @param {readonly [x: number, y: number]} from @param {readonly [x: number, y: number]} to
   * @param {() => Promise<void>} [meanwhile] - what comes to pass before the finger is lifted
   */
  const stroke = async (target, from, to, meanwhile) => {
    const { Event } = windowNow();
    /** @param {string} type @param {readonly [x: number, y: number]} [at] - none: lifted, the finger is on the screen no more */
    const touch = (type, at) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: at === undefined ? [] : [{ identifier: 0, clientX: at[0], clientY: at[1] }] });
      target.dispatchEvent(event);
    };
    touch('touchstart', from);
    touch('touchmove', to);
    await settled();
    await meanwhile?.();
    touch('touchend');
    await passes(300);
  };

  return {
    /**
     * What is named so pressed.
     * @param {string} name @param {{ in?: string, of?: string }} [where] - for a name many have; in: the selector of what
     *   holds it; of: the message of the feed it belongs to
     */
    async press(name, where) {
      await press(pressableNamed(name, where));
    },
    /** The cursor taken to a button by the Tab key. @param {string} name */
    tabTo(name) {
      const button = pressableNamed(name);
      if (button instanceof windowNow().HTMLElement) takeCursor(button);
    },
    /** A link in what is written on, a note say, opened: pressed with Ctrl held. @param {string} words @param {{ in: string }} where */
    async follow(words, { in: holder }) {
      const { MouseEvent } = windowNow();
      const link = shown(`${holder} :is([data-href], [data-path])`).find((one) => textOf(one) === words);
      if (link === undefined) throw new Error(`No link "${words}" to follow`);
      link.dispatchEvent(new MouseEvent('mousedown', { ctrlKey: true, bubbles: true, cancelable: true }));
      await settled();
    },
    /** The first picture in the feed pressed. */
    async pressPicture() {
      const [picture] = shown('.scroller img');
      if (picture === undefined) throw new Error('The feed has no picture');
      await press(picture);
    },
    /** One of the choices of a list that drops down, by the list's name. @param {string} choice @param {{ of: string }} list */
    async choose(choice, { of: name }) {
      const { HTMLSelectElement, Event } = windowNow();
      const list = named(shown('select'), name);
      if (!(list instanceof HTMLSelectElement)) throw new Error(`No list "${name}" to choose "${choice}" from`);
      list.value = choice;
      list.dispatchEvent(new Event('change', { bubbles: true }));
      await settled();
    },
    /** A session chosen in the sidebar's list. @param {{ id: string, title: string | undefined }} session */
    async open({ id, title }) {
      const [row] = shown(`.sidebar :is(.session-item, .herdr-tab)[href="#/${id}"]`);
      if (row === undefined) throw new Error(`The list has no session "${title}"`);
      await press(row);
    },
    /** Words typed where the cursor is, in a field or an editor, in place of what is selected there. @param {string} words */
    async type(words) {
      const { document, HTMLInputElement, HTMLTextAreaElement, Event } = windowNow();
      const field = document.activeElement;
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        field.setRangeText(words, field.selectionStart ?? 0, field.selectionEnd ?? 0, 'end');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (field?.getAttribute('contenteditable') === 'true') {
        // an editor watches its own text for what the browser puts there
        const selected = document.getSelection()?.getRangeAt(0);
        selected?.deleteContents();
        selected?.insertNode(document.createTextNode(words));
        selected?.collapse(false);
      } else throw new Error('The cursor is in no field');
      await settled();
    },
    /**
     * Pictures picked for the prompt's box, as the browser's own dialog for files gives them to the page.
     * @param {readonly string[]} names @param {{ readFor?: number }} [how] - readFor: the browser takes so long to read each, ms
     */
    async attach(names, { readFor = 0 } = {}) {
      const { document, File, Event } = windowNow();
      const input = document.querySelector('.composer input[type="file"]');
      if (input === null) throw new Error('The page shows no prompt box');
      const files = names.map((name) => Object.assign(new File([name], name, { type: 'image/png' }), { readFor }));
      Object.defineProperty(input, 'files', { configurable: true, value: files });
      input.dispatchEvent(new Event('change'));
      await settled();
    },
    /** The feed scrolled until a message is at its top. @param {string} message */
    async scrollTo(message) {
      const [feed] = shown('.scroller');
      const there = shown('.scroller [data-anchor]').find((one) => textOf(one) === message);
      if (feed === undefined || there === undefined) throw new Error(`The feed has no message "${message}"`);
      feed.scrollTop += there.getBoundingClientRect().top;
      await settled();
    },
    /**
     * A message of the feed selected and copied with Ctrl+C, or with Shift held too.
     * @param {string} message @param {{ withShift?: boolean }} [how]
     * @returns {Promise<string | undefined>} — what the page has copied, none if it left that to the browser: the message as it
     *   shows
     */
    async copy(message, { withShift = false } = {}) {
      const { document, Event, KeyboardEvent } = windowNow();
      const there = shown('.scroller [data-anchor]').find((one) => textOf(one) === message);
      if (there === undefined) throw new Error(`The feed has no message "${message}"`);
      document.getSelection()?.selectAllChildren(there);
      /** @type {Map<string, string>} */
      const copied = new Map();
      // the browser's own copy, which a page may run too
      document.execCommand = () => {
        const event = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), { clipboardData: { setData: (/** @type {string} */ type, /** @type {string} */ words) => copied.set(type, words) } });
        return there.dispatchEvent(event);
      };
      const { held: _, ...pressed } = keyOf(withShift ? 'Ctrl+Shift+C' : 'Ctrl+C');
      if (there.dispatchEvent(new KeyboardEvent('keydown', { ...pressed, bubbles: true, cancelable: true }))) document.execCommand('copy');
      await settled();
      return copied.get('text/plain');
    },
    /** A key pressed and let go of, where the cursor is: "Enter", "F2", "Ctrl+Q". @param {string} name */
    async key(name) {
      const { document, Event, KeyboardEvent, HTMLDialogElement } = windowNow();
      const cursor = document.activeElement ?? document.body;
      const { held, ...pressed } = keyOf(name);
      const isLeft = cursor.dispatchEvent(new KeyboardEvent('keydown', { ...pressed, bubbles: true, cancelable: true }));
      // a key the page leaves to the browser: Escape closes a dialog there, unless the page would not have it
      const dialog = shown('dialog').at(-1);
      if (name === 'Escape' && isLeft && dialog instanceof HTMLDialogElement && dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
      // let go of where the cursor is by then
      const now = document.activeElement ?? document.body;
      for (const key of [pressed.key, ...held]) now.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
      await settled();
    },
    /** Enter as an input method takes it, to end the word being composed: the page hears of the key, too. */
    async endWord() {
      const { document, KeyboardEvent } = windowNow();
      const cursor = document.activeElement ?? document.body;
      cursor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }));
      await settled();
    },
    /**
     * A key held down a moment too long: the browser presses it again, where the cursor is by then.
     * @param {string} name @param {{ meanwhile?: () => Promise<void> }} [how] - meanwhile: what comes to pass before that
     */
    async holdKey(name, { meanwhile = settled } = {}) {
      const { document, KeyboardEvent } = windowNow();
      const { held: _, ...pressed } = keyOf(name);
      for (const repeat of [false, true, true]) {
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { ...pressed, repeat, bubbles: true, cancelable: true }));
        await (repeat ? settled : meanwhile)();
      }
    },
    /**
     * A tab of the bar dragged past another of them, or onto a workspace in the sidebar.
     * @param {string} name @param {{ after: string } | { ontoWorkspace: string }} to
     */
    async dragTab(name, to) {
      const tabs = shown('.herdr-chip');
      await drag(tabs, name, 'after' in to ? named(tabs, to.after) : named(shown('.herdr-workspace'), to.ontoWorkspace));
    },
    /** A workspace in the sidebar, or a group of them by its name, dragged past another. @param {string} name @param {{ after: string }} to */
    async dragWorkspace(name, { after }) {
      const rows = shown('.herdr-group, .herdr-workspace');
      await drag(rows, name, named(rows, after));
    },
    /**
     * What the page shows drawn aside by a finger until it goes, or a swipe in from the edge of the screen.
     * @param {'left' | 'right'} way
     * @param {{ from?: 'edge' | 'middle', meanwhile?: () => Promise<void> }} [how] - meanwhile: what comes to pass before the
     *   finger is lifted
     */
    async swipe(way, { from = 'middle', meanwhile } = {}) {
      const { innerWidth } = windowNow();
      const [target] = shown('.feed-column > .scroller > *, .feed-column > .terminal-pane');
      if (target === undefined) throw new Error('The page shows nothing to swipe');
      const inset = from === 'edge' ? 10 : 100;
      const [start, end] = way === 'left' ? [innerWidth - inset, 100] : [inset, innerWidth - 100];
      await stroke(target, [start, 200], [end, 200], meanwhile);
    },
    /** Two fingers drawn over the page. @returns {boolean} — whether the browser is left to zoom it by them */
    pinch() {
      const { document, Event } = windowNow();
      const fingers = [{ clientX: 100, clientY: 200 }, { clientX: 200, clientY: 300 }];
      return document.body.dispatchEvent(Object.assign(new Event('touchmove', { bubbles: true, cancelable: true }), { touches: fingers }));
    },
    /** The side panel, a sheet over a phone's screen, pulled down by its top. */
    async pullDown() {
      const [top] = shown('.panel-top');
      if (top === undefined) throw new Error('No side panel is open');
      await stroke(top, [200, 100], [200, 500]);
    },

    /** The address the page is at within itself: a session's or a terminal's, "" at none. */
    address: () => windowNow().location.hash,
    /** The titles of the sessions in the sidebar: every session, or — herdr's list — those its tabs run. */
    list: () => texts('.sidebar :is(.session-title, .herdr-tab-title)'),
    /** The lamp of a session in herdr's list: working, ready, kept, idle… @param {{ id: string }} session */
    lamp: ({ id }) => shown(`.sidebar .herdr-tab[href="#/${id}"] .herdr-status`)[0]?.getAttribute('data-status'),
    /** The tabs in the bar over what the page shows. */
    tabs: () => texts('.herdr-chip'),
    /** What a tab of the bar, or a workspace of the sidebar, tells on hover. @param {string} name */
    onHover: (name) => named(shown('.herdr-chip, .herdr-workspace'), name)?.getAttribute('title') ?? undefined,
    /** The title over what the page shows. */
    title: () => texts('.session-head > .title').join(),
    /** What stands under the title, each as often as it is there: a feed, a box, an outline — or a terminal. */
    parts: () => Object.entries(partsOfPage).flatMap(([part, selector]) => shown(selector).map(() => part)),
    /** The messages of the session shown, in order: the prompts and the answers. */
    feed: () => texts('.scroller :is(.bubble-text, .md.answer)'),
    /** Those of them wholly in sight. */
    inSight() {
      const [feed] = shown('.scroller');
      const messages = shown('.scroller [data-anchor]').filter((message) => {
        const { top, bottom } = message.getBoundingClientRect();
        return top >= 0 && bottom <= (feed?.clientHeight ?? 0);
      });
      return messages.map(textOf);
    },
    /** The box a prompt is written in: what is in it, and what it says while empty. */
    box() {
      const [box] = shown('.composer-input');
      if (!(box instanceof windowNow().HTMLTextAreaElement)) throw new Error('The page shows no prompt box');
      return { text: box.value, placeholder: box.placeholder };
    },
    /** The name of the field the cursor is in, none while it is in none. */
    cursor: () => windowNow().document.activeElement?.getAttribute('aria-label') ?? undefined,
    /** Which of the two has a phone's screen: the list or the session. */
    view: () => root().dataset.view,
    /** The drawer slid in over a phone's screen — the sessions, the outline — none while none is. */
    drawer: () => root().dataset.drawer,
    /** The texts of whatever else the page shows, at a selector, in order. @param {string} selector */
    texts,
  };
}

/** A key's number in a browser, for those that are no letter. @type {Readonly<Record<string, number>>} */
const keyCodes = { Tab: 9, Enter: 13, Escape: 27, F2: 113 };

/** What a browser tells of a key pressed, by its name with those held: "Ctrl+Q". @param {string} name */
function keyOf(name) {
  const held = name.replaceAll('Ctrl', 'Control').split('+');
  const last = held.pop() ?? '';
  const how = { held, ctrlKey: held.includes('Control'), altKey: held.includes('Alt'), shiftKey: held.includes('Shift') };
  if (last.length === 1) return { ...how, key: last.toLowerCase(), code: `Key${last}`, keyCode: last.toUpperCase().charCodeAt(0) };
  return { ...how, key: last, code: last, keyCode: keyCodes[last] ?? 0 };
}

/**
 * What an element is known by to who reads it — the whole of it, or one of its parts — points at it, or has it read out.
 * @param {Element} element
 */
function namesOf(element) {
  return [element, ...element.querySelectorAll('*')].map(textOf).concat(element.getAttribute('title') ?? [], element.getAttribute('aria-label') ?? []);
}

/** The words of the message of the feed something belongs to, none for what is of no message. @param {Element} element */
function messageOf(element) {
  const message = element.closest('.scroller [data-anchor]');
  return message === null ? undefined : textOf(message);
}

/** The one of some elements known by a name, none of them maybe. @param {readonly Element[]} elements @param {string} name */
function named(elements, name) {
  return elements.find((element) => namesOf(element).includes(name));
}

/** The words on an element, as they are read. @param {Element} element */
function textOf(element) {
  return wordsOn(element).replace(/\s+/g, ' ').trim();
}

/** The words on a part of the page: two elements side by side, nothing written between them, are read apart. @param {Node} part @returns {string} */
function wordsOn(part) {
  if (part.nodeType === part.TEXT_NODE) return part.textContent ?? '';
  let words = '';
  for (const child of part.childNodes) {
    if (child.nodeType === part.ELEMENT_NODE && child.previousSibling?.nodeType === part.ELEMENT_NODE) words += ' ';
    words += wordsOn(child);
  }
  return words;
}

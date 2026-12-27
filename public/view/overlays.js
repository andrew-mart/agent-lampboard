// @ts-check
// What is open over the page — menus, lists, small forms, questions, a picture — and in what order. A view opens an
// element here and says what to do once it is closed; the rest is done here: Escape closes the one opened last and that
// one alone, a press outside closes it, it goes with the session or the tab it belongs to, it is kept in its place, and
// the focus goes back where it came from. The page asks handleEscape before it does anything of its own on Escape: there
// the key stops the agent. And it tells what it shows now (pageShows).

/** @typedef {ReturnType<typeof createOverlays>} Overlays */

/**
 * What closes an element, besides the view that opened it.
 * - press: Escape, or a press outside the moment it lands;
 * - click: Escape, or a press outside once it has come to a click. A form keeps what is typed in it while a scroll
 *   begins outside it, an answer's words are selected or a panel's edge is dragged;
 * - shade: Escape, or a click on the element itself: it covers the page, and what it shows stands in it;
 * - escape: Escape alone. It stays while its user works elsewhere on the page, and a field there keeps its own Escape.
 * @typedef {'press' | 'click' | 'shade' | 'escape'} ClosesOn
 */

/**
 * By whom an element was closed: by Escape, by a press outside, by the view that opened it, or by the page as it went on to
 * another session or tab.
 * @typedef {'escape' | 'press' | 'view' | 'page'} ClosedBy
 */

/**
 * How an element is opened. Told anew while it is open, it takes what it is told and keeps the rest.
 * @typedef {object} Opening
 * @property {HTMLElement} [opener] the button that opened it, told by aria-expanded whether it is open. A press on it is
 *   not one outside: the button closes what it opened itself
 * @property {Element} [insteadOf] what it stands in the place of while it is open
 * @property {string | undefined} [of] the session it belongs to, or the tab of herdr's, by its id: it goes as the page shows
 *   another. What belongs to none stays, wherever the page goes
 * @property {import('./placing.js').Placing} [place] puts it in its place, now and again as the page moves or something
 *   opens in it; an element opened without one stands where the stylesheet has it
 * @property {ClosesOn} [closesOn] a press, unless told
 * @property {(by: ClosedBy) => void} [onClose] called once it is closed, whoever closed it. By a press, what was pressed has
 *   yet to have its click: a view that draws itself anew here would take it away, and nothing would come of the press.
 *   Such a view has the element closed on a click, and draws itself once that click is over
 * @property {() => Element | null | undefined} [openerAnew] the button as it is now, for a view that draws itself anew as
 *   it closes the element: the focus goes to it, what had it before being gone
 */

/**
 * One opening of an element, for who opened it. What was asked for in it may come once the element was closed and opened
 * again, for something else: theirs is over by then, and closing it does nothing.
 * @typedef {object} OpenOverlay
 * @property {() => boolean} isOpen
 * @property {() => void} close closes it, and what was opened from it first
 * @property {<Answer>(asked: Promise<Answer>) => Promise<Answer>} keepOpen keeps it open, whatever is pressed elsewhere, until
 *   what was asked in it is answered: it may have to tell that nothing came of that. Escape closes it all the same. Gives
 *   the answer, the element closing again as it did
 */

/** What had no place to open in. @type {OpenOverlay} */
const neverOpen = { isOpen: () => false, close: () => undefined, keepOpen: (asked) => asked };

/**
 * @typedef {object} Overlay
 * @property {HTMLElement} element
 * @property {Opening} how what it was opened with, and told since
 * @property {Overlay | undefined} parent what it was opened from: its button, its place, or itself, is inside that one
 * @property {() => void} putBack leaves the page as it was before it opened
 * @property {Element | null} focusBefore
 * @property {boolean} isSeen whether its user can see it: not while it is scrolled away with the list it is in, or in a
 *   drawer slid off the screen or a panel put away. The browser tells of it, a moment after
 * @property {boolean} isLeft whether the last press landed elsewhere: its user has gone on to something else
 * @property {Set<Promise<unknown>>} awaited the answers it is kept open for
 */

/**
 * What a press is as it lands, and as it is let go of: a click, or drawn across the page, which closes a shade alone.
 * @typedef {'press' | 'click' | 'drawn'} PressKind
 */

/**
 * Where a press landed.
 * @typedef {{ target: EventTarget | null, isTouch: boolean, x: number, y: number }} Landing
 */

/** A mouse let go of so far from where it was pressed, px, was drawn across the page. */
const drawnPx = 8;
/** What a click does something on, however far the hand slipped in it. */
const actingOnClick = 'a, button, summary, label';
/** The keys that do something, whatever has the cursor. Any other writes there, or moves it. */
const actingKeys = ['Enter', 'Escape'];

export function createOverlays() {
  /**
   * What is open, by its element, which alone holds it: a view out of the page for a while — a note, a document shown in
   * its place — comes back with what was open in it, and a view let go of takes that along.
   * @type {WeakMap<Element, Overlay>}
   */
  const overlayOf = new WeakMap();
  /** The same, the one opened last at the end. */
  /** @type {WeakRef<Overlay>[]} */
  let order = [];
  const opened = () => order.map((one) => one.deref()).filter((overlay) => overlay !== undefined);
  /** What is open in the page: the rest neither closes nor moves while its view is out of it. */
  const inPage = () => opened().filter(({ element }) => element.isConnected);
  const sight = new window.IntersectionObserver((changes) => {
    for (const { target, isIntersecting } of changes) {
      const overlay = overlayOf.get(target);
      if (overlay !== undefined) overlay.isSeen = isIntersecting;
    }
  });
  /** The listeners below, there only while something is open. */
  let listening = new window.AbortController();
  /** Where the press landed that the next click comes of. */
  /** @type {Landing | undefined} */
  let landed;
  /**
   * The key pressed last: where — in a view let go of since, maybe — and whether something has opened or closed since.
   * @type {{ target: WeakRef<EventTarget>, isDone: boolean }}
   */
  let lastKey = { target: new WeakRef(window), isDone: false };
  /**
   * A key held down is pressed again and again by the browser, where the cursor is by then. Once something has opened or
   * closed it has done what it was pressed for, and nothing hears the rest: a name taken gives the cursor back to a terminal,
   * where Enter sends and Escape stops the agent; a question asked has it at the button that says yes. But a key that writes
   * goes on where it was pressed: a menu closes by itself at times.
   * @param {KeyboardEvent} event
   */
  const keepTheRest = (event) => {
    if (!event.repeat) {
      lastKey = { target: new WeakRef(event.target ?? window), isDone: false };
      return;
    }
    const isWriting = !actingKeys.includes(event.key) && event.target === lastKey.target.deref();
    if (!lastKey.isDone || isWriting) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // before any other of the page's
  window.addEventListener('keydown', keepTheRest, true);

  /** @param {Overlay} overlay @param {ClosedBy} by */
  const shut = (overlay, by) => {
    for (const child of opened().filter(({ parent }) => parent === overlay).reverse()) shut(child, by);
    // closing a child may have closed this one too
    if (!opened().includes(overlay)) return;
    lastKey.isDone = true;
    forget(overlay);
    overlay.putBack();
    overlay.how.opener?.setAttribute('aria-expanded', 'false');
    overlay.how.onClose?.(by);
    // a press takes the focus where it lands: on a shade, where nothing is any more
    if (by !== 'press' || overlay.how.closesOn === 'shade') giveFocusBack(overlay);
  };
  /** @param {Overlay} overlay */
  const forget = (overlay) => {
    overlayOf.delete(overlay.element);
    sight.unobserve(overlay.element);
    const left = opened().filter((one) => one !== overlay);
    order = left.map((one) => new WeakRef(one));
    if (left.length === 0) listening.abort();
  };

  /** What an Escape is for: the one opened last of those its user sees, or has the cursor in. @param {KeyboardEvent} event */
  const topmost = ({ target }) => inPage().findLast(({ element, isSeen }) => isSeen || (target instanceof window.Node && element.contains(target)));
  /** @param {Overlay} overlay @param {KeyboardEvent} event */
  const shutByEscape = (overlay, event) => {
    event.preventDefault();
    event.stopPropagation();
    shut(overlay, 'escape');
  };
  /**
   * An Escape pressed outside the topmost one closes it before whatever has the focus hears the key: the prompt's box
   * would stop the agent. Pressed inside, it goes first to what is there — a list of its own may be open in it — and
   * then to the page, which asks handleEscape.
   * @param {KeyboardEvent} event
   */
  const onKey = (event) => {
    if (event.key !== 'Escape' || isTaken(event)) return;
    const overlay = topmost(event);
    if (overlay === undefined || closesOnNow(overlay) === 'escape' || holds(overlay, event.target)) return;
    shutByEscape(overlay, event);
  };
  /** @param {PointerEvent} event */
  const onPointerDown = ({ target, pointerType, clientX, clientY }) => {
    landed = { target, isTouch: pointerType === 'touch', x: clientX, y: clientY };
    /** @type {Set<Overlay | undefined>} */
    const pressed = new Set();
    for (const overlay of opened().reverse()) {
      if (pressed.has(overlay) || holds(overlay, target)) pressed.add(overlay).add(overlay.parent);
      overlay.isLeft = !pressed.has(overlay);
    }
    onPress('press', target);
  };
  /** @param {MouseEvent} event */
  const onClick = ({ target, detail, clientX: x, clientY: y }) => {
    // a key presses a button with no press landing before
    const from = detail === 0 || landed === undefined ? { target, isTouch: false, x, y } : landed;
    // a finger's click comes where the finger was, or at a link beside it: drawn across the page, it scrolls
    const isFar = !from.isTouch && Math.hypot(x - from.x, y - from.y) > drawnPx;
    const acts = target instanceof window.Element && target.closest(actingOnClick) !== null;
    onPress(isFar && !acts ? 'drawn' : 'click', from.target);
  };
  /**
   * Closes what a press closes. What was opened from an element keeps it open by staying; and an element that closes at a
   * press, but stayed for that, goes with it on the click.
   * @param {PressKind} kind
   * @param {EventTarget | null} target where it landed, wherever it was let go: a name is selected by drawing out of its box
   */
  const onPress = (kind, target) => {
    /** @param {Overlay} overlay @returns {boolean} */
    const isLeaving = (overlay) => {
      const children = inPage().filter(({ parent }) => parent === overlay);
      const isClosed = isClosedBy(overlay, kind, target) || (children.length > 0 && isClosedBy(overlay, 'press', target));
      return isClosed && children.every(isLeaving);
    };
    // all are asked before the first closes: its view may draw itself anew, and what was pressed is in it no more
    for (const overlay of inPage().filter(isLeaving)) shut(overlay, 'press');
  };
  /** All in their places again, the page having moved — but for a long list scrolled inside. @param {Event} event */
  const onMove = ({ target }) => {
    for (const overlay of inPage()) if (!holds(overlay, target)) overlay.how.place?.(overlay.element);
  };
  const listen = () => {
    // those of before may be left: what was open was let go of with its view
    listening.abort();
    listening = new window.AbortController();
    landed = undefined;
    const early = { capture: true, signal: listening.signal };
    window.addEventListener('keydown', onKey, early);
    window.addEventListener('pointerdown', onPointerDown, early);
    // heard at the document: an iPhone makes no click of a tap on plain text unless something in the page, or the document
    // itself, listens for one
    document.addEventListener('click', onClick, early);
    window.addEventListener('resize', onMove, early);
    window.addEventListener('scroll', onMove, early);
  };

  /** @param {HTMLElement} element @param {Opening} opening @returns {Overlay} */
  const add = (element, opening) => {
    const before = opened();
    if (before.length === 0) listen();
    const from = [element, ...openedFrom(opening)];
    const parent = before.findLast((overlay) => from.some((one) => overlay.element.contains(one)));
    /** @type {Overlay} */
    const overlay = { element, how: opening, parent, focusBefore: document.activeElement, isSeen: true, isLeft: false, awaited: new Set(), putBack: show(element, opening) };
    overlayOf.set(element, overlay);
    order.push(new WeakRef(overlay));
    sight.observe(element);
    if (element instanceof window.HTMLDialogElement) followBrowser(element, overlay);
    return overlay;
  };
  /**
   * The browser closes a dialog of its own by itself, at Escape or a phone's Back, and says so a moment after. It says so of
   * one closed here as well, which may be open again by then.
   * @param {HTMLDialogElement} dialog
   * @param {Overlay} overlay
   */
  const followBrowser = (dialog, overlay) => {
    const onClosed = () => {
      if (dialog.open) return;
      dialog.removeEventListener('close', onClosed);
      shut(overlay, 'escape');
    };
    dialog.addEventListener('close', onClosed);
  };
  /** @param {Overlay} overlay @param {Opening} opening */
  const tellAnew = (overlay, opening) => {
    if (opening.opener !== undefined) overlay.how.opener?.setAttribute('aria-expanded', 'false');
    overlay.how = { ...overlay.how, ...opening };
  };
  /** @param {Overlay} overlay @returns {OpenOverlay} */
  const openingOf = (overlay) => ({
    isOpen: () => opened().includes(overlay),
    close: () => shut(overlay, 'view'),
    async keepOpen(asked) {
      overlay.awaited.add(asked);
      try {
        return await asked;
      } finally {
        overlay.awaited.delete(asked);
      }
    },
  });

  return {
    /**
     * Opens an element: hidden, it is shown; in no page yet, it is put at the end of this one. Closed, it is as it was.
     * One open already takes what it is told anew — its button drawn again, what closes it now — and keeps the rest, its
     * place in the order too. A dialog opens as the browser's own, over all the page, which nothing reaches meanwhile, and it
     * is the browser that closes it by Escape.
     *
     * An Escape pressed in the element has to come to the page, which asks handleEscape: a field in it that keeps its keys
     * from the page lets that one by, or nothing closes the element.
     *
     * What is to stand at a button, or in the place of another element, does not open once that is gone from the page. The
     * click that asks for it may have closed a name on its way, and had the name's list drawn anew: the row clicked is no
     * more, and what it opens would come out at the end of the page. That click closes it then as well.
     * @param {HTMLElement} element
     * @param {Opening} [opening]
     * @returns {OpenOverlay}
     */
    open(element, opening = {}) {
      lastKey.isDone = true;
      let overlay = overlayOf.get(element);
      if (overlay !== undefined) tellAnew(overlay, opening);
      else if (hasPlace(element, opening)) overlay = add(element, opening);
      else {
        opening.onClose?.('press');
        return neverOpen;
      }
      opening.opener?.setAttribute('aria-expanded', 'true');
      // all of them: a question asked in a menu makes the menu wider
      for (const { element: one, how } of inPage()) how.place?.(one);
      return openingOf(overlay);
    },
    /**
     * Closes an element if it is open, and what was opened from it first. One that is opened again and again is closed so at
     * once, at a press say: who has waited for an answer closes the opening it was asked for in (OpenOverlay).
     * @param {HTMLElement} element
     */
    close(element) {
      const overlay = overlayOf.get(element);
      if (overlay !== undefined) shut(overlay, 'view');
    },
    /**
     * The page shows these now, by their ids: a session, say, and the tab it is in. What belongs to another closes.
     * @param {readonly (string | undefined)[]} ids
     */
    pageShows(ids) {
      for (const overlay of opened()) {
        const { of } = overlay.how;
        if (of !== undefined && !ids.includes(of)) shut(overlay, 'page');
      }
    },
    /**
     * An Escape that has come to the page: the one opened last is closed by it.
     * @param {KeyboardEvent} event
     * @returns {boolean} whether the page has nothing left to do on it — so too when nothing here was closed: the key is to
     *   be left alone (isTaken), or an editor took it for a list of its own
     */
    handleEscape(event) {
      // the editor keeps from the browser the key it took
      if (event.defaultPrevented || isTaken(event)) return true;
      const overlay = topmost(event);
      if (overlay !== undefined) shutByEscape(overlay, event);
      return overlay !== undefined;
    },
  };
}

/** What an element is opened from: its button, what it stands in the place of. @param {Opening} opening */
function openedFrom({ opener, insteadOf }) {
  return [opener, insteadOf].filter((one) => one !== undefined);
}

/** Whether an element has where to open: where it is, or, in no page yet, where it is to be put. @param {HTMLElement} element @param {Opening} opening */
function hasPlace(element, { opener, insteadOf }) {
  if (insteadOf !== undefined) return insteadOf.parentNode !== null;
  return element.parentNode !== null || opener?.isConnected !== false;
}

/**
 * Shows an element where it opens.
 * @param {HTMLElement} element
 * @param {Opening} opening
 * @returns {() => void} puts the page back as it was
 */
function show(element, { insteadOf }) {
  const { hidden, parentNode } = element;
  const dialog = element instanceof window.HTMLDialogElement ? element : undefined;
  if (insteadOf !== undefined) insteadOf.replaceWith(element);
  else if (parentNode === null) document.body.append(element);
  element.hidden = false;
  dialog?.showModal();
  return () => {
    dialog?.close();
    element.hidden = hidden;
    if (insteadOf !== undefined) element.replaceWith(insteadOf);
    else if (parentNode === null) element.remove();
  };
}

/** What closes it now: Escape alone while it waits for an answer. @param {Overlay} overlay @returns {ClosesOn} */
function closesOnNow({ how: { closesOn = 'press' }, awaited }) {
  return awaited.size === 0 ? closesOn : 'escape';
}

/** @param {Overlay} overlay @param {PressKind} kind @param {EventTarget | null} target @returns {boolean} whether a press there closes it */
function isClosedBy(overlay, kind, target) {
  const closesOn = closesOnNow(overlay);
  return closesOn === 'shade' ? kind !== 'press' && target === overlay.element : closesOn === kind && !holds(overlay, target);
}

/** @param {Overlay} overlay @param {EventTarget | null} target @returns {boolean} whether it is in the element, or on its button */
function holds({ element, how: { opener } }, target) {
  return target instanceof window.Node && (element.contains(target) || opener?.contains(target) === true);
}

/**
 * The focus goes back if what closed had it, or if nothing has: Safari gives a pressed button none, and what had it before
 * loses it. But one who has pressed elsewhere since reads or scrolls there by now, and the focus is left where it is.
 * @param {Overlay} overlay
 */
function giveFocusBack({ element, how, focusBefore, isLeft }) {
  const now = document.activeElement;
  const isNowhere = now === null || now === document.body;
  if (isNowhere ? isLeft : !element.contains(now)) return;
  const back = [focusBefore, ...openedFrom(how), how.openerAnew?.()].filter((one) => one instanceof window.HTMLElement).find((one) => one !== document.body && one.isConnected);
  back?.focus({ preventScroll: true });
}

/**
 * Whether an Escape is to be left alone: held down, it has stopped the agent as it was first pressed; and a dialog of the
 * browser's own is closed by the browser, once the page has heard the key.
 * @param {KeyboardEvent} event
 */
function isTaken(event) {
  return event.repeat || isBrowsersDialogOpen();
}

/** A dialog opened with showModal; one standing open in an answer's text is no more than text. */
function isBrowsersDialogOpen() {
  return [...document.querySelectorAll('dialog[open]')].some((dialog) => dialog.matches(':modal'));
}

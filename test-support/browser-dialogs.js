// The dialogs a browser has of its own, and jsdom has not: over all the page, the cursor in them.

/**
 * A window whose dialogs open as a browser has them: one takes the cursor as it opens, gives it back as it closes, and says that
 * it has a moment after. The page behind it is not held back.
 * @param {import('jsdom').DOMWindow} window
 */
export function giveDialogs(window) {
  /** What had the cursor before each dialog open. @type {WeakMap<HTMLDialogElement, Element | null>} */
  const before = new WeakMap();
  Object.assign(window.HTMLDialogElement.prototype, {
    /** @this {HTMLDialogElement} */
    showModal() {
      before.set(this, window.document.activeElement);
      this.open = true;
      const first = this.querySelector('[autofocus]') ?? this.querySelector('button, input, select, textarea');
      if (first instanceof window.HTMLElement) first.focus();
    },
    /** @this {HTMLDialogElement} */
    close() {
      if (!this.open) return;
      this.open = false;
      const cursor = before.get(this);
      before.delete(this);
      if (cursor instanceof window.HTMLElement) cursor.focus();
      window.setTimeout(() => this.dispatchEvent(new window.Event('close')));
    },
    /** One open in the page's text is no modal one. @this {HTMLDialogElement} @param {string} selector */
    matches(selector) {
      return selector === ':modal' ? before.has(this) : window.Element.prototype.matches.call(this, selector);
    },
  });
}

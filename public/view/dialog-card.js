// @ts-check
// What the agent asks in its terminal, above the box: the question, its choices as buttons, a line for an answer in one's own
// words, the ways on from it. The card shows what there is, and names what was pressed; what the terminal takes for that, the
// viewer knows. A click on its head folds it to that line — who asks, and the question — leaving the conversation the room;
// it stays folded while something is asked, and the next thing asked shows unfolded.
import { h, isEnterMeant } from './dom.js';
import { icon } from './icons.js';

/**
 * @typedef {import('../model/dialog.js').Dialog} Dialog
 * @typedef {import('../model/dialog.js').DialogOption} DialogOption
 * @typedef {import('../model/dialog.js').DialogWay} DialogWay
 * @typedef {import('../model/dialog.js').Pressed} Pressed
 */

/**
 * @param {{ asker: string, answer: (answer: import('../model/dialog.js').DialogAnswer) => Promise<import('../model/dialog.js').DialogReply> }} actions —
 *   asker: the agent that asks, by name; answer resolves once the terminal has the answer
 */
export function createDialogCard({ asker, answer }) {
  const element = h('section', { className: 'dialog-card', attrs: { hidden: '', 'aria-label': `${asker} asks`, 'aria-live': 'polite' } });
  /** What is asked, as it is drawn; none: nothing. @type {Dialog | undefined} */
  let shown;
  /** Whether an answer is on its way to the terminal. */
  let answering = false;
  /** Whether one was refused, and the terminal not looked at since. */
  let isRefusalNew = false;
  /** Whether the card shows its head alone: kept while something is asked. */
  let folded = false;
  const status = h('div', { className: 'dialog-card-status', attrs: { role: 'status' } });

  /** @param {HTMLElement} fold — the head's button */
  const showFolded = (fold) => {
    element.classList.toggle('folded', folded);
    const title = folded ? 'Unfold the question' : 'Fold the question, for the conversation to have the room';
    fold.title = title;
    fold.setAttribute('aria-label', title);
    fold.setAttribute('aria-expanded', String(!folded));
    fold.replaceChildren(icon(folded ? 'unfold' : 'fold'));
  };

  /**
   * Who asks, the question's own line beside it — seen when the card is folded — and the button that folds it; a click
   * anywhere on it folds or unfolds the card.
   * @param {Dialog} dialog
   */
  const head = (dialog) => {
    const fold = h('button', { className: 'icon-button dialog-card-fold', attrs: { type: 'button' } });
    const made = h('header', { className: 'dialog-card-head' }, [h('span', { className: 'dialog-card-asker', text: `${asker} asks` }), h('span', { className: 'dialog-card-question', text: dialog.lines.at(-1) ?? '' }), fold]);
    made.addEventListener('click', () => {
      folded = !folded;
      showFolded(fold);
    });
    showFolded(fold);
    return made;
  };

  /** @param {boolean} areUsable */
  const setButtons = (areUsable) => {
    for (const button of element.querySelectorAll('button')) button.disabled = !areUsable;
  };

  /** @param {Pressed} pressed @param {string} [words] - one's own */
  const send = (pressed, words = '') => {
    if (shown === undefined) return;
    answering = true;
    setButtons(false);
    status.textContent = '';
    void answer({ dialog: shown.id, pressed, words }).then((reply) => {
      answering = false;
      // what the agent asks next may read word for word the same: the next look at the terminal (show) opens the card again
      if (reply.ok) return;
      setButtons(true);
      isRefusalNew = true;
      status.textContent = reply.error === 'no-dialog' ? 'Your answer came too late: the question had changed in the terminal.' : 'The answer did not reach the terminal.';
    });
  };

  /** @param {string} text @param {Pressed} pressed @param {string} className */
  const button = (text, pressed, className) => {
    const made = h('button', { className, text, attrs: { type: 'button' } });
    made.addEventListener('click', () => send(pressed));
    return made;
  };

  /** @param {DialogOption} option @param {number} at — its place among the dialog's */
  const choice = (option, at) => {
    const made = h('button', { className: 'dialog-option', attrs: { type: 'button', 'aria-pressed': String(option.checked === true) } }, [
      ...(option.number === undefined ? [] : [h('span', { className: 'dialog-option-number', text: option.number })]),
      h('span', { className: 'dialog-option-text' }, [
        h('span', { className: 'dialog-option-label', text: `${tickOf(option)}${option.label}` }),
        ...(option.detail === undefined ? [] : [h('span', { className: 'dialog-option-detail', text: option.detail })]),
      ]),
    ]);
    made.classList.toggle('current', option.current);
    // the terminal's cursor on it: lit again once one's own words no longer take Enter
    made.dataset.current = String(option.current);
    made.addEventListener('click', () => send({ option: at }));
    return made;
  };

  /**
   * A line for one's own words, in the place of the choice that takes them: they answer the question, or, in one of several
   * answers, are one more of them.
   * @param {DialogOption} option
   * @param {number} at — its place among the dialog's
   */
  const ownWords = (option, at) => {
    const words = h('input', { className: 'dialog-own', attrs: { type: 'text', placeholder: 'An answer of your own', 'aria-label': 'An answer of your own' } });
    const go = h('button', { className: 'dialog-own-send', text: option.checked === undefined ? 'Answer' : 'Add', attrs: { type: 'button' } });
    const submit = () => {
      const text = words.value.replace(/\s+/g, ' ').trim();
      if (text === '' || go.disabled) return;
      send({ option: at }, text);
    };
    go.addEventListener('click', submit);
    words.addEventListener('keydown', (event) => {
      if (!isEnterMeant(event)) return;
      event.preventDefault();
      submit();
    });
    // what Enter presses is lit: with words typed here, this button — else the choice the terminal's cursor is on
    const lightWhatEnterPresses = () => {
      const typed = document.activeElement === words && words.value.trim() !== '';
      go.classList.toggle('current', typed);
      for (const one of element.querySelectorAll('.dialog-option')) one.classList.toggle('current', !typed && one.getAttribute('data-current') === 'true');
    };
    for (const happening of ['input', 'focus', 'blur']) words.addEventListener(happening, lightWhatEnterPresses);
    return h('div', { className: 'dialog-own-row' }, [words, go]);
  };

  /** The effort of the model under the cursor: a level pressed picks the model at it. @param {Dialog['effort']} effort */
  const effortRow = (effort) => {
    if (effort === undefined) return [];
    const levels = effort.levels.map((level, at) => {
      const made = button(level.name, { level: at }, 'dialog-level');
      made.classList.toggle('current', level.current);
      return made;
    });
    const about = effort.about === undefined ? [] : [h('span', { className: 'dialog-levels-about', text: effort.about })];
    return [h('div', { className: 'dialog-levels' }, [h('span', { className: 'dialog-levels-name', text: 'Effort' }), ...levels, ...about])];
  };

  /** @param {DialogWay} way @param {number} at — its place among the dialog's */
  const wayButton = (way, at) => button(way.label, { way: at }, way.leaves ? 'dialog-nav-button dialog-cancel' : 'dialog-nav-button');

  /** What is asked, the effort of a model right under it. @param {Dialog} dialog */
  const question = (dialog) => [
    head(dialog),
    ...dialog.lines.map((line) => h('p', { className: 'dialog-line', text: line })),
    h('div', { className: 'dialog-options' }, dialog.options.flatMap((option, at) => [
      option.takesWords ? ownWords(option, at) : choice(option, at),
      ...(option.current ? effortRow(dialog.effort) : []),
    ])),
    h('div', { className: 'dialog-nav' }, dialog.ways.map(wayButton)),
  ];

  /**
   * A model to pick for this session: the effort, which goes along with any, over the models; the way out over them all, in
   * sight however long their list.
   * @param {Dialog} dialog
   */
  const modelPicker = (dialog) => {
    const ways = dialog.ways.map(wayButton);
    const along = ways.filter((_, at) => !dialog.ways[at]?.leaves);
    return [
      h('header', { className: 'dialog-model-heading' }, [icon('model'), h('strong', { text: 'Model and effort' }), h('span', { text: 'This session only' }), ...ways.filter((way) => !along.includes(way))]),
      ...effortRow(dialog.effort),
      h('div', { className: 'dialog-options' }, dialog.options.map(choice)),
      ...(along.length === 0 ? [] : [h('div', { className: 'dialog-nav' }, along)]),
    ];
  };

  return {
    element,
    /** @param {Dialog | undefined} dialog — none: nothing is asked */
    show(dialog) {
      // why an answer was refused is told under what the first look after it shows, too: it comes at once, before anyone has read it
      const isFirstLook = isRefusalNew;
      isRefusalNew = false;
      if (dialog?.id === shown?.id) {
        if (!answering) setButtons(true);
        return;
      }
      if (!isFirstLook) status.textContent = '';
      shown = dialog;
      element.hidden = dialog === undefined;
      // the picker has no head to fold it to; and what is asked next shows unfolded
      if (dialog === undefined || dialog.sessionOnly) folded = false;
      element.classList.toggle('folded', folded);
      element.classList.toggle('dialog-model', dialog?.sessionOnly === true);
      if (dialog === undefined) return element.replaceChildren();
      element.replaceChildren(...(dialog.sessionOnly ? modelPicker(dialog) : question(dialog)), status);
    },
  };
}

/** The box of an answer in a question of several, ticked or not. @param {DialogOption} option */
function tickOf({ checked }) {
  if (checked === undefined) return '';
  return checked ? '☑ ' : '☐ ';
}

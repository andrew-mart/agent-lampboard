// @ts-check
// What the agent asks in its terminal — Claude Code's AskUserQuestion dialog, a question of Codex's — above the box: the
// question, its choices as buttons, an answer of one's own, ← and → between several questions, Esc. A click is the key
// the terminal would get. A click on its head folds it to that line — who asks, and the question — leaving the
// conversation the room; it stays folded while something is asked, and the next thing asked shows unfolded.
import { dialogPrint } from '../model/dialog.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/** The choice a dialog opens a line of one's own words with: Claude Code's, Codex's, agy's. */
const ownWords = /^(?:Type something|Type your answer$|Other(?:\s*\(write an answer\))?$|Write-in\.\.\.$)/;

/**
 * @param {{ asker: string, answer: (steps: readonly import('../model/dialog.js').DialogStep[], shown: string) => Promise<import('../model/dialog.js').DialogReply> }} actions —
 *   asker: the agent that asks, by name; answer resolves once the terminal has the keys — shown: what the card shows
 *   (dialogPrint), the keys going only while the terminal shows the same
 */
export function createDialogCard({ asker, answer }) {
  const element = h('section', { className: 'dialog-card', attrs: { hidden: '', 'aria-label': `${asker} asks`, 'aria-live': 'polite' } });
  let shown = '';
  /** What is shown, as the answer names it. */
  let asked = '';
  /** Whether an answer is on its way to the terminal. */
  let answering = false;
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
   * @param {import('../model/dialog.js').Dialog} dialog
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

  /** @param {readonly import('../model/dialog.js').DialogStep[]} steps */
  const send = (steps) => {
    answering = true;
    setButtons(false);
    status.textContent = '';
    void answer(steps, asked).then((reply) => {
      answering = false;
      // what the agent asks next may read word for word the same: the next look at the terminal (show) opens the card again
      if (reply.ok) return;
      setButtons(true);
      status.textContent = reply.error === 'no-dialog' ? 'The question is no longer in the terminal.' : 'The answer did not reach the terminal.';
    });
  };

  /**
   * @param {string} text
   * @param {readonly import('../model/dialog.js').DialogStep[]} steps
   * @param {string} className
   */
  const button = (text, steps, className) => {
    const made = h('button', { className, text, attrs: { type: 'button' } });
    made.addEventListener('click', () => send(steps));
    return made;
  };

  /**
   * @param {import('../model/dialog.js').DialogOption} option
   * @param {import('../model/dialog.js').Dialog} dialog
   */
  const choice = (option, dialog) => {
    const mark = option.checked === undefined ? '' : option.checked ? '☑ ' : '☐ ';
    const made = h('button', { className: 'dialog-option', attrs: { type: 'button', 'aria-pressed': String(option.checked === true) } }, [
      h('span', { className: 'dialog-option-key', text: option.key }),
      h('span', { className: 'dialog-option-text' }, [h('span', { className: 'dialog-option-label', text: `${mark}${option.label}` }), ...(option.detail === undefined ? [] : [h('span', { className: 'dialog-option-detail', text: option.detail })])]),
    ]);
    made.classList.toggle('current', option.current);
    // the terminal's cursor on it: lit again once one's own words no longer take Enter
    made.dataset.current = String(option.current);
    made.addEventListener('click', () => send(choiceSteps(dialog, option)));
    return made;
  };

  /** @param {import('../model/dialog.js').AsyncQuestion} question */
  const questionButtons = (question) => [
    ...(question.previous ? [button('← Previous', [{ key: 'shift+right' }], 'dialog-nav-button')] : []),
    ...(question.next ? [button('Next →', [{ key: 'shift+left' }], 'dialog-nav-button')] : []),
    button('Skip', [{ key: 'ctrl+]' }], 'dialog-nav-button dialog-cancel'),
  ];

  /**
   * A picker's levels for the choice under the cursor — a model's effort in agy's /model, right under it, or in Claude
   * Code's, over the models: a click goes to one with ← and → and picks the choice at it.
   * @param {import('../model/dialog.js').DialogPicker} picker
   * @param {'enter' | 's'} pick — the key that picks it: Claude Code's Enter would save it as the default
   */
  const levelRow = (picker, pick) =>
    h('div', { className: 'dialog-levels' }, [
      h('span', { className: 'dialog-levels-name', text: 'Effort' }),
      ...picker.levels.map((level, at) => {
        const made = button(level, [...levelSteps(picker, at), { key: pick }], 'dialog-level');
        made.classList.toggle('current', at === picker.chosen);
        return made;
      }),
      // what the level set does
      ...(picker.about === undefined ? [] : [h('span', { className: 'dialog-levels-about', text: picker.about })]),
    ]);

  /**
   * The levels a picker has for the choice under the cursor; none for no picker, or a choice with one level.
   * @param {import('../model/dialog.js').DialogPicker | undefined} picker
   * @param {'enter' | 's'} pick
   * @returns {HTMLElement[]}
   */
  const levelsOf = (picker, pick) => (picker === undefined || picker.levels.length === 0 ? [] : [levelRow(picker, pick)]);

  /**
   * A line of one's own words: in a question with one answer the choice that opens it, the words, Enter, which answers;
   * in one with several the arrows to it, the words, which tick it, and ↑ off it — on it a digit is typed into the words.
   * @param {import('../model/dialog.js').DialogOption} option
   * @param {import('../model/dialog.js').Dialog} dialog
   */
  const ownAnswer = (option, dialog) => {
    const words = h('input', { className: 'dialog-own', attrs: { type: 'text', placeholder: 'An answer of your own', 'aria-label': 'An answer of your own' } });
    const go = h('button', { className: 'dialog-own-send', text: option.checked === undefined ? 'Answer' : 'Add', attrs: { type: 'button' } });
    const submit = () => {
      const text = words.value.replace(/\s+/g, ' ').trim();
      if (text === '' || go.disabled) return;
      send(ownSteps(dialog, option, text));
    };
    go.addEventListener('click', submit);
    words.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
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

  /** @param {import('../model/dialog.js').Dialog} dialog */
  const showModels = (dialog) => {
    const navigation = dialog.modelScroll ? [
      button('↑ Previous', [{ key: 'up' }], 'dialog-nav-button'),
      button('↓ Next', [{ key: 'down' }], 'dialog-nav-button'),
    ] : [];
    element.replaceChildren(
      h('header', { className: 'claude-model-heading' }, [
        icon('model'), h('strong', { text: 'Model and effort' }), h('span', { text: 'This session only' }),
        button('Cancel', [{ key: 'esc' }], 'dialog-nav-button dialog-cancel'),
      ]),
      ...levelsOf(dialog.picker, 's'),
      h('div', { className: 'dialog-options' }, dialog.options.map((option) => choice(option, dialog))),
      ...(navigation.length ? [h('div', { className: 'dialog-nav' }, navigation)] : []),
      status,
    );
  };

  return {
    element,
    /** @param {import('../model/dialog.js').Dialog | undefined} dialog — none: nothing is asked */
    show(dialog) {
      const look = JSON.stringify(dialog ?? null);
      if (look === shown) {
        if (!answering) setButtons(true);
        return;
      }
      shown = look;
      element.hidden = dialog === undefined;
      element.classList.toggle('claude-model-dialog', dialog?.sessionOnly === true);
      if (dialog === undefined) {
        folded = false;
        return element.replaceChildren();
      }
      asked = dialogPrint(dialog);
      if (dialog.sessionOnly) {
        folded = false;
        element.classList.remove('folded');
        return showModels(dialog);
      }
      element.replaceChildren(
        head(dialog),
        ...dialog.lines.map((line) => h('p', { className: 'dialog-line', text: line })),
        h(
          'div',
          { className: 'dialog-options' },
          dialog.options.flatMap((option) => [ownWords.test(option.label) ? ownAnswer(option, dialog) : choice(option, dialog), ...(option.current ? levelsOf(dialog.picker, 'enter') : [])]),
        ),
        h('div', { className: 'dialog-nav' }, dialog.asyncQuestion !== undefined ? questionButtons(dialog.asyncQuestion) : [
          ...(dialog.tabs ? [button('← Previous', previousSteps(dialog), 'dialog-nav-button'), button('Next →', nextSteps(dialog), 'dialog-nav-button')] : []),
          // one question of several answers, no tab to go to: with none ticked its Submit would open an empty review
          ...(!dialog.tabs && dialog.goesOn !== undefined && dialog.options.some((option) => option.checked) ? [button(dialog.goesOn, goOnSteps(dialog), 'dialog-nav-button dialog-use')] : []),
          // the answers ticked sent, as Enter does there
          ...(dialog.toggles === undefined ? [] : [button(`${dialog.toggles.enter} (Enter)`, [{ key: 'enter' }], 'dialog-nav-button dialog-use')]),
          button(dialog.goesBack === true ? 'Back (Esc)' : 'Cancel (Esc)', [{ key: 'esc' }], 'dialog-nav-button dialog-cancel'),
        ]),
        status,
      );
    },
  };
}

/**
 * The digit that picks an answer; the tenth and those after it have none.
 * @param {string} key — an option's, as read off the screen
 * @returns {import('../model/dialog.js').DialogKey | undefined}
 */
function digitOf(key) {
  switch (key) {
    case '1':
    case '2':
    case '3':
    case '4':
    case '5':
    case '6':
    case '7':
    case '8':
    case '9':
      return key;
    default:
      return undefined;
  }
}

/**
 * The keys of a choice pressed: an answer of several ticked with Space, as agy ticks them, or where a digit would tick none;
 * in a picker one gone to, its levels shown under it — agy shows a choice's default there, not the one in use — the one under
 * the cursor picked; any other picked.
 * @param {import('../model/dialog.js').Dialog} dialog
 * @param {import('../model/dialog.js').DialogOption} option
 * @returns {import('../model/dialog.js').DialogStep[]}
 */
function choiceSteps(dialog, option) {
  const digit = digitOf(option.key);
  if (option.checked !== undefined && (dialog.toggles !== undefined || !cursorOnAnswer(dialog) || (digit === undefined && !dialog.previews))) return [...arrowsTo(dialog, option), { key: 'space' }];
  if (dialog.picker !== undefined && dialog.sessionOnly !== true) return option.current ? [{ key: 'enter' }] : arrowsTo(dialog, option);
  return dialog.previews || digit === undefined ? walkTo(dialog, option) : [{ key: digit }];
}

/**
 * Where no digit picks the answer wanted — beside previews, or after the ninth — the arrows go to it from the one under the
 * cursor, and Enter picks it.
 * @param {import('../model/dialog.js').Dialog} dialog
 * @param {import('../model/dialog.js').DialogOption} option
 * @returns {import('../model/dialog.js').DialogStep[]}
 */
function walkTo(dialog, option) {
  return [...arrowsTo(dialog, option), { key: dialog.sessionOnly === true ? 's' : 'enter' }];
}

/**
 * The keys and words that answer a question in one's own words: in a question with several answers the arrows to "Type
 * something", the words, which tick it, and ↑ off it; in agy's "Write-in..." the arrows to it, Enter to open "Your
 * answer:", the words, Enter; in Codex's — or agy's "Your answer:" already open — the arrows to it, the words, Enter; in
 * Claude Code's single-answer question the choice's digit, the words, Enter.
 * @param {import('../model/dialog.js').Dialog} dialog
 * @param {import('../model/dialog.js').DialogOption} option
 * @param {string} text
 * @returns {import('../model/dialog.js').DialogStep[]}
 */
function ownSteps(dialog, option, text) {
  if (option.checked !== undefined) return [...arrowsTo(dialog, option), { text }, { key: 'up' }];
  if (option.label === 'Write-in...') return [...arrowsTo(dialog, option), { key: 'enter' }, { text }, { key: 'enter' }];
  const digit = digitOf(option.key);
  return [...(dialog.previews || digit === undefined ? arrowsTo(dialog, option) : [{ key: digit }]), { text }, { key: 'enter' }];
}

/**
 * The arrows along a picker's levels from the one set to the one wanted.
 * @param {import('../model/dialog.js').DialogPicker} picker
 * @param {number} at — the level wanted
 * @returns {import('../model/dialog.js').DialogStep[]}
 */
function levelSteps(picker, at) {
  const moves = at - (picker.chosen ?? 0);
  /** @type {import('../model/dialog.js').DialogStep} */
  const step = { key: moves > 0 ? 'right' : 'left' };
  return Array.from({ length: Math.abs(moves) }, () => step);
}

/**
 * Whether the terminal's cursor is on an answer where digits tick and ← and → go between questions: in a question of
 * several answers not in one's own words, the last with a box, nor on the row under them.
 * @param {import('../model/dialog.js').Dialog} dialog
 */
function cursorOnAnswer(dialog) {
  const current = dialog.options.find((option) => option.current);
  return dialog.goesOn === undefined || (current !== undefined && current !== dialog.options.findLast((option) => option.checked !== undefined));
}

/**
 * The keys to the question before.
 * @param {import('../model/dialog.js').Dialog} dialog
 * @returns {import('../model/dialog.js').DialogStep[]}
 */
function previousSteps(dialog) {
  const [first] = dialog.options;
  return [...(cursorOnAnswer(dialog) || first === undefined ? [] : arrowsTo(dialog, first)), { key: 'left' }];
}

/**
 * The keys to the next question.
 * @param {import('../model/dialog.js').Dialog} dialog
 * @returns {import('../model/dialog.js').DialogStep[]}
 */
function nextSteps(dialog) {
  return cursorOnAnswer(dialog) ? [{ key: 'right' }] : goOnSteps(dialog);
}

/**
 * The arrows to the row under the answers of a question of several, and Enter on it.
 * @param {import('../model/dialog.js').Dialog} dialog
 * @returns {import('../model/dialog.js').DialogStep[]}
 */
function goOnSteps(dialog) {
  return [...arrowsAlong(dialog, rowGoingOn(dialog)), { key: 'enter' }];
}

/**
 * Where the row that goes on stands down the answers: under those with boxes.
 * @param {import('../model/dialog.js').Dialog} dialog
 */
function rowGoingOn(dialog) {
  return dialog.options.filter((option) => option.checked !== undefined).length;
}

/**
 * The arrows from the answer under the cursor to the one wanted.
 * @param {import('../model/dialog.js').Dialog} dialog
 * @param {import('../model/dialog.js').DialogOption} option
 */
function arrowsTo(dialog, option) {
  return arrowsAlong(dialog, dialog.options.indexOf(option));
}

/**
 * The arrows from the cursor — on none of the answers, it is on the row that goes on, or not told — to a place among
 * them: down or up a list, right or left along a row.
 * @param {import('../model/dialog.js').Dialog} dialog
 * @param {number} to
 * @returns {import('../model/dialog.js').DialogStep[]}
 */
function arrowsAlong(dialog, to) {
  const current = dialog.options.findIndex((known) => known.current);
  const from = current >= 0 ? current : dialog.goesOn === undefined ? 0 : rowGoingOn(dialog);
  const moves = to - from;
  const [ahead, back] = dialog.sideways === true ? /** @type {const} */ (['right', 'left']) : /** @type {const} */ (['down', 'up']);
  /** @type {import('../model/dialog.js').DialogStep} */
  const step = { key: moves > 0 ? ahead : back };
  return Array.from({ length: Math.abs(moves) }, () => step);
}

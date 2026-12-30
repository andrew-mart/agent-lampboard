// @ts-check
// What the agent asks in its terminal, above the box: the question, its choices as buttons, a line for an answer in one's own
// words, the ways on from it. The card shows what there is, and names what was pressed; what the terminal takes for that, the
// viewer knows. A click on its head folds it to that line — who asks, and the question — leaving the conversation the room;
// it stays folded while something is asked, and the next thing asked shows unfolded. While the terminal is out of reach it stays as
// it is, with nothing to press.
import { claudeModelIn } from '../model/start-choices.js';
import { h, isEnterMeant } from './dom.js';
import { icon } from './icons.js';
import { recall, remember } from './remembered.js';
import { createStartTick } from './start-tick.js';

/**
 * @typedef {import('../model/dialog.js').Dialog} Dialog
 * @typedef {import('../model/dialog.js').DialogOption} DialogOption
 * @typedef {import('../model/dialog.js').DialogWay} DialogWay
 * @typedef {import('../model/dialog.js').Pressed} Pressed
 */

/** Said on a card that cannot be answered now. */
const outOfReach = 'The terminal is out of reach: an answer can be given once it is back.';
/** Said of an answer that the terminal did not take, by the reason. @type {ReadonlyMap<string, string>} */
const refusedAnswers = new Map([
  ['no-dialog', 'Your answer came too late: the question had changed in the terminal.'],
  ['box-not-empty', 'A draft in the terminal’s box is in the way of your answer: send or clear it there first.'],
]);

/**
 * @param {object} card
 * @param {string} card.session
 * @param {string} card.asker — the agent that asks, by name
 * @param {(answer: import('../model/dialog.js').DialogAnswer) => Promise<import('../model/dialog.js').DialogReply>} card.answer —
 *   resolves once the terminal has the answer
 */
export function createDialogCard({ session, asker, answer }) {
  const element = h('section', { className: 'dialog-card', attrs: { hidden: '', 'aria-label': `${asker} asks`, 'aria-live': 'polite' } });
  /** What is asked, as it is drawn; none: nothing. @type {Dialog | undefined} */
  let shown;
  /** Whether an answer is on its way to the terminal. */
  let answering = false;
  /** Whether one was refused, and the terminal not looked at since. */
  let isRefusalNew = false;
  /** Whether the card shows its head alone: kept while something is asked. */
  let folded = false;
  /** Beside the models to pick from: no other agent asks for one so. */
  const startTick = createStartTick('claude');
  const status = h('div', { className: 'dialog-card-status', attrs: { role: 'status' } });
  const unsent = unsentWords(session);
  /** Whether the terminal is out of reach: nothing can be sent. */
  const isAway = () => element.classList.contains('shut');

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

  /** All but the one that folds the card. @param {boolean} areUsable */
  const setButtons = (areUsable) => {
    for (const button of element.querySelectorAll('button')) button.disabled = !areUsable && !button.matches('.dialog-card-fold');
  };

  /**
   * @param {Pressed} pressed
   * @param {string} [words] - one's own
   * @returns {Promise<boolean>} — whether the terminal took it
   */
  const send = async (pressed, words = '') => {
    if (shown === undefined) return false;
    const answered = shown;
    answering = true;
    setButtons(false);
    status.textContent = '';
    const reply = await answer({ dialog: answered.id, pressed, words });
    answering = false;
    if (reply.ok && answered.sessionOnly && !('way' in pressed)) {
      startTick.show(startIn(answered, pressed));
      startTick.goAlong();
    }
    // what the agent asks next may read word for word the same: the next look at the terminal (show) opens the card again
    if (reply.ok) return true;
    setButtons(!isAway());
    isRefusalNew = true;
    status.textContent = refusedAnswers.get(reply.error) ?? 'The answer did not reach the terminal.';
    return false;
  };

  /** @param {string} text @param {Pressed} pressed @param {string} className */
  const button = (text, pressed, className) => {
    const made = h('button', { className, text, attrs: { type: 'button' } });
    made.addEventListener('click', () => void send(pressed));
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
    made.addEventListener('click', () => void send({ option: at }));
    return made;
  };

  /**
   * A line for one's own words, in the place of the choice that takes them: they answer the question, or, in one of several
   * answers, are one more of them.
   * @param {Dialog} dialog
   * @param {DialogOption} option
   * @param {number} at — its place among the dialog's
   */
  const ownWords = (dialog, option, at) => {
    const words = h('input', { className: 'dialog-own', attrs: { type: 'text', placeholder: 'An answer of your own', 'aria-label': 'An answer of your own' } });
    const go = h('button', { className: 'dialog-own-send', text: option.checked === undefined ? 'Answer' : 'Add', attrs: { type: 'button' } });
    const line = `${dialog.question ?? dialog.id} ${at}`;
    const submit = async () => {
      const written = words.value;
      const text = written.replace(/\s+/g, ' ').trim();
      if (text === '' || go.disabled) return;
      if (await send({ option: at }, text)) unsent.forget(line, written);
    };
    go.addEventListener('click', () => void submit());
    words.value = unsent.of(line);
    words.addEventListener('input', () => unsent.keep(line, words.value));
    words.addEventListener('keydown', (event) => {
      if (!isEnterMeant(event)) return;
      event.preventDefault();
      void submit();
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
      option.takesWords ? ownWords(dialog, option, at) : choice(option, at),
      ...(option.current ? effortRow(dialog.effort) : []),
    ])),
    h('div', { className: 'dialog-nav' }, dialog.ways.map(wayButton)),
  ];

  /**
   * A model to pick for this session, and by a tick for new ones too: the effort, which goes along with any, over the models; the way
   * out over them all, in sight however long their list.
   * @param {Dialog} dialog
   */
  const modelPicker = (dialog) => {
    const ways = dialog.ways.map(wayButton);
    const along = ways.filter((_, at) => !dialog.ways[at]?.leaves);
    startTick.show(startIn(dialog));
    return [
      h('header', { className: 'dialog-model-heading' }, [icon('model'), h('strong', { text: 'Model and effort' }), startTick.element, ...ways.filter((way) => !along.includes(way))]),
      ...effortRow(dialog.effort),
      h('div', { className: 'dialog-options' }, dialog.options.map(choice)),
      ...(along.length === 0 ? [] : [h('div', { className: 'dialog-nav' }, along)]),
    ];
  };

  return {
    element,
    /** The terminal is out of reach: what was asked is asked still, as far as is known. It stays, and nothing can be sent. */
    shut() {
      element.classList.add('shut');
      setButtons(false);
      // why an answer did not go is told already
      if (status.textContent === '') status.textContent = outOfReach;
    },
    /** What the terminal shows now. @param {Dialog | undefined} dialog — none: nothing is asked */
    show(dialog) {
      // why an answer was refused is told under what the first look after it shows, too: it comes at once, before anyone has read it
      const isFirstLook = isRefusalNew;
      isRefusalNew = false;
      element.classList.remove('shut');
      if (status.textContent === outOfReach) status.textContent = '';
      if (dialog?.id === shown?.id) {
        if (!answering) setButtons(true);
        return;
      }
      if (!isFirstLook) status.textContent = '';
      if (dialog?.sessionOnly && !shown?.sessionOnly) startTick.open();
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

/**
 * What a new session starts with to have a model of Claude Code's list, at an effort.
 * @param {Dialog} dialog
 * @param {{ option?: number, level?: number }} [pressed] - their places there: that of the terminal's cursor, and of the effort set, unless told
 * @returns {import('../model/start-choices.js').StartChoice | undefined} — none: the model is none of Claude's own
 */
function startIn({ options, effort }, { option = placeOfCurrent(options), level = placeOfCurrent(effort?.levels ?? []) } = {}) {
  const row = options[option];
  const model = row && claudeModelIn(row);
  const set = effort?.levels[level]?.name;
  if (model === undefined) return undefined;
  return set === undefined ? { model } : { model, effort: set };
}

/** @param {readonly { current: boolean }[]} list */
function placeOfCurrent(list) {
  return list.findIndex(({ current }) => current);
}

/**
 * The words written in a line for one's own and not sent yet. They belong to that question: its card has them whenever it is made anew,
 * the session opened again, the page loaded anew, and no other question gets them. Those written last are kept, by the browser.
 * @param {string} session
 */
function unsentWords(session) {
  const key = `viewer.answer.${session}`;
  /** @param {string} line — of which question, and where in it @param {string} words */
  const keptAs = (line, words) => `${line}\n${words}`;
  return {
    /** @param {string} line */
    of(line) {
      const [kept, words = ''] = recall(key).split('\n');
      return kept === line ? words : '';
    },
    /** @param {string} line @param {string} words */
    keep: (line, words) => void remember(key, keptAs(line, words)),
    /** Words that were sent; what was written since, in that line or for another question, is kept. @param {string} line @param {string} words */
    forget(line, words) {
      if (recall(key) === keptAs(line, words)) remember(key, '');
    },
  };
}

/** The box of an answer in a question of several, ticked or not. @param {DialogOption} option */
function tickOf({ checked }) {
  if (checked === undefined) return '';
  return checked ? '☑ ' : '☐ ';
}

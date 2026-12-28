// @ts-check
// A side question and, once the agent has answered it, the answer, over the box, as the terminal's side panel shows them —
// with arrows to the answers before it, while there are several.
import { answerBlocks, sideAnswerMarkdown } from '../model/side-answer.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { renderMarkdown } from './markdown.js';
import { isSameAside } from './side-question.js';

/** @typedef {import('../model/box-state.js').Aside} Aside */

/** @param {{ askAgain: () => void, close: () => void }} actions — askAgain: one that was refused */
export function createSideAnswerCard({ askAgain, close }) {
  const element = h('section', { className: 'side-answer', attrs: { hidden: '', 'aria-label': 'Side question', 'aria-live': 'polite' } });
  /** @param {string} name @param {string} title @param {string} glyph @param {() => void} act */
  const button = (name, title, glyph, act) => {
    const made = h('button', { className: `icon-button side-answer-${name}`, title, attrs: { type: 'button', 'aria-label': title } }, [icon(glyph)]);
    made.addEventListener('click', act);
    return made;
  };
  const closing = button('close', 'Close', 'cross', close);
  const earlier = button('earlier', 'Earlier side answer', 'chevron', () => leaf(at - 1));
  const later = button('later', 'Later side answer', 'chevron', () => leaf(at + 1));
  const again = h('button', { className: 'side-answer-again', text: 'Ask again', attrs: { type: 'button' } });
  again.addEventListener('click', askAgain);
  /** @param {string} text */
  const paragraph = (text) => h('p', { className: 'side-answer-paragraph', text });
  /** @param {Aside} aside @returns {HTMLElement[]} */
  const contentOf = ({ answer, refused }) => {
    if (answer !== undefined) return answerBlocks(answer).map(answerBlock);
    return refused === undefined ? [paragraph('Answering…')] : [paragraph(refused), again];
  };

  /** Those to leaf through: the ones answered, and the one being answered after them. @type {readonly Aside[]} */
  let leaves = [];
  let at = 0;
  /** @param {number} to */
  const leaf = (to) => {
    const shown = leaves[to];
    if (shown === undefined) return;
    at = to;
    const { question, answer, refused } = shown;
    earlier.disabled = at === 0;
    later.disabled = at === leaves.length - 1;
    const arrows = leaves.length > 1 ? [earlier, h('span', { className: 'side-answer-place', text: `${at + 1}/${leaves.length}` }), later] : [];
    const head = [h('span', { className: 'side-answer-label', text: 'By the way' }), h('span', { className: 'side-answer-question', text: question }), ...arrows, closing];
    element.replaceChildren(h('header', { className: 'side-answer-head' }, head), h('div', { className: 'side-answer-text' }, contentOf(shown)));
    element.classList.toggle('answering', answer === undefined && refused === undefined);
  };
  return {
    element,
    /**
     * @param {Aside | undefined} aside — none: closed
     * @param {readonly Aside[]} answered — those answered, the earliest first
     */
    show(aside, answered) {
      element.hidden = aside === undefined;
      if (aside === undefined) return;
      leaves = isSameAside(answered.at(-1), aside) ? answered : [...answered, aside];
      leaf(leaves.length - 1);
    },
    /** @param {boolean} isAllowed */
    allowAgain(isAllowed) {
      again.disabled = !isAllowed;
    },
  };
}

/**
 * A block of a side answer: text with its line breaks, a table drawn in the terminal as a table again, box lines that
 * make no table as drawn.
 * @param {import('../model/side-answer.js').AnswerBlock} block
 * @returns {HTMLElement}
 */
function answerBlock(block) {
  switch (block.kind) {
    case 'text': {
      const rendered = renderMarkdown(sideAnswerMarkdown(block.text));
      while (rendered.lastChild instanceof window.Text && rendered.lastChild.data.trim() === '') rendered.lastChild.remove();
      return h('div', { className: 'md answer side-answer-md' }, [rendered]);
    }
    case 'preformatted':
      return h('pre', { className: 'side-answer-box', text: block.text });
    case 'table': {
      const [head = [], ...body] = block.rows;
      const table = h('table', {}, [
        h('thead', {}, [h('tr', {}, head.map((cell) => h('th', { text: cell })))]),
        h('tbody', {}, body.map((row) => h('tr', {}, row.map((cell) => h('td', { text: cell }))))),
      ]);
      // the feed's tables look the same
      return h('div', { className: 'md side-answer-table' }, [h('div', { className: 'table-scroll' }, [table])]);
    }
    default:
      throw new Error(`No such block of a side answer: ${JSON.stringify(block)}`);
  }
}

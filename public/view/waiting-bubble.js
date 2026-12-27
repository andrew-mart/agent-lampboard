// @ts-check
// A prompt waiting in Claude Code's queue, under the feed: not in the conversation yet. An icon on its left sends the
// queue now, as Ctrl+Enter does in the terminal. And one sent from the page, not written down yet.
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * A prompt sent from the page that Claude Code has not written down yet: the terminal took it — under a heavy load it
 * may take a while to show as the prompt itself.
 * @param {string} text
 * @param {string} program — that writes it down, by name
 * @returns {HTMLElement}
 */
export function sentBubble(text, program) {
  return h('div', { className: 'msg user waiting sent' }, [
    h('div', { className: 'bubble' }, [h('div', { className: 'bubble-text', text: text === '' ? 'Images' : text }), h('div', { className: 'queued', text: `Sent — the terminal took it; waiting for ${program} to write it down` })]),
  ]);
}

/**
 * @param {string} waiting — its text; '' — a prompt of images only
 * @param {{ sendNow: () => void, takeBack: () => void } | undefined} queue — what can be done with the queue: sent now,
 *   or taken back into the page's box — the whole of it, as ↑ in the terminal takes it; none where nothing can be done
 * @returns {HTMLElement}
 */
export function waitingBubble(waiting, queue) {
  const bubble = h('div', { className: 'bubble' }, [
    h('div', { className: 'bubble-text', text: waiting === '' ? 'Images' : waiting }),
    h('div', { className: 'queued', text: 'Queued — Claude reads it after the current step' }),
  ]);
  if (queue === undefined) return h('div', { className: 'msg user waiting' }, [bubble]);
  const back = h('button', { className: 'icon-button waiting-take-back', title: 'Back into the box, to change or drop — the messages waiting in the queue, all of them (↑ in the terminal)', attrs: { type: 'button', 'aria-label': 'Back into the box' } }, [icon('edit')]);
  back.addEventListener('click', queue.takeBack);
  const now = h('button', { className: 'icon-button waiting-send-now', title: 'Send now, past the queue (Ctrl+Enter)', attrs: { type: 'button', 'aria-label': 'Send now' } }, [icon('forward')]);
  now.addEventListener('click', queue.sendNow);
  return h('div', { className: 'msg user waiting' }, [back, now, bubble]);
}

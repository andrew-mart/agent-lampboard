// @ts-check
import { icon } from './icons.js';

/**
 * Copies the text: a tick on the button for a moment once it is copied.
 * @param {HTMLButtonElement} button — drawn as the copy icon
 * @param {string} text
 */
export async function copyTicked(button, text) {
  await navigator.clipboard.writeText(text);
  button.replaceChildren(icon('check'));
  setTimeout(() => button.replaceChildren(icon('copy')), 1500);
}

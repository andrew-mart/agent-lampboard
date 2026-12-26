// @ts-check
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * A button of the side panel's head.
 * @param {string} iconName
 * @param {string} title
 * @param {string} className
 * @returns {HTMLButtonElement}
 */
export function panelButton(iconName, title, className) {
  return h('button', { className: `icon-button ${className}`, title, attrs: { type: 'button' } }, [icon(iconName)]);
}

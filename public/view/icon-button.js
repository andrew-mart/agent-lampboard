// @ts-check
// Buttons of a drawing alone, named on hover and to a screen reader.
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * A button that is an icon, named on hover and to a screen reader.
 * @param {string} className
 * @param {string} iconName
 * @param {string} name
 * @returns {HTMLButtonElement}
 */
export function iconButton(className, iconName, name) {
  return drawnButton(className, icon(iconName), name);
}

/**
 * A button that is a drawing — an icon, a mark — named on hover and to a screen reader.
 * @param {string} className
 * @param {Element} drawing
 * @param {string} name
 * @returns {HTMLButtonElement}
 */
export function drawnButton(className, drawing, name) {
  return h('button', { className: `icon-button ${className}`, title: name, attrs: { type: 'button', 'aria-label': name } }, [drawing]);
}

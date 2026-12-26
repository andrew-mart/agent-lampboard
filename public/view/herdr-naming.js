// @ts-check
// Names being typed for herdr's tabs, workspaces and groups, and the icons picked for them.
import { parseIcon } from '../model/icon-choice.js';
import { labelWithIcon } from '../model/tab-icon.js';
import { h } from './dom.js';

/**
 * @typedef {import('../model/herdr-commands.js').Done} TabChange
 * @typedef {{ atHand: readonly string[], current: string | undefined, setIcon: (icon: string | undefined) => Promise<TabChange>, tags: () => Promise<Readonly<Record<string, readonly string[]>>> }} RowIcon
 *   — a row's icon, picked as it is named: the emoji at hand; the icon now; how one its name cannot hold — Lucide's — is
 *   kept, or taken back; the words Lucide's icons are found by
 * @typedef {{ label: string, keeps: boolean, icon: string | undefined }} Naming
 *   — a row's name as herdr is to hold it, and whether the viewer keeps an icon for it: which — none: no icon
 */

/**
 * The name a tab was given: none for a tab nobody named — herdr names it by its place among its workspace's tabs, anew
 * as it is moved; the number it was opened with stays.
 * @param {import('../model/herdr.js').HerdrWorkspace} workspace
 * @param {import('../model/herdr.js').HerdrTab} tab
 * @returns {string}
 */
export function givenName(workspace, tab) {
  return tab.label === String(workspace.tabs.findIndex((one) => one.id === tab.id) + 1) ? '' : tab.label;
}

/**
 * The button ahead of a tab's name box that puts its session's id ahead of the name — the id on it: pressed, the name
 * goes with the id. Pressing it leaves the box focused, the naming going on.
 * @param {{ prefix: string, pressed: boolean, className: string }} how — pressed: the name had the id ahead of it
 * @returns {{ element: HTMLButtonElement, on: () => boolean }}
 */
export function idPrefixToggle({ prefix, pressed, className }) {
  const button = h('button', { className: `herdr-id-prefix ${className}`, text: prefix, title: `The session's id ahead of the name: ${prefix} …`, attrs: { type: 'button', 'aria-pressed': String(pressed) } });
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true')));
  return { element: button, on: () => button.getAttribute('aria-pressed') === 'true' };
}

/**
 * What a name is asked with (askName).
 * @typedef {object} NameAsked
 * @property {HTMLElement} within what the box stands in, open over the page until a click elsewhere (overlays.js)
 * @property {() => Promise<{ ok: boolean }> | undefined} send sends the name typed; none when it is as it was
 * @property {string} refused told by the box when the name was not taken
 */

/**
 * Asks for a name in a box put in the page: the name it holds is selected, to be typed over. Enter sends it; Escape or a
 * click elsewhere leaves it as it was — but not a click while it is on its way: the box stays to tell when it was not
 * taken.
 * @param {HTMLInputElement} box
 * @param {NameAsked} asked
 * @param {import('./overlays.js').Overlays} overlays
 */
export function askName(box, { within, send, refused }, overlays) {
  const close = () => overlays.close(within);
  box.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || box.disabled) return;
    event.preventDefault();
    const sent = send();
    if (sent === undefined) return close();
    box.disabled = true;
    overlays.open(within, { closesOn: 'escape' });
    void sent.then(({ ok }) => {
      if (ok) return close();
      // left meanwhile, there is no one to tell
      if (!box.isConnected) return;
      overlays.open(within, { closesOn: 'click' });
      box.classList.add('failed');
      box.title = refused;
      box.disabled = false;
      box.focus();
    });
  });
  box.focus();
  box.select();
}

/**
 * A row's name in herdr and the icon the viewer keeps for it with an icon picked: an emoji goes ahead of the name; one
 * of Lucide's — or none — is kept by the viewer, the name holding no emoji then.
 * @param {string} name — without an emoji ahead of it
 * @param {string | undefined} chosen — as kept (model/icon-choice.js); none: no icon
 * @returns {Naming}
 */
export function withIcon(name, chosen) {
  return chosen !== undefined && parseIcon(chosen)?.kind === 'emoji' ? { label: labelWithIcon(chosen, name), keeps: false, icon: undefined } : { label: labelWithIcon(undefined, name), keeps: true, icon: chosen };
}

/**
 * Names a row: herdr renames it unless its name stays as it is, then the viewer keeps the icon it holds for it.
 * @param {{ label: string, icon: RowIcon | undefined, rename: (label: string) => Promise<TabChange> }} subject
 * @param {Naming} naming
 * @returns {Promise<TabChange>} — herdr's renaming
 */
export async function renameWith(subject, naming) {
  const outcome = naming.label === subject.label ? /** @type {TabChange} */ ({ ok: true }) : await subject.rename(naming.label);
  if (outcome.ok && naming.keeps && subject.icon !== undefined) await subject.icon.setIcon(naming.icon);
  return outcome;
}

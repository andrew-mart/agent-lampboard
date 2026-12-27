// @ts-check
// Names typed for herdr's tabs, workspaces and groups, and icons picked for its workspaces: from the sidebar and from the tab
// bar alike. What a tab's name is made of is told in model/tab-name.js.
import { whyNotDone } from '../model/herdr-commands.js';
import { parseIcon } from '../model/icon-choice.js';
import { labelWithIcon, splitTabIcon } from '../model/tab-icon.js';
import { workspaceHue } from '../model/workspace-color.js';
import { h, isEnterMeant } from './dom.js';
import { forWorkspace, openIconPalette } from './icon-picker.js';

/**
 * What a name is asked with (askName).
 * @typedef {object} NameAsked
 * @property {import('./overlays.js').OpenOverlay} within what the box stands in, open until a click elsewhere
 * @property {() => Promise<import('../model/herdr-commands.js').Done> | undefined} send sends the name typed; none when it is as it was
 * @property {string} refused told by the box when herdr did not take the name
 */

/**
 * Asks for a name in a box put in the page: the name it holds is selected, to be typed over. Enter sends it; Escape or a
 * click elsewhere leaves it as it was — but not a click while it is on its way: the box stays to tell when it was not
 * taken.
 * @param {HTMLInputElement} box
 * @param {NameAsked} asked
 */
export function askName(box, { within, send, refused }) {
  box.addEventListener('keydown', (event) => {
    if (!isEnterMeant(event) || box.disabled) return;
    event.preventDefault();
    const sent = send();
    if (sent === undefined) return within.close();
    box.disabled = true;
    void within.keepOpen(sent).then((outcome) => {
      if (outcome.ok) return within.close();
      // left meanwhile, there is no one to tell
      if (!within.isOpen()) return;
      box.classList.add('failed');
      box.title = whyNotDone(outcome, refused);
      box.disabled = false;
      box.focus();
    });
  });
  box.focus();
  box.select();
}

/**
 * The button ahead of a tab's name box that puts its session's id ahead of the name — the id on it: pressed, the name
 * goes with the id. Pressing it leaves the box focused, the naming going on.
 * @param {ReturnType<typeof import('../model/tab-name.js').tabNaming>} naming
 * @param {string} className
 * @returns {{ elements: HTMLElement[], isOn: () => boolean }} — elements: none for a tab with no session running in it
 */
export function idToggle({ id, now }, className) {
  if (id === undefined) return { elements: [], isOn: () => false };
  const button = h('button', { className: `herdr-id-prefix ${className}`, text: id, title: `The session's id ahead of the name: ${id} …`, attrs: { type: 'button', 'aria-pressed': String(now.hasId) } });
  const isOn = () => button.getAttribute('aria-pressed') === 'true';
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', () => button.setAttribute('aria-pressed', String(!isOn())));
  return { elements: [button], isOn };
}

/**
 * Names a workspace, and marks it with the icon picked for it, if one was. An emoji goes ahead of the name in herdr; one of
 * Lucide's — or none — is kept by the viewer, and the name holds no emoji then.
 * @param {import('../model/herdr-commands.js').CarryOut} carryOut
 * @param {import('../model/herdr.js').HerdrWorkspace} workspace
 * @param {string} words — its name without an emoji ahead of it
 * @param {import('./icon-picker.js').Picked} [picked] - none: the emoji ahead of its name, if there is one, stays
 * @returns {Promise<import('../model/herdr-commands.js').Done> | undefined} — none: all of it is as it was
 */
export function nameWorkspace(carryOut, { id, label }, words, picked) {
  const emoji = picked === undefined ? splitTabIcon(label).icon : emojiOf(picked.icon);
  const isKept = picked !== undefined && emoji === undefined;
  const named = labelWithIcon(emoji, words);
  const isRenamed = named !== label;
  if (!isRenamed && !isKept) return undefined;
  const change = async () => {
    /** @type {import('../model/herdr-commands.js').Done} */
    const outcome = isRenamed ? await carryOut('renameWorkspace', { workspace: id, label: named }) : { ok: true };
    if (outcome.ok && isKept) await carryOut('setWorkspaceIcon', { workspace: id, icon: picked.icon ?? null });
    return outcome;
  };
  return change();
}

/** @param {string | undefined} icon — as kept (model/icon-choice.js) @returns {string | undefined} — none for one of Lucide's */
function emojiOf(icon) {
  const read = icon === undefined ? undefined : parseIcon(icon);
  return read?.kind === 'emoji' ? read.emoji : undefined;
}

/**
 * A workspace's icons opened at what was pressed for them, no naming first: the one picked is the workspace's at once.
 * @param {HTMLElement} from
 * @param {import('../model/herdr.js').HerdrWorkspace} workspace
 * @param {object} how
 * @param {import('../model/herdr-commands.js').CarryOut} how.carryOut
 * @param {readonly string[]} how.recentIcons - those picked last, the latest first
 * @param {string | undefined} how.of - herdr's tab that the page shows, which they go with
 * @param {() => void} how.onDone - one was picked, and herdr has answered
 * @param {(by: import('./overlays.js').ClosedBy) => void} how.onAway - they are put away, none picked
 * @param {import('./overlays.js').Overlays} overlays
 */
export function pickWorkspaceIcon(from, workspace, { carryOut, recentIcons, of, onDone, onAway }, overlays) {
  /** @param {string | undefined} icon */
  const mark = async (icon) => {
    await nameWorkspace(carryOut, workspace, splitTabIcon(workspace.label).name, { icon });
    onDone();
  };
  openIconPalette(forWorkspace(recentIcons), { from, hue: String(workspaceHue(workspace.label)), of, onChoose: (icon) => void mark(icon), onAway }, overlays);
}

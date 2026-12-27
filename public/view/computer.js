// @ts-check
// The viewer's computer, as far as the page shows it and has it do things: how busy it is, its files and folders opened there
// or in VS Code in the browser, and its power.
import { parseMachine } from '../model/machine.js';
import { vscodeAddress } from '../model/vscode.js';
import { parseSystemProcesses, parseSystemUsage } from '../model/system-usage.js';
import { answerMs, askViewer, refusalIn, tellViewer, viewerBackEvent } from './ask-viewer.js';
import { h } from './dom.js';
import { createEditorOpener, createPlaceFinder } from './editor-opener.js';
import { iconButton } from './icon-button.js';
import { icon } from './icons.js';
import { onComputer } from './on-computer.js';
import { createRetry } from './retry.js';

/**
 * @typedef {import('../model/machine.js').Machine} Machine
 * @typedef {{ folder: string } | { path: string, line: number | undefined }} VsCodeTarget
 * @typedef {ReturnType<typeof createComputer>} Computer
 */

/**
 * What the viewer says of its computer. It is asked until it has told: a page opened out of its reach learns that once the
 * viewer is back.
 * @returns {Promise<Machine>}
 */
export function askForMachine() {
  return new Promise((resolve) => {
    const ask = async () => {
      const machine = parseMachine(await askViewer('/api/machine', {}, { withinMs: answerMs }));
      if (machine === undefined) return retry.later();
      window.removeEventListener(viewerBackEvent, retry.now);
      resolve(machine);
    };
    const retry = createRetry(() => void ask());
    window.addEventListener(viewerBackEvent, retry.now);
    void ask();
  });
}

/**
 * How busy it is, and with what; nothing while the viewer does not tell.
 * @type {{
 *   read: import('./polling.js').Ask<import('../model/system-usage.js').SystemUsage>,
 *   readProcesses: import('./system-meters.js').ReadProcesses,
 *   everyMs: number,
 * }} — readProcesses: the busiest with a resource first; everyMs: it is asked again so often while it shows
 */
const load = {
  read: async (patience) => parseSystemUsage(await askViewer('/api/system', {}, patience)),
  readProcesses: async (by, patience) => parseSystemProcesses(await askViewer('/api/system/processes', { by }, patience)),
  everyMs: 3000,
};

/** @param {Promise<Machine>} machine — what the viewer says of it, once it has */
export function createComputer(machine) {
  // whether the browser is there or elsewhere is found out once for the page
  const places = createPlaceFinder(machine);
  const openVsCode = createVsCodeOpener(places);
  const hasVsCode = machine.then(({ vscode }) => vscode);
  return {
    load,
    /** What a file is opened with outside the page (file-elsewhere.js). */
    file: {
      editor: createEditorOpener(machine, places),
      /** @type {Promise<import('./file-elsewhere.js').OpenInVsCode | undefined>} */
      vscode: hasVsCode.then((has) => (has ? (path, line) => openVsCode({ path, line }) : undefined)),
      fileManager: { places, show: (/** @type {string} */ path) => showInFileManager({ path }) },
    },
    /**
     * What opens the folder of a session, or of a terminal, outside the page: in VS Code, if the viewer runs it; and, from a
     * browser on the computer, in its file manager.
     * @param {() => string | undefined} folder — as it is by the press: /cd moves a session's
     */
    folderButtons(folder) {
      const inVsCode = iconButton('head-vscode', 'code', "Open the session's folder in VS Code");
      inVsCode.hidden = true;
      void hasVsCode.then((has) => {
        inVsCode.hidden = !has;
      });
      inVsCode.addEventListener('click', () => {
        const now = folder();
        if (now !== undefined) openVsCode({ folder: now });
      });
      const inFileManager = iconButton('head-file-manager', 'folder-open', "Open the session's folder in the computer's file manager");
      onComputer(inFileManager, places, () => {
        const now = folder();
        if (now !== undefined) showInFileManager({ folder: now });
      });
      return { inVsCode, inFileManager };
    },
    powerButtons: () => powerButtons(machine),
  };
}

/** A folder opened in the computer's file manager, or a file shown there in its folder. @param {{ folder: string } | { path: string }} target */
function showInFileManager(target) {
  void tellViewer('/api/folder/open', target);
}

/**
 * VS Code opened at a session's folder, or at a file's project with the file at its line: from a browser on the viewer's
 * computer the computer's own — its settings, extensions and keys — anywhere else VS Code in the browser.
 * @param {import('./editor-opener.js').PlaceFinder} places
 * @returns {(target: VsCodeTarget) => void}
 */
function createVsCodeOpener(places) {
  /**
   * Where the browser is, as last known: a press opens what is for there at once, as a browser lets a page open a tab only then.
   * @type {import('../model/machine.js').EditorReach}
   */
  let known = 'unknown';
  void places.known().then((place) => {
    known = place;
  });
  /** @param {VsCodeTarget} target */
  const open = (target) => {
    if (known !== 'same') return openWebVsCode(target);
    void openDesktopVsCode(target).then((started) => {
      if (!started) openWebVsCode(target);
    });
  };
  return (target) => {
    if (known !== 'unknown') return open(target);
    void places.find().then((place) => {
      known = place;
      open(target);
    });
  };
}

/**
 * The computer's own VS Code opened by the viewer: at a folder, or at a file's project with the file at its line.
 * @param {VsCodeTarget} target
 * @returns {Promise<boolean>} — whether it started
 */
async function openDesktopVsCode(target) {
  return refusalIn(await tellViewer('/api/vscode/desktop', target)) === undefined;
}

/**
 * VS Code in the browser, in a tab of its own: at a folder, or at a file's project — the viewer finds it and sends the
 * tab on — with the file at its line.
 * @param {VsCodeTarget} target
 */
function openWebVsCode(target) {
  if ('folder' in target) {
    window.open(vscodeAddress(target.folder), '_blank', 'noopener');
    return;
  }
  const asked = new URLSearchParams({ path: target.path, ...(target.line === undefined ? {} : { line: String(target.line) }) });
  window.open(`/api/vscode/open?${asked}`, '_blank', 'noopener');
}

/**
 * What the page may do with the viewer's computer, in the order of the menu; phrase: the words of it, in the middle of
 * a sentence.
 * @type {readonly Readonly<{ action: 'sleep' | 'hibernate', phrase: (computer: string) => string }>[]}
 */
const powerActions = [
  { action: 'sleep', phrase: (computer) => `put ${computer} to sleep` },
  { action: 'hibernate', phrase: (computer) => `hibernate ${computer}` },
];

/**
 * The viewer's computer put to sleep or hibernated from the view menu — only what the viewer's machine reply names it for.
 * @param {Promise<Machine>} machine
 */
function powerButtons(machine) {
  const group = h('span', { className: 'head-power', attrs: { hidden: '' } });
  void machine.then((viewer) => {
    for (const { action, phrase } of powerActions) {
      const computer = viewer[action];
      if (computer !== undefined) group.append(powerButton(viewer.instance, action, phrase(computer)));
    }
    if (group.childElementCount === 0) return group.remove();
    group.hidden = false;
  });
  return group;
}

/**
 * @param {string} instance — the run of the viewer the page is of
 * @param {'sleep' | 'hibernate'} action
 * @param {string} phrase
 */
function powerButton(instance, action, phrase) {
  const sentence = `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}`;
  const title = `${sentence}…`;
  const button = h('button', { className: `icon-button head-${action}`, title, attrs: { type: 'button', 'aria-label': title } }, [icon(action), h('span', { className: 'head-tool-label', text: title })]);
  button.addEventListener('click', () => {
    if (!window.confirm(`${sentence}?\n\nAll work on this PC will pause. The viewer will disconnect until the PC wakes up.`)) return;
    button.disabled = true;
    void tellViewer(`/api/${action}`, { instance, confirm: true }).then((answer) => {
      button.disabled = false;
      // a computer falling asleep takes the connection with it: no answer is what success looks like from another device
      if (answer !== undefined && refusalIn(answer) !== undefined) window.alert(`Could not ${phrase}. The viewer's log may tell why.`);
    });
  });
  return button;
}

// @ts-check
// The file in the side panel opened outside the page, by buttons in the panel's head: at its line in the editor of the
// viewer's computer, or in VS Code in the browser, and in its folder in the computer's file manager. What is on the
// viewer's computer opens from a browser there alone: one elsewhere has no such button, and one not known to be there
// finds out on the press.
import { h } from './dom.js';
import { onComputer } from './on-computer.js';
import { panelButton } from './panel-button.js';

/**
 * @typedef {import('./file-links.js').FileTarget} FileTarget
 * @typedef {{ places: import('./editor-opener.js').PlaceFinder, show: (path: string) => void }} FileManager — where the
 *   browser is; show: a file shown in its folder in the computer's file manager
 * @typedef {(path: string, line: number | undefined) => void} OpenInVsCode — a file opened in VS Code in the browser at
 *   its line, in its project's folder, in a tab of its own
 */

/** Why the editor did not open the file. */
/** @type {Readonly<Record<string, string>>} */
const editorRefusals = {
  'not-a-file': 'The editor did not open it: the file is not there.',
  'no-project': 'The editor did not open it: there is no project folder (.sln, .slnx or .git) above the file.',
  'not-started': "The editor did not start: check the viewer's --editor-command.",
  'no-editor': 'The viewer has no editor to open files in.',
  'runs-it': 'The editor did not open it: the program set for this kind of file runs it, and none is set to edit it.',
};
const elsewhere = "The editor opens on the viewer's computer, and this browser is on another one.";
const keptOut =
  'This browser keeps the page from the apps on this computer, so it cannot tell whether the viewer runs here. Allow “Apps on device” (in older Chrome, “Local network access”) for this site — the icon left of the address — and press the button again.';

/**
 * @param {object} parts
 * @param {import('./editor-opener.js').EditorOpener} parts.editor — opens a file at a line in the editor of the viewer's
 *   computer, from a browser there
 * @param {Promise<OpenInVsCode | undefined>} parts.vscode — none when the viewer runs no VS Code
 * @param {FileManager} parts.fileManager
 * @param {(message: string) => void} parts.say — a word to the reader
 * @returns {{ buttons: readonly HTMLElement[], show: (target: FileTarget | undefined) => void }} — show: the buttons for
 *   this file, none for no file
 */
export function createFileElsewhere({ editor, vscode, fileManager, say }) {
  const inEditor = panelButton('external', 'Open in the editor at this line', 'panel-editor');
  const inVsCode = panelButton('code', "Open in VS Code at this line, in the file's project", 'panel-vscode');
  const inFolder = panelButton('folder-open', "Show the file in its folder, in the computer's file manager", 'panel-folder');
  // the button's own to show or hide by where the browser is (on-computer.js): over no file, its slot is out of sight
  const inFolderSlot = h('span', { className: 'panel-folder-slot' }, [inFolder]);
  /** @type {FileTarget | undefined} */
  let file;
  /** Once the viewer told whether it runs VS Code: a browser lets a page open a tab only straight from a press. */
  /** @type {OpenInVsCode | undefined} */
  let openInVsCode;
  void vscode.then((open) => {
    openInVsCode = open;
  });

  /** @param {import('../model/machine.js').EditorReach} reach */
  const offerEditor = (reach) => {
    inEditor.hidden = reach !== 'same' && reach !== 'unknown' && reach !== 'blocked';
    inEditor.title = reach === 'same' ? 'Open in the editor at this line' : "Open in the editor at this line — first checks that this browser is on the viewer's computer";
  };
  inEditor.addEventListener('click', async () => {
    const target = file;
    if (target === undefined) return;
    const known = await editor.reach();
    const reach = known === 'unknown' ? await editor.check() : known;
    offerEditor(reach);
    if (reach !== 'same') {
      say(reach === 'blocked' ? keptOut : elsewhere);
      return;
    }
    const reply = await editor.open(target.path, target.line ?? 1);
    if (!reply.ok) say(editorRefusals[reply.error] ?? 'The viewer did not answer.');
  });
  inVsCode.addEventListener('click', () => {
    if (file !== undefined) openInVsCode?.(file.path, file.line);
  });
  onComputer(inFolder, fileManager.places, () => {
    if (file !== undefined) fileManager.show(file.path);
  });

  /** @param {FileTarget | undefined} target */
  const show = (target) => {
    file = target;
    inFolderSlot.hidden = target === undefined;
    if (target === undefined) {
      inEditor.hidden = true;
      inVsCode.hidden = true;
      return;
    }
    void editor.reach().then((reach) => {
      if (file === target) offerEditor(reach);
    });
    void vscode.then((open) => {
      if (file === target) inVsCode.hidden = open === undefined;
    });
  };
  show(undefined);
  return { buttons: [inEditor, inVsCode, inFolderSlot], show };
}

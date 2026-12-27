// @ts-check
// The "Agent Lampboard" shortcut on the desktop or in the Start menu (Windows only).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { verbatim } from '../server/powershell.js';

const run = promisify(execFile);

/**
 * A copy of the package in the npx cache is temporary: npm may delete it, and a shortcut to it would stop working.
 * @param {string} scriptPath — path to the command's entry script
 * @returns {boolean}
 */
export function isTemporaryInstall(scriptPath) {
  return /[\\/]_npx[\\/]/.test(scriptPath);
}

/**
 * Arguments as one line, for Windows to take apart into the same ones (CommandLineToArgvW). A quote within one has a backslash
 * before it, and two backslashes stand for one where a quote follows, be it the closing one; elsewhere each is itself.
 * @param {readonly string[]} args
 * @returns {string}
 */
export function commandLine(args) {
  const quoted = (/** @type {string} */ arg) => `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&')}"`;
  return args.map((arg) => (/^[^\s"]+$/.test(arg) ? arg : quoted(arg))).join(' ');
}

/**
 * A shortcut that runs node: its window is minimized, the console only flashes in the taskbar. Windows provides the folder
 * (the desktop may be relocated, e.g. to OneDrive).
 * @param {{ args: readonly string[], iconPath: string, workingDir: string, folder: 'Desktop' | 'Programs' }} options — args:
 *   what node is given
 * @returns {Promise<string>} — path to the created shortcut
 */
export async function installShortcut({ args, iconPath, workingDir, folder }) {
  const script = [
    `$folder = [Environment]::GetFolderPath('${folder}')`,
    "$link = Join-Path $folder 'Agent Lampboard.lnk'",
    '$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)',
    `$shortcut.TargetPath = ${verbatim(process.execPath)}`,
    `$shortcut.Arguments = ${verbatim(commandLine(args))}`,
    `$shortcut.WorkingDirectory = ${verbatim(workingDir)}`,
    `$shortcut.IconLocation = ${verbatim(iconPath)}`,
    "$shortcut.Description = 'Agent Lampboard — Claude Code, Codex, and Antigravity CLI in the browser'",
    '$shortcut.WindowStyle = 7',
    '$shortcut.Save()',
    'Write-Output $link',
  ].join('; ');
  const { stdout } = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
  return stdout.trim();
}

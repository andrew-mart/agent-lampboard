// @ts-check
// A program started by its name or its path, its input and output the viewer's. On Windows it may be a .cmd — .NET's
// tools are, npm's too — which takes the system's shell to start, and is told by its whole path: started by its name
// alone, in quotes, it takes the folder it is started in for its own.
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, extname, join } from 'node:path';

/** What a program's file may end with on Windows, the first found taken. */
const programKinds = ['.exe', '.cmd', '.bat'];

/** On Windows the child may be the shell running the program. Stop both.
 * @param {import('node:child_process').ChildProcess} child
 */
export function endTree(child) {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined);
  else child.kill('SIGKILL');
}

/**
 * @param {readonly string[]} command — the program, and its arguments
 * @param {{ folder: string, env: NodeJS.ProcessEnv }} where — folder: it is started in; env: its variables, and the PATH
 *   it is looked for on
 * @returns {import('node:child_process').ChildProcessWithoutNullStreams}
 */
export function startProgram([name = '', ...args], { folder, env }) {
  const program = process.platform === 'win32' ? windowsProgram(name, env) : name;
  const how = { cwd: folder, env, windowsHide: true };
  if (process.platform !== 'win32' || !/\.(?:cmd|bat)$/i.test(program)) return spawn(program, args, how);
  const line = [program, ...args].map((part) => `"${part}"`).join(' ');
  return spawn(env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { ...how, windowsVerbatimArguments: true });
}

/**
 * @param {string} name
 * @param {NodeJS.ProcessEnv} env
 * @returns {string} — its file's whole path; the name as it is when there is none
 */
function windowsProgram(name, env) {
  const files = extname(name) === '' ? programKinds.map((kind) => `${name}${kind}`) : [name];
  if (/[\\/]/.test(name)) return files.find((file) => existsSync(file)) ?? name;
  // of variables whose names differ in case alone node gives the program the first in order: it is looked for on that one
  const [variable = 'PATH'] = Object.keys(env).filter((one) => one.toUpperCase() === 'PATH').sort();
  const path = env[variable] ?? '';
  const folders = path.split(delimiter).filter((folder) => folder !== '');
  return folders.flatMap((folder) => files.map((file) => join(folder, file))).find((file) => existsSync(file)) ?? name;
}

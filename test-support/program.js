// @ts-check
import { writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { tempDir } from './temp-dir.js';

/**
 * A script of Node's as a program of its own, for whatever is told a program by its path alone.
 * @param {string} script - its whole path
 * @returns {Promise<string>} — the program's
 */
export async function programOf(script) {
  const program = join(tempDir('program-'), basename(script, extname(script)));
  if (process.platform === 'win32') {
    await writeFile(`${program}.cmd`, `@"${process.execPath}" "${script}" %*\r\n`);
    return `${program}.cmd`;
  }
  await writeFile(program, `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`, { mode: 0o755 });
  return program;
}

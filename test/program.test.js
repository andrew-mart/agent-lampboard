import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { tempDir } from '../test-support/temp-dir.js';
import { startProgram } from '../server/program.js';

/** What a program says, started. @param {readonly string[]} command @param {string} folder @param {NodeJS.ProcessEnv} env */
const said = (command, folder, env) =>
  new Promise((done) => {
    const child = startProgram(command, { folder, env });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.once('error', (error) => done(error.message));
    child.once('close', () => done(out.trim()));
  });

// On Windows a tool is often a .cmd beside what it runs — .NET's are — found by its name alone among the PATH's folders,
// a space in their names: it finds what is beside it, not in the folder it is started in, and takes its arguments. Of
// two PATHs, in different case, it is looked for on the one node gives the program
test('startProgram_Should_RunCmdFoundByName_BesideWhatItRuns', { skip: process.platform !== 'win32' }, async () => {
  const tools = join(tempDir('ccw-tools-'), 'my tools');
  const work = tempDir('ccw-work-');
  await mkdir(tools);
  await writeFile(join(tools, 'beside.txt'), 'found');
  await writeFile(join(tools, 'look.cmd'), '@echo off\r\ntype "%~dp0beside.txt"\r\necho  %*\r\n');
  const env = { Path: '', ...process.env, PATH: ['', tools, process.env.PATH].join(delimiter) };

  assert.deepEqual([await said(['look', '--stdio'], work, env), await said([join(tools, 'look.cmd'), '--stdio'], work, env)], ['found "--stdio"', 'found "--stdio"']);
});

// A program that is not there is told by its name, not by the shell's words
test('startProgram_Should_TellProgramThatIsNotThere', async () => {
  assert.equal(await said(['no-such-language-server', '--stdio'], tempDir('ccw-work-'), process.env), 'spawn no-such-language-server ENOENT');
});

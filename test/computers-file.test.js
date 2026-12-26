import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { tempDir } from '../test-support/temp-dir.js';
import { parseComputers, readComputers } from '../cli/computers.js';

const home = tempDir('computers-home-');
const pc = { name: 'PC', folders: ['D:/', 'C:\\Users\\ann'], viewer: 'http://127.0.0.1:7788' };

/** @param {unknown} settings */
const parsed = (settings) => parseComputers(JSON.stringify(settings), home);

test('Each computer is read with its folders, the address of its viewer and the way to it', () => {
  const direct = { ...pc, viewer: 'https://viewer.example.com/', headers: { 'CF-Access-Client-Id': 'a1.access' } };

  assert.deepEqual(parsed([direct, { ...pc, tunnel: 7789 }, { ...pc, tunnel: '~/pc.sock' }]), {
    ok: true,
    computers: [
      { name: 'PC', folders: ['D:/', 'C:\\Users\\ann'], viewer: { origin: 'https://viewer.example.com', host: 'viewer.example.com' }, tunnel: undefined, headers: { 'CF-Access-Client-Id': 'a1.access' } },
      { name: 'PC', folders: ['D:/', 'C:\\Users\\ann'], viewer: { origin: 'http://127.0.0.1:7788', host: '127.0.0.1:7788' }, tunnel: { port: 7789 }, headers: {} },
      { name: 'PC', folders: ['D:/', 'C:\\Users\\ann'], viewer: { origin: 'http://127.0.0.1:7788', host: '127.0.0.1:7788' }, tunnel: { socketPath: join(home, 'pc.sock') }, headers: {} },
    ],
  });
});

test('What is wrong in the settings is told by the computer and the setting', () => {
  /** @type {readonly (readonly [unknown, RegExp])[]} */
  const cases = [
    [{ PC: pc }, /a list/],
    [['PC'], /computer 1/i],
    [[pc, { ...pc, name: ' ' }], /computer 2.*"name"/i],
    [[{ ...pc, folders: undefined }], /PC.*"folders"/],
    [[{ ...pc, folders: [] }], /PC.*"folders"/],
    // whose home folder it would be there is no telling
    [[{ ...pc, folders: ['~/projects'] }], /PC.*"folders".*~\/projects/],
    [[{ ...pc, folders: ['projects'] }], /PC.*"folders".*projects/],
    [[{ ...pc, viewer: undefined }], /PC.*"viewer"/],
    [[{ ...pc, viewer: '127.0.0.1:7788' }], /PC.*"viewer"/],
    [[{ ...pc, viewer: 'http://127.0.0.1:7788/#/a' }], /PC.*"viewer"/],
    [[{ ...pc, tunnel: 0 }], /PC.*"tunnel"/],
    [[{ ...pc, tunnel: 'pc.sock' }], /PC.*"tunnel"/],
    [[{ ...pc, headers: { Token: 1 } }], /PC.*"headers"/],
    [[{ ...pc, headers: { 'No good': 'x' } }], /PC.*"headers"/],
    [[{ ...pc, folder: 'D:/' }], /PC.*"folder"/],
  ];

  for (const [settings, told] of cases) {
    const read = parsed(settings);
    assert.match(read.ok ? 'read' : read.error, told, JSON.stringify(settings));
  }
  const broken = parseComputers('[{ "name": ', home);
  assert.match(broken.ok ? 'read' : broken.error, /JSON/);
});

// The settings folder has no such file until one is written: there are no other computers then
test('A settings file that is not there is none, unless it was asked for by name; one with a mistake is told by its path', async () => {
  const good = join(home, 'computers.json');
  const bad = join(home, 'bad.json');
  await writeFile(good, JSON.stringify([pc]));
  await writeFile(bad, '{}');
  const nowhere = join(home, 'nowhere.json');

  const read = await readComputers(good, { home, asked: 'by-default' });
  const mistaken = await readComputers(bad, { home, asked: 'by-default' });
  const missing = await readComputers(nowhere, { home, asked: 'by-name' });

  assert.deepEqual(read.ok && read.computers.map(({ name }) => name), ['PC']);
  assert.deepEqual(await readComputers(nowhere, { home, asked: 'by-default' }), { ok: true, computers: [] });
  assert.ok(!mistaken.ok && mistaken.error.includes(bad), JSON.stringify(mistaken));
  assert.ok(!missing.ok && missing.error.includes(nowhere), JSON.stringify(missing));
});

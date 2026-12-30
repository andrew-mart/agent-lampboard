import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { browsedProjectAt, changesByKey, changesOf, foldersIn, foldersThere, projectAt } from '../public/view/viewer-files.js';
import { createViewerByHand } from '../test-support/viewer-by-hand.js';

Object.assign(globalThis, { location: { origin: 'https://viewer.example' } });
/** What the viewer answers, by the address asked: out of its reach where there is nothing. @type {Record<string, unknown>} */
let told = {};
/** What it was asked. @type {string[]} */
let asked = [];
beforeEach(() => {
  told = {};
  asked = [];
});
globalThis.fetch = async (/** @type {string | URL | Request} */ address) => {
  asked.push(decodeURIComponent(String(address)));
  const answer = told[String(address).split('?')[0] ?? ''];
  if (answer === undefined) throw new TypeError('Failed to fetch');
  return Response.json(answer);
};

const entries = [{ name: 'shop', kind: 'folder' }, { name: 'notes.md', kind: 'file' }];

test('Of what is in a folder its folders alone are there to open a tab in', async () => {
  told = { '/api/dir': { ok: true, path: '/home/ann', entries, more: false } };

  assert.deepEqual(await foldersIn('/home/ann'), ['shop']);
});

test('Which folders are gone nobody can tell out of reach of the viewer', async () => {
  const outOfReach = await foldersThere(['/home/ann/shop']);
  told = { '/api/folders/existing': { existing: ['/home/ann/shop'] } };

  assert.deepEqual([outOfReach, await foldersThere(['/home/ann/shop', '/home/ann/gone'])], [undefined, ['/home/ann/shop']]);
});

test('A folder opened by its path is listed as the path was looked for, in the order chosen, apart from a project in the same folder', async () => {
  told = { '/api/browse': { ok: true, kind: 'folder', path: '/home/ann', entries, more: false } };
  const project = browsedProjectAt('/home/ann');

  const listing = await project.listFolder('/home/ann', 'modified');

  assert.deepEqual([listing?.ok, asked], [true, ['/api/browse?path=/home/ann&order=modified']]);
  assert.notEqual(project.key, projectAt('/home/ann').key);
});

test("A branch's changes are asked for by the key they were kept by as they were before, whatever they are of; by what is no such key there are none", async () => {
  /** @type {readonly Parameters<typeof changesOf>[0][]} */
  const places = [{ kind: 'session', id: 'a1c2a10b-1111-4222-8333-000000000001' }, { kind: 'pane', id: 'w1:p1' }, { kind: 'folder', id: 'D:/dev/shop' }];
  const way = { mode: /** @type {const} */ ('own'), folder: undefined, branch: undefined, since: undefined, after: undefined };
  for (const place of places) await changesByKey(changesOf(place).key)?.load(way);

  assert.deepEqual(asked, ['/api/changes?session=a1c2a10b-1111-4222-8333-000000000001&mode=own', '/api/changes?pane=w1:p1&mode=own', '/api/changes?folder=D:/dev/shop&mode=own']);
  assert.deepEqual(['', 'session:', 'tab:w1', 'D:/dev/shop'].map(changesByKey), [undefined, undefined, undefined, undefined]);
});

// A phone loses requests under way as its browser is put away: such a one neither ends nor fails, and whoever comes back to the review
// waits for what is being read
test("A branch's changes, and the work trees to begin with, are given up once nothing is heard of them for twenty seconds", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { fetch } = globalThis;
  t.after(() => Object.assign(globalThis, { fetch }));
  const viewer = createViewerByHand();
  const { load, trees } = changesOf({ kind: 'session', id: 'a1c2a10b-1111-4222-8333-000000000001' });
  void load({ mode: 'own', folder: undefined, branch: undefined, since: undefined, after: undefined });
  void trees();

  t.mock.timers.tick(19_000);
  const meanwhile = viewer.waiting();
  t.mock.timers.tick(2000);

  assert.deepEqual([meanwhile, viewer.waiting()], [['GET /api/changes', 'GET /api/work-trees'], []]);
});

test('Whose the lines of a version are is asked in the folder that the changes are of, and the commit behind one of them by what was told of it', async () => {
  const source = changesOf({ kind: 'session', id: 'a1c2a10b-1111-4222-8333-000000000001' });
  const way = { mode: /** @type {const} */ ('own'), folder: 'D:/dev/shop-feat', branch: 'feat', since: undefined, after: undefined };
  const { signal } = new AbortController();
  await source.loadBlame(way, { path: 'src/cart.js', commit: 'c1', isBefore: true }, signal);
  await source.loadBlame(way, { path: 'src/cart.js', commit: undefined, isBefore: false }, signal);
  await source.loadCommit(way, { sha: 'c1', author: 'Ann', time: 0, subject: 'Round the total', path: 'src/cart.js', oldPath: 'src/basket.js' });

  assert.deepEqual(asked, [
    '/api/changes/blame?folder=D:/dev/shop-feat&branch=feat&path=src/cart.js&commit=c1&before=1',
    '/api/changes/blame?folder=D:/dev/shop-feat&branch=feat&path=src/cart.js',
    '/api/changes/commit?folder=D:/dev/shop-feat&commit=c1&path=src/cart.js&old=src/basket.js',
  ]);
});

// It gives its language server twenty-five seconds, and eight more to a computer that may be asleep
test('A name is waited for as long as the viewer may take to look it up, longer than most of what it is told', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { fetch } = globalThis;
  t.after(() => Object.assign(globalThis, { fetch }));
  const viewer = createViewerByHand();
  const place = { name: 'now', path: '/home/ann/shop/clock.js', line: 1, column: 1, owner: /** @type {const} */ ('own'), role: /** @type {const} */ ('any'), text: 'now()' };
  void projectAt('/home/ann/shop').lookUp({ place, intent: 'uses' });

  t.mock.timers.tick(33_000);
  const meanwhile = viewer.waiting();
  t.mock.timers.tick(20_000);

  assert.deepEqual([meanwhile, viewer.waiting()], [['POST /api/names'], []]);
});

test('A file downloads in Safari from the app of a phone, which cannot save it itself', (t) => {
  const { transfer } = projectAt('/home/ann');
  const inBrowser = transfer.address('/home/ann/notes.md', 'file');
  Object.defineProperty(globalThis.navigator, 'standalone', { configurable: true, value: true });
  t.after(() => void Reflect.deleteProperty(globalThis.navigator, 'standalone'));

  const address = '/api/file/download?path=%2Fhome%2Fann%2Fnotes.md';
  assert.deepEqual([inBrowser, transfer.address('/home/ann/notes.md', 'file')], [address, `x-safari-https://viewer.example${address}`]);
});

/** The browser's request that tells how much of it has gone: answered at once, seven bytes sent before that. */
class Upload extends EventTarget {
  upload = new EventTarget();
  /** @type {unknown} */
  response = null;
  status = 0;
  /** @type {string[]} */
  how = [];
  /** @param {string} method @param {string} address */
  open(method, address) {
    this.how.push(method, decodeURIComponent(address));
  }
  /** @param {string} name @param {string} value */
  setRequestHeader(name, value) {
    this.how.push(`${name}: ${value}`);
  }
  send() {
    asked.push(this.how.join(' '));
    this.upload.dispatchEvent(Object.assign(new Event('progress'), { loaded: 7 }));
    const answer = told['/api/file/upload'];
    if (answer !== undefined) Object.assign(this, { response: answer, status: 200 });
    this.dispatchEvent(new Event('loadend'));
  }
  /** Given up by the page, it ends with nothing. */
  abort() {
    this.dispatchEvent(new Event('loadend'));
  }
}

test("A file is uploaded as the page's own, how much has gone told, and takes the place of one there only if its user says so", async (t) => {
  Object.assign(globalThis, { XMLHttpRequest: Upload });
  t.after(() => void Reflect.deleteProperty(globalThis, 'XMLHttpRequest'));
  const { transfer } = projectAt('/home/ann');
  const file = new File(['A shop.'], 'README.md');
  /** @type {number[]} */
  const gone = [];
  const upload = (/** @type {'keep' | 'replace'} */ existing) => transfer.upload('/home/ann', file, 'README.md', existing, (sent) => void gone.push(sent));

  const lost = await upload('keep');
  told = { '/api/file/upload': { ok: true, path: '/home/ann/README.md', size: 7 } };
  const replaced = await upload('replace');

  const [address, headers] = ['POST /api/file/upload?folder=/home/ann&name=README.md', 'Content-Type: application/octet-stream X-Viewer: 1'];
  assert.deepEqual([lost.ok, replaced.ok, gone], [false, true, [7, 7]]);
  assert.deepEqual(asked, [`${address} ${headers}`, `${address}&replace=1 ${headers}`]);
});

// The files picked go one after another: one lost on its way would hold up all those behind it. A proxy may take the whole of
// one before the viewer gets any of it, which takes as long once more
for (const { what, event, after, givenUpAfter } of [
  { what: 'no part of which has gone', event: 'loadstart', after: 1, givenUpAfter: 2 * 60_000 - 1 },
  { what: 'half gone in two minutes', event: 'progress', after: 119_999, givenUpAfter: 2 * 60_000 },
  { what: 'all gone in two minutes', event: 'load', after: 119_999, givenUpAfter: 4 * 60_000 - 1 },
]) {
  test(`A file ${what} is given up once nothing more is heard of it for ${Math.round(givenUpAfter / 60_000)} minutes`, async (t) => {
    /** @type {Upload[]} */
    const sent = [];
    class Lost extends Upload {
      send() {
        sent.push(this);
      }
    }
    Object.assign(globalThis, { XMLHttpRequest: Lost });
    t.after(() => void Reflect.deleteProperty(globalThis, 'XMLHttpRequest'));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    const passes = async (/** @type {number} */ ms) => {
      now += ms;
      t.mock.timers.tick(ms);
      await new Promise((done) => setImmediate(done));
    };
    /** @type {unknown[]} */
    const outcomes = [];
    void projectAt('/home/ann').transfer.upload('/home/ann', new File(['A shop.'], 'README.md'), 'README.md', 'keep', () => undefined).then((outcome) => outcomes.push(outcome));

    await passes(after);
    sent[0]?.upload.dispatchEvent(Object.assign(new Event(event), { loaded: 3 }));
    await passes(givenUpAfter - 1);
    const meanwhile = [...outcomes];
    await passes(1);

    assert.deepEqual([meanwhile, outcomes], [[], [{ ok: false, error: 'no-answer' }]]);
  });
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../test-support/temp-dir.js';
import { watchCsharpLoading } from '../server/csharp-loading.js';
import { typescriptKind } from '../server/language-kinds.js';
import { createLanguageServers, hasWorkedIn } from '../server/language-servers.js';

/** @typedef {import('../public/model/name-lookup.js').NameIntent} NameIntent */
/** @typedef {import('../server/language-kinds.js').ServerKind} ServerKind */

const standIn = fileURLToPath(new URL('../test-support/stand-in-language-server.mjs', import.meta.url));

/**
 * C# read by the stand-in server: two projects, in the folder of the file.
 * @returns {ServerKind & { started: string[], ended: string[] }} — the folders a server was started in, and ended in
 */
function standInKind() {
  /** @type {string[]} */
  const started = [];
  /** @type {string[]} */
  const ended = [];
  return {
    started,
    ended,
    languageIds: { csharp: 'csharp' },
    runsProjectCode: true,
    mostRunning: 1,
    patienceMs: 0,
    projectOf: async (file) => ({
      key: dirname(file),
      plan: {
        command: [process.execPath, standIn],
        folder: dirname(file),
        env: {},
        opens: { method: 'solution/open', params: {} },
        configuration: () => null,
        loading: (onLoaded) => {
          started.push(dirname(file));
          const watch = watchCsharpLoading({ projects: 2, quietMs: 60_000, onLoaded });
          return { told: watch.told, stop: () => (ended.push(dirname(file)), watch.stop()) };
        },
      },
    }),
  };
}

/**
 * A folder of files, and language servers over it.
 * @param {import('node:test').TestContext} t
 * @param {Readonly<Record<string, string>>} files
 * @param {Partial<Parameters<typeof createLanguageServers>[0]>} [how]
 */
async function serving(t, files, how = {}) {
  // by the system's own name for it: a server answers with that
  const root = await realpath(tempDir('ccw-lsp-'));
  const write = async (/** @type {string} */ path, /** @type {string} */ text) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  };
  for (const [path, text] of Object.entries(files)) await write(path, text);
  const servers = createLanguageServers({ kinds: [], isWorkedIn: async () => true, idleMs: 60_000, answerMs: 20_000, retryMs: 60_000, mostUses: 100, ...how });
  t.after(() => servers.close());
  /**
   * A name looked up where it stands, by its number among the like in the file: found, or why not.
   * @param {NameIntent} intent @param {string} path @param {string} name @param {number} [nth]
   */
  const lookUp = async (intent, path, name, nth = 0, text = files[path] ?? '') => {
    const at = [...text.matchAll(new RegExp(`\\b${name}\\b`, 'g'))][nth]?.index ?? -1;
    const before = text.slice(0, at).split('\n');
    const found = await servers.lookUp({ intent, path: join(root, path), name, line: before.length, column: (before.at(-1)?.length ?? 0) + 1 });
    if (!found.ok) return found.error;
    const short = (/** @type {readonly import('../public/model/project.js').Match[]} */ ones) => ones.map((one) => `${one.path.slice(root.length + 1).replaceAll('\\', '/')}:${one.line}`);
    return { definitions: short(found.definitions), implementations: short(found.implementations), uses: short(found.uses) };
  };
  /** Looked up over and over until the server has read its project. @param {Parameters<typeof lookUp>} asked */
  const onceRead = async (...asked) => {
    for (let look = 0; look < 500; look++) {
      const found = await lookUp(...asked);
      if (found !== 'loading') return found;
      await new Promise((done) => setTimeout(done, 20));
    }
    return 'loading';
  };
  return { root, write, lookUp, onceRead, close: servers.close };
}

const shop = {
  'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
  'order.ts': 'export interface Priced {\n  total(): number;\n}\nexport class Order implements Priced {\n  total() {\n    return 1;\n  }\n}\n',
  'cart.ts': "import type { Priced } from './order.js';\nexport class Cart implements Priced {\n  total() {\n    return 2;\n  }\n}\n",
  'app.ts': "import { Order } from './order.js';\nimport { Cart } from './cart.js';\nimport type { Priced } from './order.js';\nexport const paid = new Order().total();\nexport const kept = new Cart().total();\nexport const sum = (one: Priced) => one.total();\n",
};

// TypeScript's own server tells a member from another class's by the same name: each call leads to its own, an
// interface's member to all that implement it — a call of theirs is a use of it too; a type's uses are its own, imports
// among them
test('languageServers_Should_TellMembersOfOneNameApart_InTypeScript', async (t) => {
  const kind = typescriptKind();
  assert.ok(kind);
  const { lookUp } = await serving(t, shop, { kinds: [kind] });

  assert.deepEqual(
    {
      order: await lookUp('definition', 'app.ts', 'total', 0),
      cart: await lookUp('definition', 'app.ts', 'total', 1),
      implementations: await lookUp('implementations', 'app.ts', 'total', 2),
      uses: await lookUp('uses', 'cart.ts', 'Cart'),
    },
    {
      order: { definitions: ['order.ts:5'], implementations: [], uses: [] },
      cart: { definitions: ['cart.ts:3'], implementations: [], uses: [] },
      implementations: { definitions: ['order.ts:2'], implementations: ['cart.ts:3', 'order.ts:5'], uses: ['app.ts:4', 'app.ts:5', 'app.ts:6', 'cart.ts:3', 'order.ts:5'] },
      uses: { definitions: ['cart.ts:2'], implementations: [], uses: ['app.ts:2', 'app.ts:5'] },
    },
  );
});

// Sessions write files all the time: a file looked up in again is read as it is on the disk now, and so are the others. A
// name that is not where the page has it — the text changed there and not saved — is not looked up at a wrong place
test('languageServers_Should_GoByFilesAsTheyAreOnTheDiskNow', async (t) => {
  const kind = typescriptKind();
  assert.ok(kind);
  const { lookUp, write } = await serving(t, shop, { kinds: [kind] });
  await lookUp('definition', 'cart.ts', 'Priced', 1);
  await lookUp('definition', 'app.ts', 'Cart', 1);
  const added = `// a cart\n\n${shop['cart.ts']}`;
  const moved = `// the app\n${shop['app.ts']}`;

  await write('cart.ts', added);
  await write('app.ts', moved);

  assert.deepEqual([await lookUp('definition', 'app.ts', 'Cart', 1), await lookUp('definition', 'app.ts', 'Cart', 1, moved)], ['moved', { definitions: ['cart.ts:4'], implementations: [], uses: [] }]);
});

const orders = { 'Order.cs': 'class Order\n{\n    Order Next;\n    Broken One;\n    Slow Two;\n}\nclass Slow\n{\n}' };

// A server that has not read its project yet would tell a part for the whole: the look-up says so, and does not wait. It
// goes by what the server reads, not by its word that it is ready; read, the project is there for the next look-ups
test('languageServers_Should_SayServerIsReading_UntilItHasReadAllProjects', async (t) => {
  const kind = standInKind();
  const { lookUp, onceRead, write } = await serving(t, orders, { kinds: [kind] });

  const first = await lookUp('uses', 'Order.cs', 'Order');
  await new Promise((done) => setTimeout(done, 400));
  const second = await lookUp('uses', 'Order.cs', 'Order');
  await write('read', '');
  const read = await onceRead('uses', 'Order.cs', 'Order');

  assert.deepEqual({ first, second, read, started: kind.started.length }, { first: 'loading', second: 'loading', read: { definitions: ['Order.cs:1'], implementations: [], uses: ['Order.cs:3'] }, started: 1 });
});

// Reading a C# project runs what its build files say: only where a session has worked is a server started
test('languageServers_Should_StartServerThatRunsProjectsCode_OnlyWhereSessionWorked', async (t) => {
  const kind = standInKind();
  const { lookUp } = await serving(t, { ...orders, 'notes.txt': 'Order' }, { kinds: [kind], isWorkedIn: async () => false });

  assert.deepEqual([await lookUp('uses', 'Order.cs', 'Order'), await lookUp('uses', 'notes.txt', 'Order'), kind.started], ['not-trusted', 'no-server', []]);
});

// A server that takes too long is not waited for, one that ends is not started over and over; what a look-up holds up is
// that look-up alone
test('languageServers_Should_SayServerIsSlowOrBroken', async (t) => {
  const kind = standInKind();
  const { onceRead, lookUp } = await serving(t, { ...orders, read: '' }, { kinds: [kind], answerMs: 200 });

  const slow = await onceRead('uses', 'Order.cs', 'Slow');
  const next = await lookUp('uses', 'Order.cs', 'Order');
  const broken = await lookUp('definition', 'Order.cs', 'Broken');
  const after = await lookUp('uses', 'Order.cs', 'Order');

  assert.deepEqual({ slow, next: typeof next, broken, after, started: kind.started.length }, { slow: 'slow', next: 'object', broken: 'failed', after: 'failed', started: 1 });
});

// A server holds its project in memory: one not asked for a while is stopped, and with too many of a kind the one asked
// longest ago — a server of another kind does not count
test('languageServers_Should_StopServersNotAsked_AndTheEarliestBeyondLimit', async (t) => {
  const idle = standInKind();
  const files = { 'a/Order.cs': orders['Order.cs'], 'a/read': '', 'b/Order.cs': orders['Order.cs'], 'b/read': '', 'c/Order.cs': orders['Order.cs'], 'c/read': '' };
  const resting = await serving(t, files, { kinds: [idle], idleMs: 2000 });
  await resting.onceRead('uses', 'a/Order.cs', 'Order');
  for (let look = 0; look < 1000 && idle.ended.length === 0; look++) await new Promise((done) => setTimeout(done, 20));

  const many = { ...standInKind(), mostRunning: 2 };
  const typescript = typescriptKind();
  assert.ok(typescript);
  const crowd = await serving(t, { ...files, 'cart.ts': 'class Cart {}' }, { kinds: [many, typescript] });
  for (const folder of ['a', 'b', 'a', 'c', 'a']) await crowd.onceRead('uses', `${folder}/Order.cs`, 'Order');
  await crowd.lookUp('uses', 'cart.ts', 'Cart');
  for (const folder of ['c', 'b']) await crowd.onceRead('uses', `${folder}/Order.cs`, 'Order');

  assert.deepEqual({ idle: [idle.started.length, idle.ended.length], many: many.started.map((folder) => folder.at(-1)).join('') }, { idle: [1, 1], many: 'abcb' });
});

// There would be nobody left to stop it
test('A look-up still at the disk as the viewer closes starts no server', async (t) => {
  const kind = standInKind();
  let closeNow = () => {};
  const { lookUp, close } = await serving(t, orders, { kinds: [kind], isWorkedIn: async () => (closeNow(), true) });
  closeNow = close;

  assert.deepEqual({ found: await lookUp('uses', 'Order.cs', 'Order'), started: kind.started }, { found: 'failed', started: [] });
});

// A folder may hold files of two languages, and be a project for one of them alone
test('Each language has a project of its own in a folder', async (t) => {
  const [none, typescript] = [{ ...standInKind(), projectOf: async () => undefined }, typescriptKind()];
  assert.ok(typescript);
  const { lookUp } = await serving(t, { ...orders, ...shop }, { kinds: [none, typescript] });

  const found = [await lookUp('uses', 'Order.cs', 'Order'), await lookUp('definition', 'app.ts', 'Cart', 1), await lookUp('uses', 'Order.cs', 'Order')];

  assert.deepEqual(found, ['no-project', { definitions: ['cart.ts:2'], implementations: [], uses: [] }, 'no-project']);
});

// A session has worked in a repository when it ran in it, or in a folder that holds it; one beside it has not
test('hasWorkedIn_Should_TakeRepositorysAndItsHoldersSessions', () => {
  const sessions = [{ cwd: 'D:\\dev\\shop\\api' }, { cwd: '/home/ann/work' }, { cwd: undefined }];

  assert.deepEqual(
    ['D:/dev/shop', 'd:/dev/shop/api', '/home/ann/work/site', 'D:/dev/shopping', '/home/ann'].map((folder) => hasWorkedIn(folder, sessions)),
    [true, true, true, false, true],
  );
});

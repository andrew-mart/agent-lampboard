import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookUpName } from '../public/model/name-lookup.js';

/** @typedef {import('../public/model/project.js').Match} Match */

/**
 * A project of files — by path, each its text — searched as the viewer searches it: every line with the word.
 * @param {Readonly<Record<string, string>>} files
 * @returns {(query: import('../public/model/project.js').SearchQuery) => Promise<import('../public/model/project.js').SearchFound>}
 */
const searching = (files) => async (query) => ({
  ok: true,
  root: 'D:\\dev\\shop',
  matches: Object.entries(files).flatMap(([path, text]) =>
    text.split('\n').flatMap((line, index) => (new RegExp(`(?<!\\w)${query.text}(?!\\w)`).test(line) ? [{ path: `D:\\dev\\shop\\${path.replaceAll('/', '\\')}`, line: index + 1, column: 1, text: line }] : [])),
  ),
  more: false,
});

/**
 * A name looked up from where it stands in one of the project's files.
 * @param {Readonly<Record<string, string>>} files
 * @param {string} from — `<name> <path>:<line>`; a member of another's, after its dot, has the dot before it
 * @param {'type' | 'any'} [role] - what it stands as
 */
async function lookedUp(files, from, role = 'any') {
  const [, dot, name = '', path = '', line = ''] = /^(\.?)(\S+) (\S+):(\d+)$/.exec(from) ?? [];
  const place = { name, path: `D:/dev/shop/${path}`, line: Number(line), column: 1, owner: dot === '' ? /** @type {const} */ ('own') : /** @type {const} */ ('other'), role, text: files[path] ?? '' };
  const found = await lookUpName({ askServer: async () => ({ ok: false, error: 'no-server' }), search: searching(files) }, { place, intent: 'uses' });
  assert.ok(found?.ok === true);
  const short = (/** @type {readonly Match[]} */ ones) => ones.map((one) => `${one.path.slice('D:\\dev\\shop\\'.length).replaceAll('\\', '/')}:${one.line}`);
  return { definitions: short(found.definitions), implementations: short(found.implementations), uses: short(found.uses) };
}

// What a language server knows of a name is taken as it is. Where it does not answer — reading the project still, not
// there, silent, or knowing nothing of a word in a comment — the words tell, and it is told why
test('lookUpName_Should_TakeServersAnswer_ElseGoByWords_TellingWhy', async () => {
  const files = { 'src/a.cs': 'class Order\n{\n}' };
  const place = { name: 'Order', path: 'D:/dev/shop/src/a.cs', line: 1, column: 7, owner: /** @type {const} */ ('own'), role: /** @type {const} */ ('any'), text: files['src/a.cs'] };
  const known = { path: 'D:\\dev\\shop\\src\\b.cs', line: 4, column: 1, text: 'class Order' };
  /** @param {unknown} answer */
  const with_ = async (answer) => {
    const found = await lookUpName({ askServer: async () => answer, search: searching(files) }, { place, intent: 'definition' });
    assert.ok(found?.ok === true);
    return [found.by, found.by === 'words' ? found.why : undefined, found.definitions.map((one) => one.line)];
  };
  const places = { ok: true, root: 'D:\\dev\\shop', implementations: [], uses: [], more: false };

  assert.deepEqual(
    [await with_({ ...places, definitions: [known] }), await with_({ ...places, definitions: [] }), await with_({ ok: false, error: 'loading' }), await with_({ ok: false, error: 'other' }), await with_(undefined)],
    [
      ['server', undefined, [4]],
      ['words', 'nothing', [1]],
      ['words', 'loading', [1]],
      ['words', 'unanswered', [1]],
      ['words', 'unanswered', [1]],
    ],
  );
});

// A name defined for the project is found wherever it is; a variable of the same name in another file's body is not it
test('lookUpName_Should_FindProjectsDefinition_LeavingOtherFilesVariablesOut', async () => {
  const files = {
    'src/app.js': 'function start() {\n  const allow = read();\n}',
    'src/limits.js': 'export function allow(count) {\n}',
    'src/orders.js': 'function add() {\n  if (allow(3)) return;\n}',
  };

  assert.deepEqual(await lookedUp(files, 'allow src/orders.js:2'), { definitions: ['src/limits.js:1'], implementations: ['src/limits.js:1'], uses: ['src/app.js:2', 'src/orders.js:2'] });
});

// A name standing by itself is first what its own function calls so — its variable, its parameter — and its uses are in
// that function; after another's dot it is that one's member, wherever that is
test('lookUpName_Should_TakeVariableKnownThere_UnlessNameIsAnothersMember', async () => {
  const files = {
    'src/a.js': 'export function order() {\n}',
    'src/b.js': ['function first(order) {', '  return order;', '}', 'function second(kept) {', '  const order = kept[0];', '  if (order) {', '    order.total = 1;', '  }', '}', 'function third() {', '  return kept.order();', '}'].join('\n'),
  };

  assert.deepEqual(
    { variable: await lookedUp(files, 'order src/b.js:7'), parameter: await lookedUp(files, 'order src/b.js:2'), member: (await lookedUp(files, '.order src/b.js:11')).definitions, elsewhere: (await lookedUp(files, 'order src/b.js:11')).definitions },
    {
      variable: { definitions: ['src/b.js:5'], implementations: [], uses: ['src/b.js:6', 'src/b.js:7'] },
      parameter: { definitions: ['src/b.js:1'], implementations: [], uses: ['src/b.js:2'] },
      member: ['src/a.js:1'],
      elsewhere: ['src/a.js:1'],
    },
  );
});

// A function kept in a variable is called from one above it, in the same body; one in another body is not it
test('lookUpName_Should_FindVariableDefinedBelow_InTheSameBody', async () => {
  const files = { 'src/a.js': ['function start() {', '  const open = () => {', '    show();', '  };', '  if (now) {', '    const show = read();', '  }', '', '  const show = () => {', '  };', '}'].join('\n') };

  assert.deepEqual(await lookedUp(files, 'show src/a.js:3'), { definitions: ['src/a.js:9'], implementations: [], uses: ['src/a.js:3', 'src/a.js:6'] });
});

// A parameter on a line of its own in a long head is its function's, whichever way the language writes its body
test('lookUpName_Should_TakeParameterOfHeadOverSeveralLines', async () => {
  const files = {
    'Orders.cs': ['class Orders', '{', '    public void Save(', '        int id,', '        Order order,', '        bool now)', '    {', '        order.Save();', '    }', '', '    void Next() => Print(order);', '}'].join('\n'),
    'orders.js': ['export function save({', '  id,', '  order,', '}) {', '  order.save();', '}', 'print(order);'].join('\n'),
    'orders.py': ['def save(', '    id,', '    order=None,', '):', '    order.save()'].join('\n'),
  };

  assert.deepEqual(
    [await lookedUp(files, 'order Orders.cs:8'), await lookedUp(files, 'order orders.js:5'), await lookedUp(files, 'order orders.py:5')].map((found) => [...found.definitions, ...found.uses]),
    [['Orders.cs:5', 'Orders.cs:8'], ['orders.js:3', 'orders.js:5'], ['orders.py:3', 'orders.py:5']],
  );
});

// Two files each with a function of their own by one name: called by itself, it is its own file's
test('lookUpName_Should_PreferOwnFilesFunctionToAnotherFiles', async () => {
  const files = { 'src/a.js': 'function plain(path) {\n}', 'src/b.js': 'function plain(path) {\n}\nconst kept = plain(path);' };

  assert.deepEqual((await lookedUp(files, 'plain src/b.js:3')).definitions, ['src/b.js:1']);
});

// A type of the same name in another language is not the one meant; for a file in a language with none — a page of
// markup, a config — it is
test('lookUpName_Should_LookInFilesOfOneLanguageFirst', async () => {
  const files = { 'api/Order.cs': 'public sealed record Order(int Id);', 'web/order.ts': 'export interface Order {\n}', 'web/cart.tsx': 'const kept: Order = open();', 'web/Cart.cshtml': '@model Order' };

  assert.deepEqual(
    { typescript: (await lookedUp(files, 'Order web/cart.tsx:1')).definitions, markup: (await lookedUp(files, 'Order web/Cart.cshtml:1')).definitions },
    { typescript: ['web/order.ts:1'], markup: ['api/Order.cs:1', 'web/order.ts:1'] },
  );
});

// An interface's name leads to the types that implement it, its method's to the methods with a body
test('lookUpName_Should_FindWhatImplementsInterfaceAndItsMethod', async () => {
  const files = {
    'IStore.cs': 'public interface IStore\n{\n    Task Save(Order order);\n}',
    'DbStore.cs': 'public sealed class DbStore : IStore\n{\n    public Task Save(Order order)\n    {\n    }\n}',
    'Cache.cs': 'public class Cache(IStore inner) : Base, IStore\n{\n}',
    'App.cs': 'class App\n{\n    private readonly IStore _store;\n    Task Run() => _store.Save(order);\n}',
  };

  assert.deepEqual(
    { types: (await lookedUp(files, 'IStore App.cs:3')).implementations, methods: (await lookedUp(files, '.Save App.cs:4')).implementations },
    { types: ['DbStore.cs:1', 'Cache.cs:1'], methods: ['DbStore.cs:3'] },
  );
});

// An argument on a line of its own in a call over several lines is a use, though a long head's parameter looks the same
test('lookUpName_Should_TellArgumentOnItsOwnLineFromParameter', async () => {
  const files = { 'src/a.js': ['function add() {', '  const order = read();', '  send(', '    order,', '    { order,', '      total },', '  );', '}'].join('\n') };

  assert.deepEqual((await lookedUp(files, 'order src/a.js:4')).definitions, ['src/a.js:2']);
});

// A name in more lines than a search gives may have its definition past them: lines that look like one are searched for
// apart
test('lookUpName_Should_FindDefinitionPastSearchsLimit', async () => {
  /** @type {Readonly<Record<string, string>>} */
  const files = { 'src/a.cs': '    Order one;\n    Order two;\n    Order three;', 'src/z.cs': 'public sealed class Order\n{\n    public Task Save(Order order)' };
  const all = searching(files);
  /** @type {Parameters<typeof lookUpName>[0]['search']} */
  const limited = async (query) => {
    if (query.mode === 'text') {
      const found = await all(query);
      return found.ok ? { ...found, matches: found.matches.slice(0, 2), more: true } : found;
    }
    // as grep reads it, POSIX's classes in JavaScript's words
    const pattern = new RegExp(query.text.replaceAll('[:alnum:]', '\\w').replaceAll('[:space:]', '\\s'));
    const lines = Object.entries(files).flatMap(([path, text]) => text.split('\n').map((line, index) => ({ path: `D:/dev/shop/${path}`, line: index + 1, column: 1, text: line })));
    return { ok: true, root: 'D:/dev/shop', matches: lines.filter((line) => pattern.test(line.text)), more: false };
  };

  const found = await lookUpName({ askServer: async () => undefined, search: limited }, { place: { name: 'Order', path: 'D:/dev/shop/src/a.cs', line: 1, column: 5, owner: 'own', role: 'type', text: files['src/a.cs'] ?? '' }, intent: 'definition' });

  assert.ok(found?.ok === true);
  assert.deepEqual({ definitions: found.definitions.map((one) => `${one.path}:${one.line}`), more: found.more }, { definitions: ['D:/dev/shop/src/z.cs:1'], more: true });
});

// An enum's member stands on a line like a value given in an object: it is the definition when nothing else defines the
// name
test('lookUpName_Should_FindEnumsMember_UnlessNameIsDefinedOtherwise', async () => {
  const files = {
    'Size.cs': 'public enum Size\n{\n    Small = 1,\n    Large\n}',
    'Box.cs': 'public class Box\n{\n    public int Count { get; set; }\n}',
    'App.cs': 'class App\n{\n    Box Make() => new Box\n    {\n        Count = 1,\n        Size = Size.Small,\n        Next = Size.Large,\n    };\n}',
  };

  assert.deepEqual(
    [await lookedUp(files, '.Small App.cs:6'), await lookedUp(files, '.Large App.cs:7'), await lookedUp(files, 'Count App.cs:5')].map((found) => found.definitions),
    [['Size.cs:3'], ['Size.cs:4'], ['Box.cs:3']],
  );
});

// A name that stands as a type — before what it is the type of, after new — is a type's: a property of that name is not
// it, and a library's type has no definition here at all
test('lookUpName_Should_LeaveMembersOut_ForNameStandingAsType', async () => {
  const files = {
    'Order.cs': 'public class Order\n{\n    public Order Order { get; set; }\n    public Task Task { get; set; }\n}',
    'App.cs': 'class App\n{\n    public async Task<Order> Get(int id) => await Read(id);\n    Order kept = new Order();\n}',
  };

  assert.deepEqual(
    [await lookedUp(files, 'Order App.cs:4', 'type'), await lookedUp(files, 'Task App.cs:3', 'type'), await lookedUp(files, '.Task App.cs:3')].map((found) => found.definitions),
    [['Order.cs:1'], [], ['Order.cs:4']],
  );
});

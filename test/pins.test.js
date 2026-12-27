import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changePins, parsePinChange, parsePins, parseSessionPins, pathOffers, pathTyped, pinLabel, pinMoves, pinsListed, scopesOf } from '../public/model/pins.js';

/** @typedef {import('../public/model/pins.js').Pin} Pin */

/** @type {Pin} */
const spec = { path: 'D:\\dev\\shop\\docs\\spec.md', at: '2026-10-28T09:00:00.000Z' };
/** @type {Pin} */
const design = { path: 'D:\\dev\\shop\\docs\\design.pdf', at: '2026-10-28T09:05:00.000Z' };

// A file pinned goes first, once — the same file however its slashes lean, a Windows path in any case; unpinned, it is
// gone however it is written
test('changePins_Should_PinFileFirstOnce_AndUnpinItHoweverItIsWritten', () => {
  const pinned = changePins(changePins([spec], { action: 'add', pin: design }), { action: 'add', pin: { ...design, path: 'd:/DEV/shop/docs/design.pdf' } });

  assert.deepEqual(
    { pinned, unpinned: changePins(pinned, { action: 'remove', path: 'D:/dev/shop/docs/spec.md' }) },
    { pinned: [design, spec], unpinned: [design] },
  );
});

// The page names a pin as its path was typed, or stands in a text; the viewer keeps it by its whole path
test('A pin is known by its path from the home folder as by its whole one, and a folder with the slash at its end as without', () => {
  /** @type {readonly Pin[]} */
  const list = ['/home/ann/plan.md', '/home/ann/docs', '/home/ann/shop/todo.md'].map((path) => ({ path, at: spec.at }));
  const paths = (/** @type {readonly Pin[]} */ pins) => pins.map(({ path, name }) => (name === undefined ? path : `${path} ${name}`));

  assert.deepEqual(paths(changePins(list, { action: 'add', pin: { path: '~/plan.md', at: spec.at } }, '/home/ann')), paths(list));
  assert.deepEqual(paths(changePins(list, { action: 'remove', path: '~/plan.md' }, '/home/ann/')), ['/home/ann/docs', '/home/ann/shop/todo.md']);
  assert.deepEqual(paths(changePins(list, { action: 'name', path: '~/docs/', name: 'Papers' }, '/home/ann')), ['/home/ann/plan.md', '/home/ann/docs Papers', '/home/ann/shop/todo.md']);
  assert.deepEqual(paths(changePins(list, { action: 'move', path: '~/shop/todo.md', before: '~/docs/' }, '/home/ann')), ['/home/ann/plan.md', '/home/ann/shop/todo.md', '/home/ann/docs']);
  assert.deepEqual(changePins([{ path: 'c:/users/ann/plan.md', at: spec.at }], { action: 'remove', path: '~\\Plan.md' }, 'C:\\Users\\Ann'), []);
  // where the home folder is not known, a path from there is only itself
  assert.deepEqual(paths(changePins([...list, { path: '~/plan.md', at: spec.at }], { action: 'remove', path: '~/plan.md' })), paths(list));

  // one kept as it was typed, before pins were kept by their whole paths
  const pins = { home: '/home/ann', folder: list, session: [{ path: '~/docs', at: spec.at }] };
  assert.deepEqual(scopesOf(pins, '~/docs/'), ['folder', 'session']);
  assert.deepEqual(pinsListed(pins).map(({ pin, scopes }) => [pin.path, scopes.length]), [['~/docs', 2], ['/home/ann/plan.md', 1], ['/home/ann/shop/todo.md', 1]]);
  assert.deepEqual(pinMoves(pins, '~/plan.md', 1), [{ scope: 'folder', change: { action: 'move', path: '~/plan.md', before: '/home/ann/shop/todo.md' } }]);
});

// Where a file is pinned: to the session's project folder, to the session, both or neither
test('scopesOf_Should_TellWhereFileIsPinned', () => {
  const pins = { folder: [spec], session: [spec, design] };

  assert.deepEqual(
    [scopesOf(pins, 'd:/dev/shop/docs/spec.md'), scopesOf(pins, design.path), scopesOf(pins, 'D:\\dev\\shop\\README.md')],
    [['folder', 'session'], ['session'], []],
  );
});

// The viewer's reply and the page's change, read as they are or not at all: a pin of another shape is left out
test('parseSessionPins_And_parsePinChange_Should_ReadOnlyWellFormed', () => {
  assert.deepEqual(
    {
      reply: parseSessionPins({ folder: [spec, { path: 7 }], session: 'junk' }),
      none: parseSessionPins('a proxy error page'),
      changes: [
        parsePinChange({ action: 'add', pin: spec }),
        parsePinChange({ action: 'remove', path: spec.path }),
        parsePinChange({ action: 'add', pin: { path: '' } }),
        parsePinChange({ action: 'drop', path: spec.path }),
      ],
    },
    {
      reply: { folder: [spec], session: [] },
      none: { folder: [], session: [] },
      changes: [{ action: 'add', pin: spec }, { action: 'remove', path: spec.path }, undefined, undefined],
    },
  );
});

// The desk's file is broken, or that of the pins of the sessions alone
test('What the viewer does not tell of the pins stays as it was told before', () => {
  const before = { home: '/home/ann', folder: [spec], session: [design] };

  const [withoutDesk, withoutOwn, nothing] = [{ session: [] }, { folder: [] }, { why: 'Neither can be read' }].map((reply) => parseSessionPins(reply, before));

  assert.deepEqual([withoutDesk, withoutOwn], [{ ...before, session: [] }, { ...before, folder: [] }]);
  assert.equal(nothing, before, 'by which it is known that nothing was told');
});

// A pin moved goes before the pin named — however either path is written — or, none named or one not in the list, to
// its end; a pin not in the list moves nothing. The change goes to the server and back as it is
test('changePins_Should_MovePinBeforeAnother_OrToTheEnd', () => {
  /** @type {Pin} */
  const readme = { path: 'D:\\dev\\shop\\README.md', at: '2026-10-28T09:10:00.000Z' };
  const list = [spec, design, readme];

  assert.deepEqual(
    {
      before: changePins(list, { action: 'move', path: 'd:/dev/shop/readme.md', before: 'D:/DEV/shop/docs/spec.md' }),
      toEnd: changePins(list, { action: 'move', path: spec.path, before: undefined }),
      beforeOneNotThere: changePins(list, { action: 'move', path: spec.path, before: 'D:\\dev\\shop\\LICENSE' }),
      notPinned: changePins(list, { action: 'move', path: 'D:\\dev\\shop\\LICENSE', before: spec.path }),
      read: [parsePinChange({ action: 'move', path: spec.path, before: design.path }), parsePinChange({ action: 'move', path: spec.path }), parsePinChange({ action: 'move', before: spec.path })],
    },
    {
      before: [readme, spec, design],
      toEnd: [design, readme, spec],
      beforeOneNotThere: [design, readme, spec],
      notPinned: list,
      read: [{ action: 'move', path: spec.path, before: design.path }, { action: 'move', path: spec.path, before: undefined }, undefined],
    },
  );
});

// A pin let go at a place among the pins as listed — the session's first, then the desk's, one pinned to both once, with
// the session's — moves in each list it is in: before the first pin of that list listed after the place, none such — to
// that list's end; it does not change lists
test('pinMoves_Should_MovePinInEachListItIsIn_BeforeThatListsNextPinAfterThePlace', () => {
  /** @param {string} name @returns {Pin} */
  const pin = (name) => ({ path: `D:/dev/shop/${name}`, at: '2026-10-28T09:00:00.000Z' });
  const [a, b, c, d] = [pin('a.md'), pin('b.md'), pin('c.md'), pin('d.md')];
  // listed: a, b — the session's — then c, d; b is the desk's too, first there
  const pins = { session: [a, b], folder: [b, c, d] };

  /** The moves by the list each is in. @param {string} path @param {number} place */
  const moves = (path, place) => Object.fromEntries(pinMoves(pins, path, place).map(({ scope, change }) => [scope, change]));

  assert.deepEqual(
    { dBeforeC: moves(d.path, 2), aToEnd: moves(a.path, 4), bToTop: moves(b.path, 0) },
    {
      dBeforeC: { folder: { action: 'move', path: d.path, before: c.path } },
      aToEnd: { session: { action: 'move', path: a.path, before: undefined } },
      bToTop: { session: { action: 'move', path: b.path, before: a.path }, folder: { action: 'move', path: b.path, before: c.path } },
    },
  );
});

// A pinned file may be named in the list as one likes, its file's own name unchanged: the name given — without the spaces
// around it — else the file's name; a blank name gives the file's back. The name goes with the pin, to the server and
// back, the change naming it found however the path is written
test('changePins_Should_NamePinnedFileByHand_AndPinLabelShowIt', () => {
  const named = changePins([spec, design], { action: 'name', path: 'd:/dev/shop/docs/spec.md', name: ' Spec v2 ' });
  const unnamed = changePins(named, { action: 'name', path: spec.path, name: '  ' });

  assert.deepEqual(
    {
      labels: [named, unnamed].map((list) => list.map(pinLabel)),
      stored: parsePins([{ ...spec, name: ' Spec v2 ' }, { ...design, name: 3 }]),
      change: parsePinChange({ action: 'name', path: spec.path, name: 'Spec v2' }),
    },
    {
      labels: [['Spec v2', 'design.pdf'], ['spec.md', 'design.pdf']],
      stored: [{ ...spec, name: 'Spec v2' }, design],
      change: { action: 'name', path: spec.path, name: 'Spec v2' },
    },
  );
});

// A path being typed to pin is offered on from the folder it is typed in — up to its last slash — the entries whose
// names start as typed after it, in any case, the folders first, each to go on into; hidden ones only for a dot typed.
// A path not whole yet — no drive, no / or ~/ — is offered nothing
test('pathOffers_Should_OfferEntriesOfFolderTypedIn_StartingAsTyped_FoldersFirst', () => {
  /** @type {import('../public/model/project.js').FolderEntry[]} */
  const entries = [
    { name: 'notes.md', kind: 'file' },
    { name: 'Node', kind: 'folder' },
    { name: '.nvmrc', kind: 'file' },
    { name: 'src', kind: 'folder' },
    { name: 'NOTICE', kind: 'file' },
  ];

  assert.deepEqual(
    {
      typed: [pathTyped('D:\\dev\\shop\\no'), pathTyped('shop/no'), pathTyped('~/')],
      offered: pathOffers({ folder: 'D:\\dev\\shop\\', start: 'no' }, entries),
      hidden: pathOffers({ folder: '/home/ann/', start: '.' }, entries),
    },
    {
      typed: [{ folder: 'D:\\dev\\shop\\', start: 'no' }, undefined, { folder: '~/', start: '' }],
      offered: [
        { path: 'D:\\dev\\shop\\Node\\', name: 'Node', kind: 'folder' },
        { path: 'D:\\dev\\shop\\notes.md', name: 'notes.md', kind: 'file' },
        { path: 'D:\\dev\\shop\\NOTICE', name: 'NOTICE', kind: 'file' },
      ],
      hidden: [{ path: '/home/ann/.nvmrc', name: '.nvmrc', kind: 'file' }],
    },
  );
});

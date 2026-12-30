import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPanelTrail } from '../public/view/panel-trail.js';

/**
 * @typedef {{ name: () => string, beside: boolean, asDocument?: { of: string, name: () => string } }} List — a list as the trail needs to know it
 * @typedef {{ path: string }} Change — a file's change as the trail needs to know it
 * @typedef {import('../public/view/panel-trail.js').PanelTrail<List, Change>} Trail
 * @typedef {import('../public/view/panel-trail.js').Step<List, Change>} Step
 * @typedef {import('../public/view/panel-trail.js').ListStep<List>} ListStep
 * @typedef {import('../public/view/panel-trail.js').ReadingPlace} ReadingPlace
 */

/** The project's files stay beside a file opened from them, and the branch's changes beside a file's; a history does not. */
const files = list('Files', { beside: true });
const uses = list('Uses', { beside: true });
/** @type {ListStep} */
const branch = { kind: 'list', list: { name: () => 'Branch', beside: true, asDocument: { of: 's1', name: () => 'feat' } } };
const changes = list('Changes');

/** @param {string} name @param {{ beside: boolean }} [how] @returns {ListStep} */
function list(name, { beside } = { beside: false }) {
  return { kind: 'list', list: { name: () => name, beside } };
}
/** @param {string} path @param {number} [line] @returns {Step} */
const file = (path, line) => ({ kind: 'file', target: { path, line, endLine: undefined } });
/** @param {string} path @returns {Step} */
const change = (path) => ({ kind: 'change', change: { path } });
/** @param {string} id @param {string} [name] @returns {Step} */
const note = (id, name = `Note ${id}`) => ({ kind: 'note', id, session: 's1', list: { name: () => name, beside: false } });

/** @param {Step} step */
const named = (step) => (step.kind === 'file' ? step.target.path : step.kind === 'change' ? `±${step.change.path}` : step.list.name());

/** A trail with nothing drawn: where the reader is in what it shows is told by the test. @param {unknown} [kept] */
function trailOf(kept) {
  const store = { docs: kept, writes: 0 };
  /** @type {{ place: ReadingPlace | undefined, isEdited: boolean, runsScripts: boolean }} */
  const reader = { place: undefined, isEdited: false, runsScripts: false };
  /** And in what lies under it, while that is drawn as well. @type {{ now: typeof reader | undefined }} */
  const underneath = { now: undefined };
  const drawn = { times: 0 };
  /** The lists and notes let go of, by their names. @type {string[]} */
  const gone = [];
  /** @type {Trail} */
  const trail = createPanelTrail({
    kept: {
      read: () => store.docs,
      write: (docs) => {
        store.docs = JSON.parse(JSON.stringify(docs));
        store.writes++;
      },
    },
    reader: (visit) => (visit === trail.now().shown?.visit ? reader : underneath.now),
    changed: () => void drawn.times++,
    gone: (one) => void gone.push(one.name()),
  });
  /** The trail, what is shown last, as "Files › a.md › b.md". */
  const path = () => {
    const { shown, behind } = trail.now();
    return [...behind, ...(shown === undefined ? [] : [shown])].map(named).join(' › ');
  };
  const documents = () => trail.docs().map((doc) => doc.key);
  /** Reads on in what is shown. @param {number} scrollTop */
  const readTo = (scrollTop) => {
    reader.place = { view: 'document', scrollTop };
  };
  return { trail, path, documents, store, reader, underneath, readTo, drawn, gone };
}

/** Where a walk leads: its steps taken one after another. @param {...(trail: Trail) => void} steps */
function walk(...steps) {
  const { trail, path } = trailOf();
  for (const step of steps) step(trail);
  return path();
}
/** @param {Step} step */
const open = (step) => (/** @type {Trail} */ trail) => trail.open(step);
/** @param {Step} step */
const follow = (step) => (/** @type {Trail} */ trail) => trail.follow(step);
/** @param {Step} step */
const pick = (step) => (/** @type {Trail} */ trail) => trail.pick(step);
const back = (/** @type {Trail} */ trail) => trail.back();
/** @param {Step} step */
const jump = (step) => (/** @type {Trail} */ trail) => trail.jump(step);
const putAway = (/** @type {Trail} */ trail) => trail.putAway();
const closeForGood = (/** @type {Trail} */ trail) => trail.closeForGood();
/** As many files as documents are kept: gone through, they leave no room for one before them. */
const eight = ['1', '2', '3', '4', '5', '6', '7', '8'].map((path) => file(path));

test('Back leads through what was gone through a step at a time, to what was opened from outside and no further', () => {
  const links = [open(file('a.md')), follow(file('b.md')), follow(file('c.md'))];

  assert.deepEqual([walk(...links), walk(...links, back), walk(...links, back, back), walk(...links, back, back, back)], ['a.md › b.md › c.md', 'a.md › b.md', 'a.md', 'a.md']);
});

test('A file picked in a list leads back to the list; the next one picked there comes in its place, and of what it led to', () => {
  assert.deepEqual(
    [walk(open(changes), pick(file('a.md'))), walk(open(files), pick(file('a.md')), follow(file('b.md')), pick(file('c.md'))), walk(open(file('a.md')), follow(uses), pick(file('b.md')), pick(file('c.md')))],
    ['Changes › a.md', 'Files › c.md', 'a.md › Uses › c.md'],
  );
});

test('A list opened from a file leads back to it, and on to the list the file was picked in', () => {
  const way = [open(changes), pick(file('a.md')), follow(files), pick(file('b.md'))];

  assert.deepEqual([walk(...way), walk(...way, back, back), walk(...way, back, back, back)], ['Changes › a.md › Files › b.md', 'Changes › a.md', 'Changes']);
});

// Only the project's files keep their place at the left: a file opened from the feed comes beside them, what led to the
// one before it forgotten; a list opened, or one on the screen by itself, gives its place up
test("What is opened from outside starts the way back anew, but beside the project's files", () => {
  assert.deepEqual(
    [
      walk(open(files), pick(file('a.md')), follow(file('b.md')), open(file('c.md'))),
      walk(open(file('a.md')), follow(uses), pick(file('b.md')), open(file('c.md'))),
      walk(open(changes), pick(file('a.md')), open(file('c.md'))),
      walk(open(files), open(file('c.md'))),
      walk(open(files), pick(file('a.md')), open(changes)),
      walk(open(files), pick(file('a.md')), open(note('n1'))),
    ],
    ['Files › c.md', 'Uses › c.md', 'c.md', 'c.md', 'Changes', 'Note n1'],
  );
});

test('Beside a file stands the list nearest behind it, the links followed since or not, if it is one to stay beside', () => {
  /** @param {...(trail: Trail) => void} steps */
  const beside = (...steps) => {
    const { trail } = trailOf();
    for (const step of steps) step(trail);
    return trail.now().beside?.name();
  };

  assert.deepEqual(
    [
      beside(open(files)),
      beside(open(files), pick(file('a.md'))),
      beside(open(files), pick(file('a.md')), follow(file('b.md'))),
      beside(open(files), pick(file('a.md')), follow(uses)),
      beside(open(files), pick(file('a.md')), follow(uses), pick(file('b.md'))),
      beside(open(files), pick(file('a.md')), follow(uses), back),
      beside(open(changes), pick(file('a.md'))),
      beside(open(note('n1')), follow(file('a.md'))),
      beside(open(file('a.md'))),
    ],
    [undefined, 'Files', 'Files', undefined, 'Uses', 'Files', undefined, undefined, undefined],
  );
});

test("A file's change stands beside the changes it was picked in, and so does all that a name in it leads to; the next one picked comes in its place", () => {
  /** @param {...(trail: Trail) => void} steps */
  const seen = (...steps) => {
    const { trail, path } = trailOf();
    for (const step of steps) step(trail);
    return [path(), trail.now().beside?.name()];
  };

  assert.deepEqual(
    [
      seen(open(branch), pick(change('a.js'))),
      seen(open(branch), pick(change('a.js')), pick(change('b.js'))),
      seen(open(branch), pick(change('a.js')), jump(change('b.js')), jump(file('c.js'))),
      seen(open(branch), pick(change('a.js')), jump(change('b.js')), back),
      seen(open(branch), pick(change('a.js')), jump(uses), pick(file('c.js'))),
    ],
    [
      ['Branch › ±a.js', 'Branch'],
      ['Branch › ±b.js', 'Branch'],
      ['Branch › ±a.js › ±b.js › c.js', 'Branch'],
      ['Branch › ±a.js', 'Branch'],
      ['Branch › ±a.js › Uses › c.js', 'Uses'],
    ],
  );
});

/** A branch's changes among the documents: the file whose change was shown last, and where that was left. @param {Trail} trail */
const changesKept = (trail) => trail.docs().flatMap((doc) => (doc.kind === 'changes' ? [[doc.key, doc.name, doc.list === undefined ? doc.path : doc.picked?.path, doc.place?.scrollTop]] : []));

test("A branch's changes are kept once they are put away, with the file whose change was shown and where it was left; closed for good they are not", () => {
  /** @param {(trail: Trail) => void} way */
  const left = (way) => {
    const { trail, readTo } = trailOf();
    for (const step of [open(branch), pick(change('a.js')), pick(change('b.js'))]) step(trail);
    readTo(120);
    way(trail);
    return [trail.now().shown, changesKept(trail)];
  };

  assert.deepEqual({ putAway: left(putAway), closed: left(closeForGood) }, { putAway: [undefined, [['changes:s1', 'feat', 'b.js', 120]]], closed: [undefined, []] });
});

test("A branch's changes put away open again with the change that was shown, where it was left, and Back leads to their list", () => {
  const { trail, path, readTo } = trailOf();
  for (const step of [open(branch), pick(change('a.js'))]) step(trail);
  readTo(120);
  trail.putAway();
  const [doc] = trail.docs();
  assert.ok(doc?.kind === 'changes' && doc.list !== undefined && doc.picked !== undefined);
  trail.open({ kind: 'list', list: doc.list });
  trail.pick({ kind: 'change', change: doc.picked, place: doc.place });
  const opened = [path(), place(trail)];
  trail.back();

  assert.deepEqual({ opened, back: path() }, { opened: ['Branch › ±a.js', { view: 'document', scrollTop: 120 }], back: 'Branch' });
});

test("A branch's changes that stand beside a file are on the panel, and are kept with the change they were left at", () => {
  /** @param {(trail: Trail) => void} way */
  const beside = (way) => {
    const { trail, path, readTo } = trailOf();
    for (const step of [open(branch), pick(change('a.js'))]) step(trail);
    readTo(120);
    way(trail);
    return [path(), trail.now().docs, changesKept(trail)];
  };
  const [here, left] = [['file:c.js', 'changes:s1'], [['changes:s1', 'feat', 'a.js', 120]]];

  assert.deepEqual({ goneTo: beside(jump(file('c.js'))), fromOutside: beside(open(file('c.js'))) }, { goneTo: ['Branch › ±a.js › c.js', here, left], fromOutside: ['Branch › c.js', here, left] });
});

test("A file's change is come back to where it was left; the file gone to from it is a document of its own, and stays one once the changes are closed", () => {
  const { trail, documents, readTo } = trailOf();
  trail.open(branch);
  trail.pick(change('a.js'));
  readTo(120);
  trail.jump(file('c.js'));
  const kept = documents();
  trail.back();
  const place = trail.now().shown?.place;
  trail.closeForGood();

  assert.deepEqual({ kept, place, left: documents(), shown: trail.now().shown }, { kept: ['file:c.js', 'changes:s1'], place: { view: 'document', scrollTop: 120 }, left: ['file:c.js'], shown: undefined });
});

test('A link to the very file shown is no step further, however its path is written; one to another line of it is', () => {
  assert.deepEqual([walk(open(file('D:/x/a.md')), follow(file('D:\\x\\a.md'))), walk(open(file('a.md')), follow(file('a.md', 7)))], ['D:\\x\\a.md', 'a.md › a.md']);
});

/** What the one shown lies over at the end of a walk, by its name. @param {...(trail: Trail) => void} steps */
function lyingOver(...steps) {
  const { trail } = trailOf();
  for (const step of steps) step(trail);
  const { under } = trail.now();
  return under && named(under);
}
const [report, rules, code, clock] = [file('report.html'), file('rules.md'), file('code.js', 7), file('clock.js')];

test('What a link opens lies over what the link is in, and so does all it leads to, by names and through lists', () => {
  assert.deepEqual(
    [
      lyingOver(open(report)),
      lyingOver(open(report), follow(code)),
      lyingOver(open(note('n1')), follow(code)),
      lyingOver(open(files), pick(report), follow(code)),
      lyingOver(open(report), follow(code), jump(clock)),
      lyingOver(open(report), follow(code), jump(uses), pick(clock)),
      lyingOver(open(report), follow(files), pick(clock)),
      // a document opened from a document lies over it, and under what it opens itself
      lyingOver(open(report), follow(rules), follow(code)),
      lyingOver(open(report), follow(rules), follow(code), back),
    ],
    [undefined, 'report.html', 'Note n1', 'report.html', 'report.html', 'report.html', 'report.html', 'rules.md', 'report.html'],
  );
});

test('What was opened from outside, picked in a list or gone to by a name lies over nothing', () => {
  assert.deepEqual([lyingOver(open(changes), pick(code)), lyingOver(open(files), pick(code), jump(clock)), lyingOver(open(report), follow(code), open(clock))], [undefined, undefined, undefined]);
});

test('A link to the very file that lies over a document leaves it lying there', () => {
  assert.equal(lyingOver(open(report), follow(rules), follow(rules)), 'report.html');
});

test('Closed or put away is what lies over a document, with all it led to: the document shows again, and is the next to go', () => {
  /** @param {...(trail: Trail) => void} steps */
  const after = (...steps) => {
    const { trail, path, documents } = trailOf();
    for (const step of [open(files), pick(report), follow(code), jump(clock), ...steps]) step(trail);
    return [path(), documents()];
  };
  const clear = (/** @type {Trail} */ trail) => trail.clear();

  assert.deepEqual(
    { closed: after(closeForGood), putAway: after(putAway), both: after(closeForGood, closeForGood), all: after(clear) },
    {
      closed: ['Files › report.html', ['file:report.html', 'file:code.js']],
      putAway: ['Files › report.html', ['file:report.html', 'file:clock.js', 'file:code.js']],
      both: ['', ['file:code.js']],
      all: ['', ['file:clock.js', 'file:report.html', 'file:code.js']],
    },
  );
});

// The rules lead back to the report: closed there, it is on the panel still, where the rules were opened from it
test('What lies under is among the documents as long as it does, once: though it was closed over that, or many were opened since', () => {
  /** @param {...(trail: Trail) => void} steps */
  const kept = (...steps) => {
    const { trail, path, documents } = trailOf();
    for (const step of steps) step(trail);
    return [path(), documents().slice(0, 2)];
  };

  assert.deepEqual(
    [kept(open(report), follow(rules), follow(report), closeForGood), kept(open(report), follow(code), ...eight.map(jump)), kept(open(report), follow(file('report.html', 7)))],
    [['report.html › rules.md', ['file:rules.md', 'file:report.html']], [`report.html › code.js › ${eight.map(named).join(' › ')}`, ['file:8', 'file:report.html']], ['report.html › report.html', ['file:report.html']]],
  );
});

/** A document with a file over it, beside the project's files, and what is done with the one under by its visit. */
function reportWithCode() {
  const told = trailOf();
  for (const step of [open(files), pick(report), follow(code)]) step(told.trail);
  const visit = told.trail.now().under?.visit;
  assert.ok(visit !== undefined);
  return { ...told, visit };
}

test('What a link, or a name, in the document under what is shown leads to takes the place of that', () => {
  const byLink = reportWithCode();
  byLink.trail.follow(clock, byLink.visit);
  const byName = reportWithCode();
  byName.trail.jump(clock, { from: byName.visit });

  for (const { trail, path } of [byLink, byName]) {
    const { under } = trail.now();
    assert.deepEqual([path(), under && named(under)], ['Files › report.html › clock.js', 'report.html']);
  }
});

test('A file under what it opened is aimed at another line apart from that, and is kept so', () => {
  const { trail, store, visit } = reportWithCode();

  trail.aim({ path: 'report.html', line: 9, endLine: undefined }, visit);

  /** @param {Trail} of */
  const linesKept = (of) => of.docs().map((doc) => (doc.kind === 'file' ? [doc.target.path, doc.target.line] : doc.kind));
  const { shown, under } = trail.now();
  assert.deepEqual([shown, under].map((step) => step?.kind === 'file' && step.target.line), [7, 9]);
  assert.deepEqual(linesKept(trailOf(store.docs).trail), [['code.js', 7], ['report.html', 9]]);
});

test("A document that goes from under what it opened leaves that by itself, beside the project's files", () => {
  const [closed, away] = [reportWithCode(), reportWithCode()];
  closed.trail.closeForGood(closed.visit);
  away.trail.putAway(away.visit);

  assert.deepEqual(
    [closed, away].map(({ trail, path, documents }) => [path(), trail.now().under, documents()]),
    [
      ['Files › code.js', undefined, ['file:code.js']],
      ['Files › code.js', undefined, ['file:code.js', 'file:report.html']],
    ],
  );
});

test('A note removed from under what it opened leaves that by itself; one removed from over a document leaves the document', () => {
  /** @param {...(trail: Trail) => void} steps */
  const after = (...steps) => {
    const { trail, path } = trailOf();
    for (const step of steps) step(trail);
    trail.forget('note:n1');
    const { under } = trail.now();
    return [path(), under && named(under)];
  };

  assert.deepEqual(
    [after(open(note('n1')), follow(code)), after(open(files), pick(report), follow(note('n1')), follow(code)), after(open(report), follow(note('n1')))],
    [['code.js', undefined], ['Files › report.html › code.js', 'report.html'], ['report.html', undefined]],
  );
});

// Both are on the screen when they stand side by side, and the one under is read on as well
test('What lies under is left where it was read to by then, for its card and for the way back', () => {
  const { trail, underneath } = reportWithCode();
  underneath.now = { place: { view: 'document', scrollTop: 900 }, isEdited: false, runsScripts: true };

  trail.closeForGood();

  const { shown } = trail.now();
  assert.deepEqual([shown?.kind === 'file' && shown.runsScripts, place(trail), trail.docs()[0]?.place], [true, { view: 'document', scrollTop: 900 }, { view: 'document', scrollTop: 900 }]);
});

/** Where what is shown is to be shown from. @param {Trail} trail */
const place = (trail) => trail.now().shown?.place;

test('What was left is come back to where it was left, a file with the view it had', () => {
  const { trail, reader, readTo } = trailOf();
  trail.open(changes);
  readTo(300);
  trail.pick(file('a.md'));
  reader.place = { view: 'source', scrollTop: 640 };
  trail.follow(file('b.md'));
  const opened = place(trail);
  readTo(90);

  trail.back();
  const back = place(trail);
  readTo(700);
  trail.back();

  assert.deepEqual({ opened, back, list: place(trail) }, { opened: undefined, back: { view: 'source', scrollTop: 640 }, list: { view: 'document', scrollTop: 300 } });
});

// Not drawn yet, a file has no place of its own to be left at: it keeps the one it was to be shown from
test('A file left before it was drawn keeps the place it was to be shown from', () => {
  const { trail, reader, readTo } = trailOf();
  trail.open(file('a.md'));
  readTo(640);
  trail.follow(file('b.md'));
  trail.back();
  reader.place = undefined;

  trail.follow(file('b.md'));
  trail.back();

  assert.deepEqual({ back: place(trail), document: trail.docs()[0]?.place }, { back: { view: 'document', scrollTop: 640 }, document: { view: 'document', scrollTop: 640 } });
});

test('A document is kept with the place it was left at last: a note opens there, a file opened afresh from its beginning', () => {
  const { trail, readTo } = trailOf();
  trail.open(note('n1'));
  readTo(515);
  trail.open(file('a.md'));
  readTo(640);
  trail.open(note('n1'));
  const reopened = place(trail);
  readTo(520);
  // its name pressed again while it is on the screen
  trail.open(note('n1'));
  const again = place(trail);
  const kept = trail.docs().map((doc) => doc.place);

  trail.open(file('a.md'));

  assert.deepEqual(
    { reopened, again, kept, file: place(trail) },
    { reopened: { view: 'document', scrollTop: 515 }, again: { view: 'document', scrollTop: 520 }, kept: [{ view: 'document', scrollTop: 520 }, { view: 'document', scrollTop: 640 }], file: undefined },
  );
});

test('A name leads a step further within its file too, though the file was opened at that very line', () => {
  const { trail, path } = trailOf();
  trail.open(file('a.js', 3));

  trail.jump(file('a.js', 3), { line: 40 });

  assert.equal(path(), 'a.js › a.js');
});

test('A text left while it was edited is edited again on the way back, at the name gone from if it was left by one', () => {
  const { trail, reader, readTo } = trailOf();
  trail.open(file('a.js', 3));
  readTo(640);
  trail.follow(file('b.js'));
  trail.back();
  Object.assign(reader, { place: undefined, isEdited: true });
  /** @param {() => void} leave */
  const comeBack = (leave) => {
    leave();
    trail.back();
    const { shown } = trail.now();
    return shown?.kind === 'file' ? [shown.isEdited, shown.target.line, shown.place?.scrollTop] : undefined;
  };

  assert.deepEqual([comeBack(() => trail.follow(file('b.js'))), comeBack(() => trail.jump(uses, { line: 12 }))], [[true, 3, 640], [true, 12, 640]]);
});

test('A file left while its text was edited opens from its card as it was read', () => {
  const { trail, reader, readTo } = trailOf();
  trail.open(file('a.js'));
  readTo(640);
  trail.follow(file('b.js'));
  trail.back();
  Object.assign(reader, { place: undefined, isEdited: true });
  trail.follow(file('b.js'));
  trail.back();
  trail.putAway();

  const [latest] = trail.docs();
  assert.ok(latest?.kind === 'file');
  trail.open(latest);
  const { shown } = trail.now();

  assert.deepEqual([shown?.kind === 'file' && shown.isEdited, place(trail)], [undefined, { view: 'document', scrollTop: 640 }]);
});

test('A file left by a name in its code, as it is read, is come back to where it was scrolled to', () => {
  const { trail, readTo } = trailOf();
  trail.open(file('a.js'));
  readTo(640);

  trail.jump(uses, { line: 12 });
  trail.back();

  assert.deepEqual(place(trail), { view: 'document', scrollTop: 640 });
});

test('The files and notes shown are the documents, the latest first, each once and the latest eight alone; a list is none', () => {
  const { trail, documents } = trailOf();
  trail.open(file('a.md', 42));
  trail.open(note('n1'));
  trail.open(changes);
  trail.pick(file('b.md'));
  trail.follow(file('a.md', 7));
  const latest = { documents: documents(), named: trail.docs().map((doc) => doc.name) };
  for (const path of ['1', '2', '3', '4', '5', '6', '7']) trail.follow(file(path));

  assert.deepEqual({ latest, many: documents() }, { latest: { documents: ['file:a.md', 'file:b.md', 'note:n1'], named: ['a.md', 'b.md', 'Note n1'] }, many: ['file:7', 'file:6', 'file:5', 'file:4', 'file:3', 'file:2', 'file:1', 'file:a.md'] });
});

test('A document gone back to is the latest again, though it had gone past the eight kept', () => {
  const { trail, documents } = trailOf();
  trail.open(note('n1'));
  for (const one of eight) trail.follow(one);
  const isKept = documents().includes('note:n1');

  for (const _one of eight) trail.back();

  assert.deepEqual({ isKept, latest: documents()[0], shown: trail.now().doc }, { isKept: false, latest: 'note:n1', shown: 'note:n1' });
});

// A note let go of saves what was typed in it last, and that may show another one to be gone
test('Another document forgotten as a note is let go of, each of the two is let go of once', () => {
  /** @type {string[]} */
  const gone = [];
  /** @type {Trail} */
  const trail = createPanelTrail({
    kept: { read: () => undefined, write: () => undefined },
    reader: () => ({ place: undefined, isEdited: false, runsScripts: false }),
    changed: () => undefined,
    gone(one) {
      gone.push(one.name());
      trail.forget('note:n1');
    },
  });
  trail.open(note('n1'));
  trail.open(note('n2'));

  trail.closeForGood();

  assert.deepEqual(gone, ['Note n2', 'Note n1']);
});

// Whoever opened a note keeps it as it is now for as long as its reader may come to it
test('The lists and notes that the trail leads to are told, each once: on the screen, put away, or a step back', () => {
  const { trail } = trailOf();
  const told = () => trail.lists().map((one) => one.name());
  trail.open(note('n1'));
  trail.open(note('n2'));
  const [shown, before] = [told(), trail.lists()[0]];

  for (const one of eight) trail.follow(one);

  assert.deepEqual([shown, told()], [['Note n2', 'Note n1'], ['Note n2']]);
  assert.equal(trail.lists()[0], before);
});

test('A note is let go of once nothing leads to it any more, and not before', () => {
  /** What is let go of on a way that begins at a note. @param {...(trail: Trail) => void} steps */
  const after = (...steps) => {
    const { trail, gone } = trailOf();
    for (const step of [open(note('n1', 'The note')), ...steps]) step(trail);
    return gone;
  };
  const forget = (/** @type {Trail} */ trail) => trail.forget('note:n1');
  const linked = eight.map(follow);

  assert.deepEqual(
    {
      putAway: after(putAway, open(file('a.md'))),
      closed: after(closeForGood),
      forgotten: after(putAway, forget, forget),
      openedAnew: after(putAway, open(note('n1', 'The note as it is now'))),
      passedByEight: after(...eight.map(open)),
      backLeadsToIt: after(...linked),
      backLeadsElsewhere: after(...linked, open(file('a.md'))),
    },
    { putAway: [], closed: ['The note'], forgotten: ['The note'], openedAnew: ['The note'], passedByEight: ['The note'], backLeadsToIt: [], backLeadsElsewhere: ['The note'] },
  );
});

test('Put away, the panel shows nothing and keeps the documents; closed for good, it lets go of the one it showed alone', () => {
  /** @param {...(trail: Trail) => void} steps */
  const after = (...steps) => {
    const { trail, path, documents } = trailOf();
    for (const step of [open(file('a.md')), open(files), pick(file('b.md')), ...steps]) step(trail);
    return [path(), trail.now().doc, documents()];
  };

  assert.deepEqual(
    { shown: after(), putAway: after(putAway), closed: after(closeForGood), listClosed: after(back, closeForGood) },
    {
      shown: ['Files › b.md', 'file:b.md', ['file:b.md', 'file:a.md']],
      putAway: ['', undefined, ['file:b.md', 'file:a.md']],
      closed: ['', undefined, ['file:a.md']],
      listClosed: ['', undefined, ['file:b.md', 'file:a.md']],
    },
  );
});

// Closed from its card, a file is there still, and Back may lead to it; a note may have been removed
test('A document forgotten is left if it is the one shown; a note leaves the way back too, a file stays on it', () => {
  const { trail, path, documents, store } = trailOf();
  for (const step of [open(note('n1')), jump(file('a.md')), follow(file('b.md')), follow(file('c.md'))]) step(trail);

  trail.forget('note:n1');
  trail.forget('file:a.md');
  const others = { path: path(), documents: documents() };
  trail.forget('file:c.md');
  trail.forget('file:b.md');
  const shown = { path: path(), documents: documents() };
  trail.forget('file:a.md');

  assert.deepEqual(
    { others, shown, last: { path: path(), documents: documents() }, kept: store.docs },
    { others: { path: 'a.md › b.md › c.md', documents: ['file:c.md', 'file:b.md'] }, shown: { path: 'a.md', documents: ['file:a.md'] }, last: { path: '', documents: [] }, kept: [] },
  );
});

// The panel draws what it is told is shown: the same as before while only a document put away is forgotten, or a file
// come to again, which is to be drawn from its line
test('The panel is told once of each step, what is shown being the same visit until another is come to', () => {
  const { trail, drawn } = trailOf();
  /** @param {() => void} step */
  const after = (step) => {
    const [before, times] = [trail.now().shown?.visit, drawn.times];
    step();
    return { told: drawn.times - times, other: trail.now().shown?.visit !== before };
  };

  assert.deepEqual(
    [
      after(() => trail.open(file('a.md'))),
      after(() => trail.follow(file('b.md'))),
      after(() => trail.forget('file:a.md')),
      after(() => trail.follow(file('b.md'))),
      after(() => trail.back()),
      after(() => trail.putAway()),
    ],
    [
      { told: 1, other: true },
      { told: 1, other: true },
      { told: 1, other: false },
      { told: 1, other: true },
      { told: 1, other: true },
      { told: 1, other: true },
    ],
  );
});

test('What turns out to be a folder gives its place on the trail to the files in it, and is no document', () => {
  const { trail, path, documents } = trailOf();
  trail.open(file('README.md'));
  trail.follow(file('assets'));

  trail.instead(files);

  assert.deepEqual([path(), documents()], ['README.md › Files', ['file:README.md']]);
});

test('A folder leads back to the same whether it was known for one or found out', () => {
  const folder = list('docs', { beside: true });
  /** @param {(step: Step) => (trail: Trail) => void} way @param {...(trail: Trail) => void} before */
  const both = (way, ...before) => [walk(...before, way(folder)), walk(...before, way(file('docs')), (trail) => trail.instead(folder))];

  assert.deepEqual(
    [both(open, open(files), pick(file('a.md'))), both(follow, open(files), pick(file('a.md'))), both(pick, open(changes))],
    [['docs', 'docs'], ['Files › a.md › docs', 'Files › a.md › docs'], ['Changes › docs', 'Changes › docs']],
  );
});

test('The browser keeps the documents, each as it is to be opened again, and a panel made anew has them', () => {
  const before = trailOf();
  before.trail.open({ kind: 'file', target: { path: 'D:/shop/limits.ts', line: 42, endLine: 48 } });
  before.reader.place = { view: 'source', scrollTop: 640 };
  before.trail.open(note('n1', 'Plan for the week'));
  before.readTo(515);
  before.trail.putAway();
  const kept = before.store.docs;

  const after = trailOf(kept);
  const [plan, limits] = after.trail.docs();
  assert.ok(limits?.kind === 'file');
  after.trail.open(limits);

  assert.deepEqual(
    { kept, plan, reopened: [limits.target, place(after.trail)] },
    {
      kept: [
        { key: 'note:n1', kind: 'note', name: 'Plan for the week', id: 'n1', session: 's1', place: { view: 'document', scrollTop: 515 } },
        { key: 'file:D:/shop/limits.ts', kind: 'file', name: 'limits.ts', path: 'D:/shop/limits.ts', line: 42, endLine: 48, place: { view: 'source', scrollTop: 640 } },
      ],
      plan: { key: 'note:n1', kind: 'note', name: 'Plan for the week', id: 'n1', session: 's1', list: undefined, place: { view: 'document', scrollTop: 515 } },
      reopened: [{ path: 'D:/shop/limits.ts', line: 42, endLine: 48 }, { view: 'source', scrollTop: 640 }],
    },
  );
});

test('The browser keeps the changes of a branch with the file and the place they were left at, though a page made anew puts others away before them', () => {
  const before = trailOf();
  for (const step of [open(branch), pick(change('a.js'))]) step(before.trail);
  before.readTo(120);
  before.trail.putAway();
  const kept = before.store.docs;
  const after = trailOf(kept);
  const read = changesKept(after.trail);
  after.trail.open(file('c.js'));

  const doc = { key: 'changes:s1', kind: 'changes', name: 'feat', of: 's1', path: 'a.js', place: { view: 'document', scrollTop: 120 } };
  assert.deepEqual({ kept, read, later: Array.isArray(after.store.docs) && after.store.docs[1] }, { kept: [doc], read: [['changes:s1', 'feat', 'a.js', 120]], later: doc });
});

// Each page of one browser writes them in the same place, and the browser is to open them as they are on the page used last
test('A document shown again is written down, though it is as it was before: another page may have written others since', () => {
  const { trail, store } = trailOf();
  trail.open(file('a.md'));
  trail.putAway();
  store.docs = [];
  trail.open(file('a.md'));

  assert.deepEqual(trailOf(store.docs).trail.docs().map((doc) => doc.key), ['file:a.md']);
});

test('A document that has another name by now is kept by the browser under that, as soon as it is told, and only then', () => {
  let name = 'Branch changes';
  const { trail, store } = trailOf();
  trail.open({ kind: 'list', list: { name: () => 'Branch changes', beside: true, asDocument: { of: 's1', name: () => name } } });
  trail.putAway();
  const before = store.writes;
  trail.noteNames();
  name = 'feat';
  trail.noteNames();
  trail.noteNames();

  assert.deepEqual([trailOf(store.docs).trail.docs().map((doc) => doc.name), store.writes - before], [['feat'], 1]);
});

test('What the browser kept that is no document is left out, and a place that is none with it', () => {
  const junk = [
    { kind: 'changes', name: 'feat', path: 'a.js' },
    null,
    'file',
    { kind: 'file' },
    { kind: 'note', id: 'n1', name: 'No session' },
    { kind: 'page', path: 'a.html' },
    { kind: 'file', path: 'a.md', name: 'a.md', place: { view: 'edit', scrollTop: 5 } },
    { kind: 'file', path: 'b.md', name: 'b.md', line: 'seven', place: { view: 'source', scrollTop: -1 } },
  ];

  assert.deepEqual(
    [trailOf(junk), trailOf({ docs: [] }), trailOf(undefined)].map(({ trail }) => trail.docs().map((doc) => [doc.key, doc.place])),
    [[['file:a.md', undefined], ['file:b.md', undefined]], [], []],
  );
});

// Two pages of one browser keep their documents in one place: a page that only went through lists has nothing to write
test('The documents are written down when one of them changed, not as lists are gone through', () => {
  const { trail, store } = trailOf();
  trail.open(changes);
  trail.open(files);
  trail.putAway();
  const lists = store.writes;

  trail.open(file('a.md'));

  assert.deepEqual([lists, store.writes], [0, 1]);
});

test('Back leads through the latest fifty steps, the list the first file was picked in staying beside them all', () => {
  const { trail } = trailOf();
  trail.open(files);
  trail.pick(file('first'));
  for (let link = 1; link <= 60; link++) trail.follow(file(`link ${link}`));

  const { behind, beside } = trail.now();

  assert.deepEqual([behind.length, behind.slice(0, 2).map(named), beside?.name()], [50, ['Files', 'link 11'], 'Files']);
});

test('What was come to last is what is shown, whatever goes from a trail grown too long', () => {
  const { trail } = trailOf();
  for (let step = 1; step <= 60; step++) trail.follow(list(`list ${step}`));
  const shown = [trail.now().shown];
  trail.follow(file('a.md'));
  shown.push(trail.now().shown);

  assert.deepEqual(shown.map((step) => step && named(step)), ['list 60', 'a.md']);
});

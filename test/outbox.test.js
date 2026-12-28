import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createOutbox, waitingSessions } from '../public/view/outbox.js';

// each test is in a browser of its own: what one leaves in its storage is not another's
beforeEach(() => {
  const { localStorage } = new JSDOM('', { url: 'http://localhost/' }).window;
  Object.assign(globalThis, { localStorage });
});

const at = '2026-11-10T12:00:00.000Z';
/** @param {string} id @param {object} [more] */
const prompt = (id, more) => ({ id, text: `Words of ${id}`, at, how: {}, ...more });
/** @typedef {ReturnType<typeof createOutbox>} Outbox */
/** The line, and which of it goes next. @param {Outbox} outbox */
const lineOf = (outbox) => [outbox.all().map(({ id, refused, picturesToCome }) => `${id}${picturesToCome === true ? ' without its pictures' : ''}${refused === undefined ? '' : `: ${refused}`}`), outbox.next()?.id];
/** @param {readonly string[]} ids */
function lineWith(ids) {
  const outbox = createOutbox('s1');
  for (const id of ids) outbox.add(prompt(id));
  return outbox;
}
const notGone = 'The prompt before it did not go.';

test('Each prompt of the line goes once the one before it is in the terminal, from whichever page it was sent', () => {
  const outbox = lineWith(['p1', 'p2']);
  const elsewhere = createOutbox('s1');
  elsewhere.add(prompt('p3'));

  const seen = [lineOf(outbox)];
  elsewhere.leave('p1');
  seen.push(lineOf(outbox));
  outbox.leave('p2');
  seen.push(lineOf(elsewhere));

  assert.deepEqual(seen, [[['p1', 'p2', 'p3'], 'p1'], [['p2', 'p3'], 'p2'], [['p3'], 'p3']]);
  assert.deepEqual(createOutbox('s2').all(), []);
});

test('What follows a refused prompt waits, and goes after it once that is sent again; what is sent after the refusal goes at once', () => {
  const outbox = lineWith(['p1', 'p2']);

  outbox.put('p1', { refused: 'Asleep.' });
  const seen = [lineOf(outbox)];
  outbox.add(prompt('p3'));
  outbox.add(prompt('p4'));
  seen.push(lineOf(outbox));
  outbox.leave('p3');
  outbox.sendAgain('p1');
  seen.push(lineOf(outbox));
  outbox.leave('p1');
  outbox.leave('p4');
  seen.push(lineOf(outbox));

  assert.deepEqual(seen, [
    [['p1: Asleep.', 'p2'], undefined],
    [['p1: Asleep.', 'p2', 'p3', 'p4'], 'p3'],
    [['p1', 'p2', 'p4'], 'p1'],
    [['p2'], 'p2'],
  ]);
});

test('What follows a prompt that was taken out of the line waits for the reader, and what follows that waits for it', () => {
  const outbox = lineWith(['p1', 'p2', 'p3', 'p4']);

  outbox.giveUp('p2');
  const taken = lineOf(outbox);
  outbox.leave('p1');
  const seen = [lineOf(outbox)];
  outbox.sendAgain('p3');
  seen.push(lineOf(outbox));

  assert.deepEqual(taken, [['p1', `p3: ${notGone}`, 'p4'], 'p1']);
  assert.deepEqual(seen, [[[`p3: ${notGone}`, 'p4'], undefined], [['p3', 'p4'], 'p3']]);
});

test('What is sent behind the prompt in the field follows that, though its pictures are not up yet: another page sends on past it', () => {
  const outbox = createOutbox('s1');
  outbox.add(prompt('p1', { picturesToCome: true }));

  outbox.add(prompt('p2'), 'p1');
  outbox.add(prompt('p3'), 'p1');
  createOutbox('s1').add(prompt('p4'));
  const seen = [lineOf(outbox)];
  outbox.leave('p4');
  outbox.put('p1', { picturesToCome: undefined, uploads: ['shot.png'] });
  seen.push(lineOf(outbox));
  outbox.leave('p1');
  outbox.giveUp('p2');
  seen.push(lineOf(outbox));

  assert.deepEqual(seen, [
    [['p1 without its pictures', 'p2', 'p3', 'p4'], 'p4'],
    [['p1', 'p2', 'p3'], 'p1'],
    [[`p3: ${notGone}`], undefined],
  ]);
});

test('A prompt under another id is the same one in the line, and nothing is told of it as told', () => {
  const outbox = lineWith(['p1', 'p2']);
  outbox.put('p1', { told: { lastInFeed: 'u1' } });

  outbox.goesByAnotherId('p1', 'It did not go.');
  outbox.add(prompt('p3'));
  outbox.goesByAnotherId('p3');
  const [first, , third] = outbox.all();
  const waits = outbox.next();
  outbox.leave(third?.id ?? '');
  outbox.sendAgain(first?.id ?? '');

  assert.notEqual(first?.id, 'p1');
  assert.deepEqual([first?.text, first?.refused, first?.told], ['Words of p1', 'It did not go.', undefined]);
  assert.deepEqual([third?.text, waits], ['Words of p3', third]);
  assert.equal(outbox.next()?.id, first?.id);
  assert.deepEqual(createOutbox('s1').all().map(({ after }) => after), [undefined, first?.id]);
});

test('A page opened anew has all that is known of a prompt, but for what is of no such shape', () => {
  const outbox = createOutbox('s1');
  const whole = prompt('p1', { how: { now: true, throughFile: true }, uploads: ['shot.png'], told: { lastInFeed: 'u1' } });
  outbox.add(whole);
  outbox.add(prompt('p2', { told: { lastInFeed: undefined, postponed: 'A menu is open.' }, picturesToCome: true }));

  const reopened = createOutbox('s1').all();
  const [kept] = JSON.parse(localStorage.getItem('viewer.prompts.s1') ?? '');
  const odd = { id: 'p3', text: 'Odd', at, after: 'p9', how: { now: 1, throughFile: 'yes' }, uploads: 'shot.png', told: 'yes', refused: 4, picturesToCome: 1 };
  localStorage.setItem('viewer.prompts.s1', JSON.stringify([kept, 'p4', { id: 'p5', at }, { id: 'p6', text: 'No time' }, odd]));
  const amongOthers = createOutbox('s1').all();
  localStorage.setItem('viewer.prompts.s1', '{"p1": {}}');

  assert.deepEqual(reopened, [{ ...whole, after: undefined }, { ...prompt('p2', { told: { lastInFeed: undefined, postponed: 'A menu is open.' }, picturesToCome: true }), after: 'p1' }]);
  assert.deepEqual(amongOthers, [{ ...whole, after: undefined }, { id: 'p3', text: 'Odd', at, how: {}, after: undefined }]);
  assert.deepEqual(createOutbox('s1').all(), []);
});

/** A page of an older version is open in another tab still, or was: it keeps a line of its own. @param {readonly object[]} line @param {string} [session] */
const leftByOlder = (line, session = 's1') => localStorage.setItem(`viewer.outbox.${session}`, JSON.stringify(line));

// it kept them in their order alone, and none went behind one refused. It sends what it finds in its line as words alone: it is to
// find nothing of this one there
test('What a page of an older version put in its line is taken into this one, behind what goes by itself there, one after another', () => {
  const outbox = lineWith(['p1']);
  outbox.add(prompt('p2', { uploads: ['shot.png'], refused: 'Asleep.' }));
  // one with no words was to send the queue of the agent on
  leftByOlder([{ id: 'o1', text: 'Run the tests', at, refused: 'Too long.' }, { id: 'o0', text: ' ', at }, { id: 'o2', text: 'Then commit', at }]);

  const taken = lineOf(outbox);
  const kept = createOutbox('s1').all();
  leftByOlder([{ id: 'o3', text: 'And push', at }]);
  leftByOlder([{ id: 'o0', text: '', at }], 's2');
  createOutbox('s2').all();
  outbox.leave('p1');
  const later = outbox.next();
  outbox.sendAgain('o1');

  assert.deepEqual(taken, [['p1', 'p2: Asleep.', 'o1: Too long.', 'o2'], 'p1']);
  // it may have sent them, and lost the answer
  assert.deepEqual(kept.slice(2).map(({ after, told }) => [after, told]), [['p1', { lastInFeed: undefined }], ['o1', { lastInFeed: undefined }]]);
  assert.deepEqual([later?.id, outbox.next()?.id, waitingSessions()], ['o3', 'o1', ['s1']]);
});

test('What a page of an older version put in its line stays there while the browser has no room for it here', (t) => {
  leftByOlder([{ id: 'o1', text: 'Run the tests', at }]);
  const full = t.mock.method(Object.getPrototypeOf(localStorage), 'setItem', () => {
    throw new Error('QuotaExceededError');
  });
  const outbox = createOutbox('s1');

  const seen = [lineOf(outbox), lineOf(outbox), localStorage.getItem('viewer.outbox.s1') !== null];
  full.mock.restore();
  seen.push(lineOf(createOutbox('s1')), localStorage.getItem('viewer.outbox.s1') !== null);

  assert.deepEqual(seen, [[['o1'], 'o1'], [['o1'], 'o1'], true, [['o1'], 'o1'], false]);
});

test('What the browser has no room for this page alone has, until there is room', (t) => {
  const outbox = createOutbox('s1');
  outbox.add(prompt('p1'));
  const inBrowser = () => JSON.parse(localStorage.getItem('viewer.prompts.s1') ?? '[]').map((/** @type {{ id: string }} */ { id }) => id);
  const full = t.mock.method(Object.getPrototypeOf(localStorage), 'setItem', () => {
    throw new Error('QuotaExceededError');
  });

  const seen = [[outbox.isKept(), lineOf(outbox), inBrowser()]];
  outbox.add(prompt('p2'));
  seen.push([outbox.isKept(), lineOf(outbox), inBrowser()]);
  full.mock.restore();
  outbox.leave('p1');
  seen.push([outbox.isKept(), lineOf(outbox), inBrowser()]);

  assert.deepEqual(seen, [
    [true, [['p1'], 'p1'], ['p1']],
    [false, [['p1', 'p2'], 'p1'], ['p1']],
    [true, [['p2'], 'p2'], ['p2']],
  ]);
});

// for the page to send those of sessions not open too; other things the browser keeps are not taken for them
test('The sessions with prompts in their lines are told by what the browser keeps, none where it keeps nothing', () => {
  for (const session of ['s1', 's2']) createOutbox(session).add(prompt('p1'));
  localStorage.setItem('viewer.box.s3', 'Half a prompt');
  leftByOlder([{ id: 'o1', text: 'Run the tests', at }], 's4');

  const sessions = waitingSessions();
  const refuse = () => {
    throw new Error('SecurityError');
  };
  Object.assign(globalThis, { localStorage: new Proxy({}, { ownKeys: refuse }) });

  assert.deepEqual([sessions, waitingSessions()], [['s1', 's2', 's4'], []]);
});

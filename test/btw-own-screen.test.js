import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sidePanel } from '../server/btw.js';
import { composerOver } from '../test-support/agents.js';
import { inPane } from '../test-support/session-place.js';

const session = '7d4e1b20-2222-4333-8444-955566667777';
const question = 'is this bed too dry?';

/** @param {string} text */
const dim = (text) => `\u001b[38;2;168;168;168m${text}\u001b[0m`;
/** @param {string} text */
const bold = (text) => `\u001b[1m${text}\u001b[0m`;
/** @param {string} line */
const plain = (line) => line.replace(/\u001b\[[\d;]*m/g, '');
/** The words of a line in as many lines as they take, each as far in as the first. @param {string} line @param {number} width */
function wrapped(line, width) {
  const indent = line.slice(0, line.search(/\S|$/));
  /** @type {string[]} */
  const lines = [];
  for (const word of line.trim().split(' ')) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(`${indent}${word}`);
  }
  return lines;
}

/** What Claude Code tells under the answer while something it asks waits for the panel to be closed. */
const requestWaits = 'A request is waiting for your answer. It shows once this panel closes.';

/**
 * Claude Code 2.1.358 where it does not draw on the alternate screen, with /btw in its box. The panel of a side question has no edge of its
 * own there: it stands under the conversation, in the place of the box, or at work over the box, which takes no key then. All is drawn one
 * line after another, and what the terminal has no room for is scrolled off, to stay as it was drawn.
 *
 * @typedef {object} Start
 * @property {'busy' | 'idle'} [status] - busy, unless told
 * @property {string} [answer] - to a side question
 * @property {number} [rows] - of the terminal; its last one stays blank
 * @property {number} [columns]
 * @property {readonly string[]} [before] - the side questions asked before
 * @property {readonly string[]} [said] - the end of the conversation
 * @property {string} [openFor] - the side question whose panel is open already, asked last
 * @property {readonly string[]} [scrolledTo] - the lines in view, its pane scrolled up in herdr
 * @property {boolean} [isColoured] - it is, unless told
 * @property {number} [thinks] - for so many looks: longer than a panel is waited for, unless told
 * @property {boolean} [asks] - whether Claude asks something once the panel is open: that waits for it to be closed
 *
 * @param {Start} [start]
 */
function claudeOnOwnScreen(start = {}) {
  const { status = 'busy', answer = 'Water it.', rows = 25, columns = 80, before = [], said = [dim('✻ Worked for 5s')], openFor, scrolledTo, isColoured = true, thinks = 30, asks = false } = start;
  const width = columns - 1;
  const rule = dim('─'.repeat(width));
  const height = Math.max(5, rows - 12);
  const lines = answer.split('\n').flatMap((line) => wrapped(line, width - 4));
  const state = { box: '', typed: '', stops: 0, asked: [...before, ...(openFor === undefined ? [] : [openFor])] };
  /** @type {{ looksLeft: number, scroll: number } | undefined} */
  let panel = openFor === undefined ? undefined : { looksLeft: 0, scroll: 0 };

  const box = () => [rule, ...wrapped(`❯ ${state.box}`, width), rule, dim('  ⏸ manual mode on')];
  const dialog = [rule, ' Bash command', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' tab to amend · esc to cancel'];
  /** @param {{ looksLeft: number, scroll: number }} open */
  const shownPanel = ({ looksLeft, scroll }) => {
    const isAnswered = looksLeft === 0;
    const isOneOfSeveral = state.asked.length > 1;
    const keys = [
      ...(isAnswered && lines.length > height ? ['↑/↓ to scroll'] : []),
      ...(isOneOfSeveral ? ['tab to browse'] : []),
      ...(isAnswered ? ['c to copy', 'f to fork'] : []),
      ...(isOneOfSeveral ? ['x to clear history'] : []),
      'esc to close',
    ];
    const listed = state.asked.slice(-6).map((one) => (one.length > width - 8 ? `${one.slice(0, width - 9)}…` : one));
    const folded = state.asked.length - listed.length;
    return [
      ...(folded > 0 ? [`  ${dim(`(+${folded} earlier /btw)`)}`] : []),
      ...listed.map((one, at) => (at === listed.length - 1 ? `  ${bold('/btw ')}${dim(one)}` : `  ${dim(`/btw ${one}`)}`)),
      '',
      ...(isAnswered ? lines.slice(scroll, scroll + height).map((line) => (line === '' ? '' : `    ${line}`)) : ['    ✻ Answering…']),
      '',
      ...(isAnswered && asks ? [...wrapped(requestWaits, width - 4).map((line) => `  ${dim(line)}`), ''] : []),
      ...wrapped(keys.join(' · '), width - 4).map((line) => `  ${dim(line)}`),
    ];
  };
  const underConversation = () => {
    if (panel === undefined) return asks && state.asked.length > before.length ? dialog : box();
    return status === 'busy' ? [...shownPanel(panel), '', ...box()] : [...wrapped(`❯ /btw ${state.asked.at(-1)}`, width), '', ...shownPanel(panel)];
  };
  const atWork = status === 'busy' ? ['❯ rake the paths', '', dim('✽ Raking…'), ''] : [];
  const frame = () => [`${dim('●')} Watered.`, '', ...said, '', ...atWork, ...underConversation()];

  /** All that was drawn, the lines scrolled off first. @type {string[]} */
  let all = [];
  /** How many of them were drawn last. */
  let last = 0;
  const draw = () => {
    const now = frame();
    // with fewer lines than before, some that are scrolled off come into view: all is drawn anew then
    const kept = now.length < last ? 0 : Math.max(0, last - (rows - 1));
    all = [...all.slice(0, now.length < last ? undefined : all.length - last + kept), ...now.slice(kept)];
    last = now.length;
  };
  draw();

  /** @param {string} key */
  const press = (key) => {
    if (panel === undefined && key === 'esc') state.stops++;
    if (panel === undefined && key === 'enter') {
      if (state.box.startsWith('/btw ')) [state.asked, panel] = [[...state.asked, state.box.slice('/btw '.length)], { looksLeft: thinks, scroll: 0 }];
      state.box = '';
    } else if (panel !== undefined) {
      if (key === 'down') panel.scroll = Math.min(panel.scroll + 3, Math.max(0, lines.length - height));
      if (key === 'esc') panel = undefined;
    }
  };
  return {
    state,
    isPanelOpen: () => panel !== undefined,
    status: () => (state.stops > 0 ? 'idle' : status),
    /** @type {import('../server/composer.js').RunHerdr} */
    async run(args) {
      const [, command, , ...rest] = args;
      if (command === 'send-text') state.typed += rest.join(' ');
      if (command === 'send-text' && panel === undefined) state.box += rest.join(' ');
      if (command === 'send-keys') rest.forEach(press);
      if (command === 'read' && panel !== undefined && panel.looksLeft > 0) panel.looksLeft--;
      draw();
      if (command !== 'read') return { ok: true, json: { result: { type: 'ok' } }, text: '' };
      const inView = args.includes('visible') ? scrolledTo : undefined;
      const shown = inView ?? (args.includes('recent') ? all : all.slice(-Math.min(rows - 1, last)));
      return { ok: true, json: undefined, text: isColoured && args.includes('ansi') ? shown.join('\r\n') : shown.map(plain).join('\n') };
    },
  };
}

/** @param {Pick<ReturnType<typeof claudeOnOwnScreen>, 'run' | 'status'>} claude */
const composerTo = (claude) => composerOver({ herdr: claude.run, find: (id) => inPane({ agent: 'claude', pane: 'w1:p1', status: claude.status() })(id) });

/** What a side question of the page came to: what it was told, all that was typed, and the terminal after it. @param {Start} start @param {string} [asked] */
async function askedOf(start, asked = question) {
  const claude = claudeOnOwnScreen(start);
  const told = await composerTo(claude).btw(session, asked);
  return { told, typed: claude.state.typed, isOpen: claude.isPanelOpen(), stops: claude.state.stops };
}
/** Asked once, the panel closed after it and the turn not stopped. @param {{ ok: true, answer: string } | { ok: false, error: string }} told @param {string} [asked] */
const asIsRight = (told, asked = question) => ({ told, typed: `/btw ${asked}`, isOpen: false, stops: 0 });

/** With words that a terminal breaks, blank lines at the edges of what the panel has in view, a list and a table. */
const plan = [
  'The beds by the north wall dry out first: the old shed keeps the rain off them, and the soil there is mostly sand.',
  '',
  '- the sunny one: twice a week',
  '  - with mulch',
  '- the shady one: once will do',
  '',
  '┌───────┬───────┐',
  '│ Bed   │ Water │',
  '├───────┼───────┤',
  '│ sunny │ twice │',
  '└───────┴───────┘',
  '',
  ...Array.from({ length: 24 }, (_, at) => (at % 5 === 2 ? '' : `Step ${at + 1} of the plan.`)),
  'So much for this year.',
].join('\n');
const earlier = Array.from({ length: 9 }, (_, at) => `which bed is the driest in week ${at + 1}?`);
const longQuestion = 'is the bed that lies behind the old shed by the north wall of the garden too dry for the tomatoes that are to stand there in spring, or not?';

for (const [where, status] of /** @type {const} */ ([['over the box while Claude works', 'busy'], ['in the place of the box', 'idle']])) {
  /** @type {readonly [what: string, start: Start, asked?: string][]} */
  const states = [
    ['a short answer', {}],
    ['one longer than the panel', { answer: plan }],
    ['in no colours', { answer: plan, isColoured: false }],
    ['200 columns', { answer: plan, columns: 200 }],
    ['40 columns', { answer: plan, columns: 40 }],
    ['under earlier questions', { answer: plan, before: earlier }],
    ['a question longer than a line', { answer: plan, before: earlier }, longQuestion],
    ['in a pane scrolled up', { answer: plan, scrolledTo: ['● An earlier answer'] }],
  ];
  for (const [what, start, asked] of states) {
    test(`Without the alternate screen: a side question is answered, its panel ${where}: ${what}`, async () => {
      assert.deepEqual(await askedOf({ status, ...start }, asked), asIsRight({ ok: true, answer: start.answer ?? 'Water it.' }, asked));
    });
  }
}

test('Without the alternate screen: what Claude asks while a side question’s panel is open is no part of the answer', async () => {
  assert.deepEqual(await askedOf({ answer: plan, asks: true }), asIsRight({ ok: true, answer: plan }));
});

// The question is scrolled off a low terminal, and in a lower one a part of the answer: what is in view after a ↓, which moves the panel by
// three lines, has to go on from what was before
test('Without the alternate screen: a low terminal gives the whole answer or none, and has its box back', async () => {
  const unreadable = /** @type {const} */ ({ ok: false, error: 'answer-unreadable' });
  /** The rows that it takes to give one. @param {Start} start */
  const least = async (start) => {
    const given = [];
    for (let rows = 9; rows <= 30; rows++) {
      const outcome = await askedOf({ ...start, rows });
      assert.deepEqual({ rows, ...outcome }, { rows, ...asIsRight(outcome.told.ok ? { ok: true, answer: start.answer ?? 'Water it.' } : unreadable) });
      given.push(outcome.told.ok);
    }
    return 9 + given.lastIndexOf(false) + 1;
  };

  const underOne = { answer: plan, before: earlier.slice(0, 1) };
  const atWork = [await least({}), await least({ answer: plan }), await least(underOne), await least({ ...underOne, columns: 40, asks: true })];
  const atRest = [await least({ status: 'idle' }), await least({ status: 'idle', answer: plan }), await least({ status: 'idle', ...underOne })];
  assert.deepEqual({ atWork, atRest }, { atWork: [9, 13, 14, 19], atRest: [9, 9, 9] });
});

// Of a question that was asked before the viewer restarted nothing is typed again
test('Without the alternate screen: the answer in a panel still open is read once it is asked for again, and not the one to another question', async () => {
  /** @param {Start} start */
  const resumed = async (start) => {
    const claude = claudeOnOwnScreen({ answer: plan, ...start });
    return { told: await composerTo(claude).resumeBtw(session, question), typed: claude.state.typed, isOpen: claude.isPanelOpen(), stops: claude.state.stops };
  };
  const read = { told: { ok: true, answer: plan }, typed: '', isOpen: false, stops: 0 };
  const leftAlone = { told: { ok: false, error: 'panel-closed' }, typed: '', isOpen: true, stops: 0 };

  const another = 'which bed is the driest?';
  assert.deepEqual([await resumed({ openFor: question }), await resumed({ openFor: question, status: 'idle', rows: 9 })], [read, read]);
  assert.deepEqual([await resumed({ openFor: another }), await resumed({ openFor: another, rows: 14 }), await resumed({})], [leftAlone, leftAlone, { ...leftAlone, isOpen: false }]);
});

// The panel takes the keys: a prompt typed there would be lost, or fork the conversation with its first f. Esc closes it; once more, and it stops
// Claude
test('Without the alternate screen: a panel left open is closed before a prompt, a side question or a stop', async () => {
  for (const start of /** @type {readonly Start[]} */ ([{}, { status: 'idle' }, { rows: 14, answer: plan }, { rows: 9 }])) {
    /** @param {(composer: ReturnType<typeof composerTo>) => Promise<{ ok: boolean }>} command */
    const afterIt = async (command) => {
      const claude = claudeOnOwnScreen({ ...start, openFor: 'which bed is the driest?' });
      const { ok } = await command(composerTo(claude));
      return { ok, typed: claude.state.typed, isOpen: claude.isPanelOpen(), stops: claude.state.stops };
    };

    const sent = await afterIt((composer) => composer.send(session, 'fix the hose'));
    const asked = await afterIt((composer) => composer.btw(session, question));
    const stopped = await afterIt((composer) => composer.interrupt(session));

    assert.deepEqual({ start, sent, asked, stopped }, {
      start,
      sent: { ok: true, typed: 'fix the hose', isOpen: false, stops: 0 },
      asked: { ok: true, typed: `/btw ${question}`, isOpen: false, stops: 0 },
      stopped: { ok: true, typed: '', isOpen: false, stops: 1 },
    });
  }
});

/** The end of an answer that quotes a panel. */
const quoted = ['  /btw is this bed too dry?', '', '    Water it.', '', '  c to copy · f to fork · esc to close'];

// Of a quoted one a low terminal shows the end alone, as of one that is open
test('Without the alternate screen: what the conversation ends with is not taken for a panel', async () => {
  const inOneColour = quoted.map((line) => line.replace(/\S.*/, (words) => `\u001b[38;2;177;185;249m${words}\u001b[0m`));
  const wordByWord = quoted.map((line) => line.replace(/\S+/g, (word) => `\u001b[38;5;1m${word}\u001b[0m`));
  // as Python: "is" is a word of the language
  const oneWord = quoted.map((line) => line.replace(/\bis\b/, (word) => `\u001b[38;5;12m${word}\u001b[0m`));
  const ends = [
    ['● It looks like this:', '', ...quoted],
    ['● It looks like this:', '', ...inOneColour],
    ['● It looks like this:', '', ...wordByWord],
    ['● It looks like this:', '', ...oneWord],
    ['● Its box, with a line under it:', '', '  ──────────', '  ❯ half a thought', '  ──────────', '    a hint', '  esc to close'],
    ['● Three keys:', '    c copies the answer', '  c to copy · f to fork · esc to close'],
    ['● So it goes on:', '', ...Array(30).fill('  Rake the paths.'), '', '  c to copy · f to fork · esc to close'],
  ];
  for (const [said, rows] of ends.flatMap((said) => /** @type {const} */ ([[said, 25], [said, 9]]))) {
    const claude = claudeOnOwnScreen({ status: 'idle', said, rows });

    const { ok } = await composerTo(claude).send(session, 'fix the hose');

    assert.deepEqual({ said, rows, ok, typed: claude.state.typed, stops: claude.state.stops }, { said, rows, ok: true, typed: 'fix the hose', stops: 0 });
  }
});

// /status and /tasks end so: with their first lines scrolled off, too, they are not for a question
test('Without the alternate screen: another panel of Claude Code’s that Esc closes is none of a side question', () => {
  const others = [['    the path to it', '    does not exist', '', '  ←/→ to switch · esc to close'], ['', '  esc to close']];

  assert.deepEqual(others.map((lines) => sidePanel(lines.join('\n'), question)), [undefined, undefined]);
});

// Its last lines tell what is open there
test('Without the alternate screen: a panel quoted at the end of what is in view, in a pane scrolled up, is not taken for one', async () => {
  const claude = claudeOnOwnScreen({ scrolledTo: quoted });

  const { ok } = await composerTo(claude).send(session, 'fix the hose');

  assert.deepEqual({ ok, typed: claude.state.typed, stops: claude.state.stops }, { ok: true, typed: 'fix the hose', stops: 0 });
});

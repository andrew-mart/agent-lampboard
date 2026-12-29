import '../test-support/quick-clock.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withPaste } from '../server/herdr.js';
import { composerOver as createComposer } from '../test-support/agents.js';
import { pressing } from '../test-support/dialogs.js';
import { claudeIs, codexes, codexIs, session, side } from '../test-support/driven-agents.js';
import { inPane } from '../test-support/session-place.js';
import { deafAfter, losingItsFirstEnter, meanwhile, showing, simulatedAgy, simulatedClaude, simulatedCodex, withoutKey } from '../test-support/simulated-agents.js';

/**
 * @typedef {ReturnType<typeof createComposer>} Composer
 * @typedef {import('../test-support/simulated-agents.js').SimulatedAgent} SimulatedAgent
 * @typedef {import('../test-support/simulated-agents.js').Trouble} Trouble
 */

/** @param {'busy' | 'idle'} status @returns {(agent: SimulatedAgent) => Composer} */
const agyIs = (status) => (agent) => createComposer({ herdr: agent.run, find: inPane({ agent: 'agy', pane: 'w1:p1', status }) });

/** The message that the rewind's menu lists. @type {readonly import('../server/rewind.js').MenuMessage[]} */
const listed = [{ prompt: 'Add a price filter', sentAt: undefined, rewind: { rewoundFrom: 'p1', lastPrompt: 'p2' } }];

/** What the page is told the session asks. @param {Composer} composer @param {string} [id] - this one, unless told */
const askedIn = async (composer, id = session) => {
  const live = await composer.liveState(id);
  return live.state === 'live' ? live.dialog : undefined;
};
/**
 * An answer to it, this pressed there — or to a question the page still shows, once nothing is asked.
 * @param {string} name
 * @param {string} [words] - one's own
 * @param {Parameters<Composer['answer']>[2]} [messages] It reads what the rewind's menu lists.
 */
const answering = (name, words, messages = async () => listed) => async (/** @type {Composer} */ composer) => {
  const asked = await askedIn(composer);
  const answer = asked === undefined ? { dialog: 'gone', pressed: { option: 0 }, words: '' } : pressing(asked, name, words);
  return composer.answer(session, answer, messages);
};
/** @param {string} prompt @param {'both' | 'conversation'} action */
const rewinding = (prompt, action) => (/** @type {Composer} */ composer) => composer.rewind(session, { stepsUp: 1, prompt, sentAt: undefined, action });

/**
 * @typedef {object} Command — of the page, in an agent's terminal
 * @property {string} name
 * @property {(trouble?: Trouble, more?: object) => SimulatedAgent} starts — more: how its agent is started, where the row does not say
 * @property {(agent: SimulatedAgent) => Composer} over
 * @property {(composer: Composer) => Promise<{ ok: boolean, error?: string }>} command
 * @property {readonly string[]} sent — all it sends there
 * @property {readonly string[]} refused — what comes of herdr refusing each of that in turn: the error the page is told, or
 *   ok; and what goes to the terminal after
 */

/**
 * A command as the table tells it: over an agent at work, and one that fails and sends nothing more when herdr refuses
 * something of it, unless told.
 * @template Start
 * @typedef {object} Row
 * @property {Start} [start]
 * @property {'busy' | 'idle'} [status]
 * @property {Command['command']} command
 * @property {Command['sent']} sent
 * @property {Command['refused']} [refused]
 */
/** @param {Command['sent']} sent */
const failing = (sent) => sent.map(() => 'send-failed');
/** @param {string} name @param {Row<Parameters<typeof simulatedClaude>[0]>} row @returns {Command} */
const claude = (name, { start, status = 'busy', command, sent, refused = failing(sent) }) =>
  ({ name: `Claude Code: ${name}`, starts: (trouble, more) => simulatedClaude({ ...more, ...start, trouble }), over: claudeIs(status), command, sent, refused });
/** @param {string} name @param {Row<Parameters<typeof simulatedAgy>[0]>} row @returns {Command} */
const agy = (name, { start, status = 'busy', command, sent, refused = failing(sent) }) =>
  ({ name: `agy: ${name}`, starts: (trouble) => simulatedAgy({ ...start, trouble }), over: agyIs(status), command, sent, refused });
/** On every system. @param {string} name @param {Row<Parameters<typeof simulatedCodex>[0]>} row @returns {Command[]} */
const codex = (name, { start, status = 'busy', command, sent, refused = failing(sent) }) =>
  codexes.map(([on, is]) => ({ name: `${on}: ${name}`, starts: (trouble, more) => simulatedCodex({ ...more, ...start, trouble }), over: is(status), command, sent, refused }));

/**
 * A draft of somebody's in the box is out of it meanwhile. Claude Code brings it back by itself as soon as something was sent, but one that
 * is a command, and after what sends nothing: its key does that then, behind Backspaces for what may be typed there since. A command that
 * needs the box empty is refused where it cannot be.
 */
const overDrafts = [
  claude('a prompt, a draft in the box', { start: { box: 'half a thought' }, command: (c) => c.send(session, 'fix the flaky test'), sent: ['ctrl+s', 'fix the flaky test', 'enter'], refused: ['ok, fix the flaky test, enter', 'send-failed, backspace×3 ctrl+s', 'send-failed'] }),
  claude('a prompt, a command for the shell in the box', { start: { box: '!npm test' }, command: (c) => c.send(session, 'fix the flaky test'), sent: ['ctrl+s', 'fix the flaky test', 'enter', 'backspace×3 ctrl+s'], refused: ['box-not-empty', 'send-failed, backspace×3 ctrl+s', 'send-failed', 'ok'] }),
  claude('a prompt now, a draft in the box', { start: { box: 'half a thought' }, command: (c) => c.sendNow(session, 'fix the flaky test'), sent: ['ctrl+s', 'fix the flaky test', 'ctrl+x', 'ctrl+s'], refused: ['ok, fix the flaky test, ctrl+x, ctrl+s', 'send-failed, backspace×3 ctrl+s', 'send-failed', 'send-failed'] }),
  claude('its queue now, a draft in the box', { start: { box: 'half a thought', queue: ['Check the limits'] }, command: (c) => c.sendNow(session, ''), sent: ['ctrl+s', 'ctrl+x', 'ctrl+s', 'backspace×3 ctrl+s'], refused: ['box-not-empty', 'send-failed, backspace×3 ctrl+s', 'send-failed, backspace×3 ctrl+s', 'ok'] }),
  claude('its queue taken back, a draft in the box', { start: { box: 'half a thought', queue: ['Check the limits'] }, command: (c) => c.takeBackQueue(session), sent: ['ctrl+s', 'up', 'backspace×26', 'backspace×3 ctrl+s'], refused: ['box-not-empty', 'send-failed, backspace×3 ctrl+s', 'ok, backspace×26, backspace×3 ctrl+s', 'ok'] }),
  claude('a side question, a draft in the box', { start: { box: 'half a thought' }, command: (c) => c.btw(session, 'where is the limit?'), sent: ['ctrl+s', '/btw where is the limit?', 'enter', 'down', 'esc'], refused: ['box-not-empty', 'not-asked, backspace×3 ctrl+s', 'not-asked', 'ok, esc', 'ok'] }),
  claude('the model picker opened, a draft in the box', { start: { box: 'half a thought' }, command: (c) => c.send(session, '/model'), sent: ['ctrl+s', '/model', 'enter'], refused: ['box-not-empty', 'send-failed, backspace×3 ctrl+s', 'send-failed'] }),
  claude('stopped, a draft in the box', { start: { box: 'half a thought', stopped: 'fix the flaky test' }, command: (c) => c.interrupt(session), sent: ['ctrl+s', 'esc', 'esc×2', 'backspace×3 ctrl+s'], refused: ['asking, esc, esc, esc', 'send-failed, backspace×3 ctrl+s', 'box-not-cleared', 'ok'] }),
  // the message rewound to comes into the box as the command is over, in the place of a draft that came back by itself: no command opens the menu
  claude('rewound, a draft in the box', {
    start: { box: 'half a thought' },
    status: 'idle',
    command: rewinding('Add a price filter', 'conversation'),
    sent: ['ctrl+s', 'esc×2', 'down×4 up', 'enter', '1', 'esc×2', 'backspace×3 ctrl+s'],
    refused: ['ok, esc×2, /rewind, enter, down×4 up, enter, 1, esc×2', 'menu-not-shown, backspace×3 ctrl+s', 'message-not-found, esc, backspace×3 ctrl+s', 'message-not-found, esc, backspace×3 ctrl+s', 'not-finished, esc, esc, backspace×3 ctrl+s', 'ok', 'ok'],
  }),
  claude('the menu of a rewind opened, a draft in the box', { start: { box: 'half a thought' }, status: 'idle', command: (c) => c.send(session, '/rewind'), sent: ['ctrl+s', 'esc×2'], refused: ['box-not-empty', 'not-sent, backspace×3 ctrl+s'] }),
];

/** With a side question's panel open: under its edge or, where Claude Code does not draw on the alternate screen, over the box, which shows then. */
const panelsOfClaude = /** @type {const} */ ([['under its edge', { shows: 'panel' }], ['over the box', { shows: 'panel', isOnOwnScreen: true }]]);
const withPanelOpen = panelsOfClaude.flatMap(([where, start]) => [
  claude(`stopped, a side question open ${where}`, { start: { ...start, stopped: 'fix the flaky test' }, command: (c) => c.interrupt(session), sent: ['esc', 'esc', 'esc×2'], refused: ['asking', 'send-failed', 'box-not-cleared'] }),
  claude(`a prompt, a side question open ${where}`, { start, command: (c) => c.send(session, 'fix the flaky test'), sent: ['esc', 'fix the flaky test', 'enter'], refused: ['asking', 'send-failed', 'send-failed'] }),
  claude(`a prompt now, a side question open ${where}`, { start, command: (c) => c.sendNow(session, 'fix the flaky test'), sent: ['esc', 'fix the flaky test', 'ctrl+x', 'ctrl+s'], refused: ['asking', 'send-failed', 'send-failed', 'send-failed'] }),
  claude(`a side question, another open ${where}`, {
    start,
    command: (c) => c.btw(session, 'where is the limit?'),
    sent: ['esc', '/btw where is the limit?', 'enter', 'down', 'esc'],
    refused: ['screen-unreadable', 'not-asked', 'not-asked', 'ok, esc', 'ok'],
  }),
]);

const inClaude = [
  claude('a prompt', { command: (c) => c.send(session, 'fix the flaky test'), sent: ['fix the flaky test', 'enter'] }),
  claude('a prompt now', { start: { queue: ['later'] }, command: (c) => c.sendNow(session, 'fix the flaky test'), sent: ['fix the flaky test', 'ctrl+x', 'ctrl+s'] }),
  claude('a prompt now, with what nobody sees in it', { command: (c) => c.sendNow(session, 'fix \u2066the\u2069 flaky\u200b test'), sent: ['fix the flaky test', 'ctrl+x', 'ctrl+s'] }),
  claude('its queue now', { start: { queue: ['Check the limits'] }, command: (c) => c.sendNow(session, ''), sent: ['ctrl+x', 'ctrl+s'] }),
  claude('its queue taken back', { start: { queue: ['Check the limits'] }, command: (c) => c.takeBackQueue(session), sent: ['up', 'backspace×26'], refused: ['send-failed', 'ok, backspace×26'] }),
  claude('a draft cleared', { start: { box: 'half a thought' }, command: (c) => c.clearInput(session), sent: ['backspace×24', 'delete×24'] }),
  claude('a side question', { command: (c) => c.btw(session, 'where is the limit?'), sent: ['/btw where is the limit?', 'enter', 'down', 'esc'], refused: ['not-asked', 'not-asked', 'ok, esc', 'ok'] }),
  claude('a side question, with what nobody sees in it', { command: (c) => c.btw(session, 'where\u00a0is \u200ethe lim\u00adit?'), sent: ['/btw where is the limit?', 'enter', 'down', 'esc'], refused: ['not-asked', 'not-asked', 'ok, esc', 'ok'] }),
  claude('a side question, its panel over the box', { start: { isOnOwnScreen: true }, command: (c) => c.btw(session, 'where is the limit?'), sent: ['/btw where is the limit?', 'enter', 'down', 'esc'], refused: ['not-asked', 'not-asked', 'ok, esc', 'ok'] }),
  claude('an answer', { start: { shows: 'question' }, command: answering('Green'), sent: ['2'] }),
  claude('an answer in own words', { start: { shows: 'question' }, command: answering('Type something', 'Purple'), sent: ['3', 'Purple', 'enter'] }),
  claude('the model picker opened', { command: (c) => c.send(session, '/model'), sent: ['/model', 'enter'] }),
  claude('a model picked', { start: { shows: 'models' }, command: answering('Opus'), sent: ['down', 's'] }),
  claude('rewound', {
    status: 'idle',
    command: rewinding('Add a price filter', 'conversation'),
    sent: ['/rewind', 'enter', 'down×4 up', 'enter', '1', 'esc×2'],
    refused: ['menu-not-shown', 'menu-not-shown', 'message-not-found, esc', 'message-not-found, esc', 'not-finished, esc, esc', 'ok'],
  }),
  claude('its rewind answered', { start: { shows: 'confirmation' }, status: 'idle', command: answering('Restore conversation'), sent: ['1', 'esc×2'], refused: ['send-failed', 'ok'] }),
  claude('its rewind answered, the cursor on a summary', { start: { shows: 'confirmation', action: 1 }, status: 'idle', command: answering('Restore conversation'), sent: ['up', 'enter', 'esc×2'], refused: ['send-failed', 'send-failed', 'ok'] }),
  claude('stopped', { start: { stopped: 'fix the flaky test' }, command: (c) => c.interrupt(session), sent: ['esc', 'esc×2'], refused: ['send-failed', 'box-not-cleared'] }),
  ...withPanelOpen,
  // of a prompt back in the box that ends in a file the list of files is open, and takes the first of the two
  claude('stopped, the prompt ending in a file', { start: { stopped: 'look at @garden.md' }, command: (c) => c.interrupt(session), sent: ['esc', 'esc×2', 'esc'], refused: ['send-failed', 'box-not-cleared', 'box-not-cleared'] }),
  // what Claude Code has open of its own takes an Esc, and the turn goes on
  claude('stopped, its shortcuts open', { start: { isHelpOpen: true, stopped: 'fix the flaky test' }, command: (c) => c.interrupt(session), sent: ['esc', 'esc', 'esc×2'], refused: ['send-failed', 'send-failed', 'box-not-cleared'] }),
  claude('stopped, its help open', { start: { shows: 'help', stopped: 'fix the flaky test' }, command: (c) => c.interrupt(session), sent: ['esc', 'esc', 'esc×2'], refused: ['send-failed', 'send-failed', 'box-not-cleared'] }),
  // the view of the whole conversation, Ctrl+O's, in the box's place, closes with Esc, as a side question's panel does
  claude('stopped, the transcript open', { start: { shows: 'transcript', stopped: 'fix the flaky test' }, command: (c) => c.interrupt(session), sent: ['esc', 'esc', 'esc×2'], refused: ['asking', 'send-failed', 'box-not-cleared'] }),
  claude('a prompt, the transcript open', { start: { shows: 'transcript' }, command: (c) => c.send(session, 'Water the quince'), sent: ['esc', 'Water the quince', 'enter'], refused: ['asking', 'send-failed', 'send-failed'] }),
  claude('a side question, the transcript open', { start: { shows: 'transcript' }, command: (c) => c.btw(session, 'where is the limit?'), sent: ['esc', '/btw where is the limit?', 'enter', 'down', 'esc'], refused: ['screen-unreadable', 'not-asked', 'not-asked', 'ok, esc', 'ok'] }),
];

const inCodex = [
  codex('a prompt', { status: 'idle', command: (c) => c.send(session, 'fix the flaky test'), sent: ['fix the flaky test', 'enter'] }),
  codex('a prompt now', { command: (c) => c.sendNow(session, 'fix the flaky test'), sent: ['fix the flaky test', 'enter'] }),
  codex('a prompt of the side conversation', { start: { keys: 'thread' }, status: 'idle', command: (c) => c.send(side, 'fix the flaky test'), sent: ['ctrl+/', 'fix the flaky test', 'enter'], refused: ['asking', 'send-failed', 'send-failed'] }),
  codex('a prompt of the side conversation, the key to it another one', { start: { keys: 'thread', switchKey: 'f12' }, status: 'idle', command: (c) => c.send(side, 'fix the flaky test'), sent: ['f12', 'fix the flaky test', 'enter'], refused: ['asking', 'send-failed', 'send-failed'] }),
  codex('a prompt, the keys at the side conversation', {
    start: { keys: 'side' },
    status: 'idle',
    command: (c) => c.send(session, 'fix the flaky test'),
    sent: ['ctrl+/', 'fix the flaky test', 'enter'],
    refused: ['asking', 'send-failed', 'send-failed'],
  }),
  codex('the last of its queue now', { start: { queue: ['Check the limits'] }, command: (c) => c.sendNow(session, ''), sent: ['shift+left', 'enter'] }),
  codex('the last of its queue taken back', { start: { queue: ['Check the limits'] }, command: (c) => c.takeBackQueue(session), sent: ['shift+left', 'backspace×16'], refused: ['send-failed', 'box-not-cleared'] }),
  codex('a draft cleared', { start: { box: 'half a thought' }, status: 'idle', command: (c) => c.clearInput(session), sent: ['ctrl+u ctrl+k'] }),
  codex('a command for the shell', { status: 'idle', command: (c) => c.send(session, '!echo hi'), sent: ['!echo hi', 'enter'] }),
  codex('a command for the shell cleared', { start: { box: '!echo hi' }, status: 'idle', command: (c) => c.clearInput(session), sent: ['ctrl+u ctrl+k backspace'] }),
  codex('a side question', { status: 'idle', command: (c) => c.btw(session, 'which word?'), sent: ['/btw which word?', 'enter'], refused: ['not-asked', 'not-asked, ctrl+e, backspace×16'] }),
  codex('an answer', { start: { asks: true }, command: answering('The other'), sent: ['down', 'enter'] }),
  codex('a side conversation archived', {
    start: { keys: 'thread' },
    status: 'idle',
    command: (c) => c.archiveSide(side),
    sent: ['ctrl+/', 'ctrl+c', 'right', 'enter'],
    refused: ['asking', 'send-failed', 'send-failed', 'send-failed'],
  }),
  codex('rewound', {
    status: 'idle',
    command: rewinding('Name the vegetable', 'conversation'),
    sent: ['esc', 'esc', 'right×4', 'enter', 'backspace×18'],
    refused: ['menu-not-shown', 'menu-not-shown', 'ok, enter, backspace×18', 'not-finished', 'ok'],
  }),
  codex('stopped', { start: { isAtWork: true }, command: (c) => c.interrupt(session), sent: ['esc'] }),
  // what Codex has open of its own takes an Esc, and the turn goes on
  codex('stopped, its shortcuts open', { start: { isAtWork: true, isHelpOpen: true }, command: (c) => c.interrupt(session), sent: ['esc', 'esc'] }),
  // a draft of somebody's is out of the box meanwhile, two line breaks behind it, and ↑ brings it back. Where it does not go, a prompt goes behind it
  codex('a prompt, a draft in the box', {
    start: { box: 'half a thought' },
    status: 'idle',
    command: (c) => c.send(session, 'fix the flaky test'),
    sent: ['\n', '\n ctrl+c', 'fix the flaky test', 'enter', 'ctrl+u backspace up×2', 'home backspace×2 end'],
    refused: ['ok, fix the flaky test, enter', 'ok, delete, fix the flaky test, enter', 'send-failed, ctrl+u backspace up×2, home backspace×2 end', 'send-failed', 'ok', 'ok'],
  }),
  codex('a prompt now, a draft in the box', {
    start: { box: 'half a thought', isAtWork: true },
    command: (c) => c.sendNow(session, 'fix the flaky test'),
    sent: ['\n', '\n ctrl+c', 'fix the flaky test', 'enter', 'ctrl+u backspace up×2', 'home backspace×2 end'],
    refused: ['ok, fix the flaky test, enter', 'ok, delete, fix the flaky test, enter', 'send-failed, ctrl+u backspace up×2, home backspace×2 end', 'send-failed', 'ok', 'ok'],
  }),
  codex('a prompt of the side conversation, a draft in its box', {
    start: { keys: 'side', sideBox: 'half a thought' },
    status: 'idle',
    command: (c) => c.send(side, 'fix the flaky test'),
    sent: ['\n', '\n ctrl+c', 'fix the flaky test', 'enter', 'ctrl+u backspace up×2', 'home backspace×2 end'],
    refused: ['ok, fix the flaky test, enter', 'ok, delete, fix the flaky test, enter', 'send-failed, ctrl+u backspace up×2, home backspace×2 end', 'send-failed', 'ok', 'ok'],
  }),
  codex('the last of its queue now, a draft in the box', {
    start: { box: 'half a thought', queue: ['Check the limits'] },
    command: (c) => c.sendNow(session, ''),
    sent: ['\n', '\n ctrl+c', 'shift+left', 'enter', 'ctrl+u backspace up×2', 'home backspace×2 end'],
    refused: ['box-not-empty', 'box-not-empty, delete', 'send-failed, ctrl+u backspace up×2, home backspace×2 end', 'send-failed', 'ok', 'ok'],
  }),
  codex('the last of its queue taken back, a draft in the box', {
    start: { box: 'half a thought', queue: ['Check the limits'] },
    command: (c) => c.takeBackQueue(session),
    sent: ['\n', '\n ctrl+c', 'shift+left', 'backspace×16', 'ctrl+u backspace up', 'home backspace×2 end'],
    refused: ['box-not-empty', 'box-not-empty, delete', 'send-failed, ctrl+u backspace up, home backspace×2 end', 'box-not-cleared', 'ok', 'ok'],
  }),
  // the side conversation that opened has the keys, and gets them again
  codex('a side question, a draft in the box', {
    start: { box: 'half a thought' },
    status: 'idle',
    command: (c) => c.btw(session, 'which word?'),
    sent: ['\n', '\n ctrl+c', '/btw which word?', 'enter', 'ctrl+/', 'ctrl+u backspace up×2', 'home backspace×2 end', 'ctrl+/'],
    refused: ['box-not-empty', 'box-not-empty, delete', 'not-asked, ctrl+u backspace up×2, home backspace×2 end', 'not-asked, ctrl+e, backspace×16, ctrl+u backspace up×2, home backspace×2 end', 'ok', 'ok, ctrl+/', 'ok, ctrl+/', 'ok'],
  }),
  // with a draft in its box Codex would clear that, and ask nothing
  codex('a side conversation archived, a draft in its box', {
    start: { keys: 'side', sideBox: 'half a thought' },
    status: 'idle',
    command: (c) => c.archiveSide(side),
    sent: ['\n', '\n ctrl+c', 'ctrl+c', 'right', 'enter'],
    refused: ['not-taken', 'not-taken, delete', 'send-failed, ctrl+u backspace up, home backspace×2 end', 'send-failed', 'send-failed'],
  }),
  codex('rewound, a draft in the box', {
    start: { box: 'half a thought' },
    status: 'idle',
    command: rewinding('Name the vegetable', 'conversation'),
    sent: ['\n', '\n ctrl+c', 'esc', 'esc', 'right×4', 'enter', 'backspace×18', 'ctrl+u backspace up', 'home backspace×2 end'],
    refused: ['box-not-cleared', 'box-not-cleared, delete', 'menu-not-shown, ctrl+u backspace up, home backspace×2 end', 'menu-not-shown, ctrl+u backspace up, home backspace×2 end', 'ok, enter, backspace×18, ctrl+u backspace up, home backspace×2 end', 'not-finished, ctrl+u backspace up, home backspace×2 end', 'ok', 'ok', 'ok'],
  }),
].flat();

const commands = [
  ...inClaude,
  ...overDrafts,
  // Claude Code writes the session's name into the rule over its box: once renamed, or a branch of another
  ...inClaude.map((one) => ({ ...one, name: `${one.name}, the session with a name`, starts: (/** @type {Trouble | undefined} */ trouble) => one.starts(trouble, { name: 'garden work' }) })),

  agy('a prompt', { command: (c) => c.send(session, 'fix the flaky test'), sent: ['fix the flaky test', 'enter'] }),
  agy('a prompt after a draft in the terminal', { start: { box: 'half a thought ' }, command: (c) => c.send(session, 'fix the flaky test'), sent: ['fix the flaky test', 'enter'] }),
  agy('a prompt, a side answer open', { start: { aside: 'is it?' }, command: (c) => c.send(session, 'fix the flaky test'), sent: ['enter', 'fix the flaky test', 'enter'], refused: ['ok, fix the flaky test, enter', 'send-failed', 'send-failed'] }),
  agy('a prompt now', { command: (c) => c.sendNow(session, 'fix the flaky test'), sent: ['fix the flaky test', 'alt+m'] }),
  agy('its queue now', { start: { queue: ['Check the limits'] }, command: (c) => c.sendNow(session, ''), sent: ['alt+m'] }),
  agy('its queue taken back', { start: { queue: ['Check the limits'] }, command: (c) => c.takeBackQueue(session), sent: ['up', 'backspace×26'], refused: ['send-failed', 'ok, backspace×26'] }),
  agy('a draft cleared', { start: { box: 'half a thought' }, command: (c) => c.clearInput(session), sent: ['backspace×24', 'delete×24'] }),
  agy('a side question', { command: (c) => c.btw(session, 'is it?'), sent: ['/btw is it?', 'enter', 'enter'], refused: ['not-asked', 'not-asked', 'ok'] }),
  agy('an answer', { start: { shows: 'question' }, command: answering('Checkout'), sent: ['down', 'enter'] }),
  agy('rewound', {
    status: 'idle',
    command: rewinding('Add a price filter', 'both'),
    sent: ['/rewind', 'enter', 'down×4 up', 'enter', 'backspace×28'],
    refused: ['menu-not-shown', 'menu-not-shown', 'message-not-found, esc', 'not-finished, esc', 'ok, backspace×28'],
  }),
  agy('stopped', { command: (c) => c.interrupt(session), sent: ['esc'] }),
  agy('stopped, a side answer open', { start: { aside: 'is it?' }, command: (c) => c.interrupt(session), sent: ['enter', 'esc'], refused: ['ok, esc', 'send-failed'] }),
  ...inCodex,
];

test('Every command sends its keys, and nothing else', async () => {
  const seen = await Promise.all(commands.map(async ({ name, starts, over, command }) => {
    const agent = starts();
    const outcome = await command(over(agent));
    return { name, ok: outcome.ok, sent: agent.sent };
  }));

  assert.deepEqual(seen, commands.map(({ name, sent }) => ({ name, ok: true, sent })));
});

// The agent may ask something at any moment — whether to run a command — over its box or a menu of its own. A key pressed
// then for what stood there before would answer it: a command nobody allowed would run
test('A question that comes up in the middle of a command is left as it came', async () => {
  const touched = await Promise.all(commands.flatMap(({ name, starts, over, command, sent }) => sent.map(async (key, at) => {
    const agent = starts({ at: at + 1, what: 'asked' });
    await command(over(agent));
    return agent.answer() === undefined ? [] : [`${name}: after "${key}" the question was answered "${agent.answer()}" by ${agent.sent.slice(at + 1).join(', ')}`];
  })));

  assert.deepEqual(touched.flat(), []);
});

// Nor is anything typed there as a draft is put by for it
test('A question that comes up as a draft is put by is typed nothing into', async () => {
  // Claude Code has one key for it, Codex the line break and its own
  const puttingBy = { 'ctrl+s': [1], '\n': [1, 2] };
  const typed = await Promise.all(commands.flatMap(({ name, starts, over, command, sent: [first] }) => (first === 'ctrl+s' || first === '\n' ? puttingBy[first] : []).map(async (at) => {
    const agent = starts({ at, what: 'asked' });
    await command(over(agent));
    return agent.sent.length === at ? [] : [`${name}: ${agent.sent.slice(at).join(', ')}`];
  })));

  assert.deepEqual(typed.flat(), []);
});

// With a side conversation beside the thread someone in the terminal may move the keys to the other of the two at any moment, and
// that one may ask something: what a command has still to send is not for it
test('What a command sends does not go to the other conversation of a terminal', async () => {
  const strayed = await Promise.all(inCodex.flatMap(({ name, starts, over, command, sent }) => ['a look', ...sent].map(async (last, at) => {
    const agent = starts(undefined, { keys: 'thread' });
    const inTheTerminal = () => {
      void agent.run(['pane', 'send-keys', 'w1:p1', 'ctrl+/', 'f12']);
      agent.asks('npm test');
    };
    await command(over(meanwhile(agent, at, inTheTerminal)));
    // a question takes the key that would move them back for none
    const after = agent.sent.slice(at + 1).filter((key) => key !== 'ctrl+/' && key !== 'f12');
    return after.length === 0 ? [] : [`${name}: after ${last} it sent ${after.join(', ')}, and the question was answered "${agent.answer()}"`];
  })));

  assert.deepEqual(strayed.flat(), []);
});

// Its question stands in the place of its box, no rules about any box then, and keeps the keys
test('A question of a side conversation is answered, and one for its thread waits till it is', async () => {
  const terminal = simulatedCodex({ keys: 'side' });
  terminal.asks('npm test');
  const composer = codexIs('idle')(terminal);

  const sent = await composer.send(session, 'fix the flaky test');
  const answered = await composer.answer(side, pressing(await askedIn(composer, side), 'No'), async () => []);

  assert.deepEqual({ sent, answered, answer: terminal.answer(), typed: terminal.box() }, { sent: { ok: false, error: 'asking' }, answered: { ok: true }, answer: 'No', typed: '' });
});

// The question comes as a text goes into the box, and a look right after shows neither the one nor the other: no Enter follows
// until the text stands there
test('A question drawn only after the look at what was typed is left as it came', async () => {
  const typed = commands.filter(({ sent: [first = ''] }) => /^\/|^\w+ \w+ \w/.test(first));
  const touched = await Promise.all(typed.map(async ({ name, starts, over, command }) => {
    const agent = starts({ at: 1, what: 'asked, drawn late' });
    await command(over(agent));
    return agent.answer() === undefined ? [] : [`${name}: answered "${agent.answer()}" by ${agent.sent.slice(1).join(', ')}`];
  }));

  assert.deepEqual(touched.flat(), []);
});

/** What Claude Code writes down of its queue: the messages there, and those that went back into its box. @param {readonly string[]} waiting @param {readonly string[]} [takenBack] */
const queueOf = (waiting, takenBack = []) => async () => ({ waiting, takenBack: async () => takenBack });

/** Each agent at work. */
const atWork = {
  'Claude Code': { starts: simulatedClaude, over: claudeIs('busy') },
  Codex: { starts: simulatedCodex, over: codexIs('busy') },
  agy: { starts: simulatedAgy, over: agyIs('busy') },
};
/** @typedef {keyof typeof atWork} Agent */
/** @type {readonly Agent[]} */
const agents = ['Claude Code', 'Codex', 'agy'];

// A question may come between the look and the text. Codex takes every letter for a key then — y allows the command — and
// Claude Code each line of a text that does not begin with two words: a digit picks an answer. What it takes for words goes
// into its box under the question, and Enter sends it from there
const queued = { ok: true, pane: 'w1:p1' };
const refused = { ok: false, error: 'asking' };
/** @type {readonly [Agent, prompt: string, told: object][]} */
const promptsIntoQuestions = [
  ['Claude Code', 'fix', refused],
  ['Claude Code', 'fix the flaky test', queued],
  ['Claude Code', 'fix it\nand tell me why', queued],
  ['Claude Code', '1', queued],
  ['Claude Code', 'fix\n1', queued],
  ['Claude Code', ' fix\n1\nand 2', queued],
  ['Claude Code', '\nfix it\n 1', queued],
  ['Claude Code', `fix:\n${'1\n'.repeat(1000)}2`, queued],
  ['Codex', 'fix the flaky test', refused],
  ['Codex', 'fix it\nand tell me why', refused],
  ['Codex', '1', refused],
  ['agy', 'fix the flaky test', refused],
  ['agy', '1', refused],
];
for (const [agent, prompt, expected] of promptsIntoQuestions) {
  test(`${agent}: a prompt that comes into a question answers nothing: ${JSON.stringify(prompt)}`, async () => {
    const terminal = atWork[agent].starts({ trouble: { at: 1, what: 'asked before' } });

    const told = await atWork[agent].over(terminal).send(session, prompt);

    assert.deepEqual({ told, answered: terminal.answer() }, { told: expected, answered: undefined });
  });
}

// The words push the keys of the question out of view in a terminal of nine rows, and its answers in a lower one: an Enter would send them
for (const [rows, rowsOfBox, error] of /** @type {const} */ ([['24 rows', undefined, 'asking'], ['11 rows', 3, 'asking'], ['9 rows', 2, 'asking'], ['7 rows', 1, 'not-typed']])) {
  test(`Claude Code: a prompt that comes into the question about a plan, in a terminal of ${rows}, does not turn the plan down`, async () => {
    const terminal = simulatedClaude({ rowsOfBox, trouble: { at: 1, what: 'a plan before' } });
    const status = () => (terminal.isAsking() ? 'waiting' : 'busy');
    const composer = createComposer({ herdr: terminal.run, find: (id) => inPane({ agent: 'claude', pane: 'w1:p1', status: status() })(id) });

    const told = await composer.send(session, 'Water\nthe beds\nand the pots');

    assert.deepEqual({ told, isAsking: terminal.isAsking(), enters: terminal.sent.filter((one) => one === 'enter') }, { told: { ok: false, error }, isAsking: true, enters: [] });
  });
}

// It shows its question once the words in its box are sent, or gone
test('Claude Code: a prompt that went into its box goes, though it waits for an answer', async () => {
  const terminal = simulatedClaude();

  const told = await claudeIs('waiting')(terminal).send(session, 'Water the beds');

  assert.deepEqual({ told, queued: terminal.queued(), left: terminal.box() }, { told: { ok: true, pane: 'w1:p1' }, queued: ['Water the beds'], left: '' });
});

/** More lines than there is room for, on either of the screens that Claude Code draws on. */
const tall = Array.from({ length: 30 }, (_, at) => `Water bed ${at + 1}`).join('\n');
/** So many letters that of a prompt put back into its box Claude Code shows the first and the last alone. */
const endless = Array.from({ length: 1000 }, (_, at) => `Water bed ${at + 1}.`).join(' ');
const screensOfClaude = /** @type {const} */ ([['its box', { isOnOwnScreen: false }], ['the terminal', { isOnOwnScreen: true }]]);
for (const [where, start] of panelsOfClaude) {
  test(`Claude Code: no key meant for the box goes to the panel of a side question open ${where}`, async () => {
    const terminal = simulatedClaude({ ...start, queue: ['Check the limits'] });
    const [atWork, atRest] = [claudeIs('busy')(terminal), claudeIs('idle')(terminal)];

    const outcomes = [await atWork.clearInput(session), await atWork.takeBackQueue(session), await atWork.send(session, '/model'), await rewinding('Add a price filter', 'conversation')(atRest)];

    assert.deepEqual({ outcomes: outcomes.map((one) => (one.ok ? 'ok' : one.error)), sent: terminal.sent }, { outcomes: ['asking', 'asking', 'asking', 'screen-unreadable'], sent: [] });
  });
}

// herdr's program, all there is where its socket is not known, has no paste of its own
test('A prompt that comes into a question answers nothing, though herdr is reached by its program alone', async () => {
  const outcomes = await Promise.all(promptsIntoQuestions.map(async ([agent, prompt]) => {
    const terminal = atWork[agent].starts({ trouble: { at: 1, what: 'asked before' } });
    const told = await atWork[agent].over({ ...terminal, run: withPaste(terminal.run) }).send(session, prompt);
    return [agent, prompt, told, terminal.answer()];
  }));

  assert.deepEqual(outcomes, promptsIntoQuestions.map((row) => [...row, undefined]));
});

// An agent asks about one command after another, each with the same answers: the page's card of the first, tapped once more
// or after that was answered in the terminal, is no answer to the next, which the page has not shown yet
for (const agent of agents) {
  test(`${agent}: an answer to one question is not given to the next that has the same answers`, async () => {
    const terminal = atWork[agent].starts();
    const composer = atWork[agent].over(terminal);
    terminal.asks('npm test');
    const yes = pressing(await askedIn(composer), 'Yes');
    const answer = () => composer.answer(session, yes, async () => []);

    const first = await answer();
    terminal.asks('rm -rf build');
    const again = await answer();

    assert.deepEqual({ first, again, answered: terminal.answer() }, { first: { ok: true }, again: { ok: false, error: 'no-dialog' }, answered: undefined });
  });
}

// What tells it from the next may stand far over its answers — a command ends as the one before it did — or over the words it is asked
// in, as a plan does: approved in the terminal, the first one's card on the page is no answer to the second
/** @type {readonly [Agent, what: string, asked: (about: string) => readonly string[], pressed: string][]} */
const alikeAtTheirEnd = [
  [
    'Codex',
    'commands',
    (file) => [
      '› Make the file',
      '',
      "    ▸ Running python3 - <<'EOF' …",
      '',
      '  Would you like to run the following command?',
      '',
      '  Reason: Make a file?',
      '',
      "  $ python3 - <<'EOF'",
      `  open('${file}', 'w')`,
      '',
      "  print('done')",
      '  EOF',
      '',
      '› 1. Yes, proceed (y)',
      '  2. No, and tell Codex what to do differently (esc)',
      '',
      '  Press enter to confirm or esc to cancel',
    ],
    'Yes, proceed',
  ],
  // what it would write stands in the conversation, over the question about it
  [
    'Codex',
    'edits',
    (line) => [
      '› Write them down',
      '',
      '• Edited beds.md (+1 -0)',
      `    1 +${line}`,
      '    + Show details',
      '',
      '  Would you like to make the following edits?',
      '',
      '  Destination:',
      '  /home/ann/garden/beds.md',
      '',
      '› 1. Yes, proceed (y)',
      '  2. No, and tell Codex what to do differently (esc)',
      '',
      '  Press enter to confirm or esc to cancel',
    ],
    'Yes, proceed',
  ],
  [
    'Claude Code',
    'plans',
    (bed) => [
      '● Here is my plan.',
      '▔'.repeat(60),
      '   Ready to code?',
      '',
      `   1. Water the ${bed}`,
      '',
      `  ${'─'.repeat(56)}`,
      '   Would you like to proceed?',
      '',
      '   ❯ 1. Yes, and use auto mode',
      '     2. Yes, manually approve edits',
      '     3. Tell Claude what to change',
      '        shift+tab to approve with this feedback',
      '',
      '   esc to cancel',
    ],
    'Yes, and use auto mode',
  ],
];
for (const [agent, what, asked, pressed] of alikeAtTheirEnd) {
  test(`${agent}: an answer to one of two ${what} that end alike is not given to the other`, async () => {
    const terminal = atWork[agent].starts();
    let about = 'beds.md';
    const composer = atWork[agent].over(showing(terminal, () => asked(about)));
    const answer = pressing(await askedIn(composer), pressed);

    about = 'pots.md';

    assert.deepEqual([await composer.answer(session, answer, async () => []), terminal.sent], [{ ok: false, error: 'no-dialog' }, []]);
  });
}

/**
 * Codex asking about a script. It writes nothing into the session's file while it waits for an answer, and what came of the script before it asks about the
 * next, which begins as this one and has as many lines.
 * @param {object} [asked]
 * @param {readonly string[]} [asked.end] - how the script ends on the screen: cut short, unless told
 * @param {string} [asked.about] - what stands over it
 * @param {number} [asked.cursor]
 * @param {number} [asked.growth] - how much is written into the file with each look at it, for something else that Codex does meanwhile
 */
function askingAboutScript({ end = ['  [… 61 lines] ^a view all'], about = 'Environment: local', cursor: from = 0, growth = 0 } = {}) {
  let cursor = from;
  let length = 100;
  /** What is looked at, its screen or its file, and what is pressed, in order. @type {string[]} */
  const log = [];
  let left = Infinity;
  const next = () => {
    log.push('next');
    length += 100;
    cursor = 0;
  };
  /** @param {string} what */
  const note = (what) => {
    if (--left === 0) next();
    log.push(what);
  };
  const answers = ['1. Yes, proceed (y)', '2. No, and tell Codex what to do differently (esc)'];
  const screen = () => ['  Would you like to run the following command?', '', `  ${about}`, '', "  $ python3 - <<'EOF'", '  import os', '', ...end, ...answers.map((answer, at) => `${at === cursor ? '›' : ' '} ${answer}`), '', '  Press enter to confirm or esc to cancel'];
  const composer = createComposer({
    find: inPane({ agent: 'codex', pane: 'w1:p1', status: 'busy' }),
    async herdr([, command, , ...keys]) {
      note(command === 'read' ? 'screen' : keys.join(' '));
      if (command === 'read') return { ok: true, json: undefined, text: screen().join('\n') };
      if (keys.includes('up')) cursor = 0;
      return { ok: true, json: { result: { type: 'ok' } }, text: '' };
    },
    async codexLength() {
      note('file');
      return (length += growth);
    },
  });
  /** @param {number} [from] - of the log */
  const pressed = (from = 0) => log.slice(from).filter((what) => what !== 'screen' && what !== 'file' && what !== 'next');
  /** It goes on right before the nth thing looked at or pressed from now on. @param {number} nth */
  const nextAt = (nth) => void (left = nth);
  return { composer, log, pressed, next, nextAt };
}

test('Codex: an answer to a script shown in part is refused once the next one is asked, though it looks the same', async () => {
  const { composer, pressed, next } = askingAboutScript();
  const [first, again] = [await askedIn(composer), await askedIn(composer)];

  next();
  const outcomes = [await composer.answer(session, pressing(first, 'Yes'), async () => []), await answering('Yes')(composer)];

  assert.deepEqual({ isSame: first?.id === again?.id, outcomes, pressed: pressed() }, { isSame: true, outcomes: [{ ok: false, error: 'no-dialog' }, { ok: true }], pressed: ['enter'] });
});

// It goes on to the next one at a moment of its own: as the page is told of the one before, or as that one is answered
test('Codex: no key meant for a script shown in part goes to the next one, whenever that is asked', async () => {
  const strays = [];
  // from the other answer, the cursor moved there, two keys go
  for (const cursor of [0, 1]) {
    for (let nth = 1, isOver = false; !isOver; nth++) {
      const { composer, log, pressed, nextAt } = askingAboutScript({ cursor });
      nextAt(nth);
      const card = await askedIn(composer);
      // with the screen read since, the card is the next one's
      const isOfNext = log.includes('next') && log.lastIndexOf('screen') > log.indexOf('next');
      if (card !== undefined && !isOfNext) await composer.answer(session, pressing(card, 'Yes'), async () => []);
      isOver = !log.includes('next');
      // one pressed at that very moment was on its way
      if (!isOver) strays.push(...pressed(log.indexOf('next') + 2).map((key) => `${key}, the next one asked at step ${nth}, the cursor at ${cursor}`));
    }
  }

  assert.deepEqual(strays, []);
});

// Codex may write into the file for something else meanwhile; and what comes of a sub-agent's script goes into another one. A script shown whole tells itself
test('Codex: a script shown in part has no card where the file does not tell it from the next one', async () => {
  const cards = [];
  for (const asked of [{ growth: 1 }, { about: 'Thread: /root/garden' }]) {
    const whole = askingAboutScript({ ...asked, end: ['  EOF', ''] });
    cards.push([await askedIn(askingAboutScript(asked).composer), await answering('Yes')(whole.composer), whole.pressed()]);
  }

  const untold = [undefined, { ok: true }, ['enter']];
  assert.deepEqual(cards, [untold, untold]);
});

// The question may be answered in the terminal between the keys of an answer, and the next one asked in the same words about
// another command, its cursor on the first answer — where the arrows were going, it may be: the keys left are not for it. Claude Code
// takes one key for either answer
/** @type {readonly Agent[]} */
const goneAlong = ['Codex', 'agy'];
for (const agent of goneAlong) {
  test(`${agent}: the rest of an answer is not given to the question asked since`, async () => {
    const ahead = atWork[agent].starts({ trouble: { at: 1, what: 'asked' } });
    ahead.asks('rm -rf build');
    const back = atWork[agent].starts({ trouble: { at: 2, what: 'asked' } });
    back.asks('rm -rf build');
    await back.run(['pane', 'send-keys', 'w1:p1', 'down']);

    const outcomes = [await answering('No')(atWork[agent].over(ahead)), await answering('Yes')(atWork[agent].over(back))];

    const refused = { ok: false, error: 'no-dialog' };
    assert.deepEqual({ outcomes, sent: [ahead.sent, back.sent], answered: [ahead.answer(), back.answer()] }, { outcomes: [refused, refused], sent: [['down'], ['down', 'up']], answered: [undefined, undefined] });
  });
}

// Of Claude Code's the cursor may be in words that a digit would go into: the arrows go off it first, and Enter picks. The next command,
// or the next plan, has its cursor where they were going
test('Claude Code: the rest of an answer is not given to what is asked since', async () => {
  const rows = (/** @type {readonly string[]} */ answers, /** @type {number} */ cursor) => answers.map((answer, at) => `   ${at === cursor ? '❯' : ' '} ${at + 1}. ${answer}`);
  const command = (/** @type {string} */ line, /** @type {number} */ cursor) => ['────────', ' Bash command', ` ${line}`, '', ' Do you want to proceed?', ...rows(['Yes', 'Yes, and don’t ask again for: npm test *'], cursor), '', ' esc to cancel'];
  const plan = (/** @type {string} */ line, /** @type {number} */ cursor) => ['▔▔▔▔▔▔▔▔', '   Ready to code?', `   ${line}`, '  ────────', '   Would you like to proceed?', '', ...rows(['Yes, manually approve edits', 'Water the beans first'], cursor), '        shift+tab to approve with this feedback', '', '   esc to cancel'];
  const asked = [[command('npm test', 1), command('rm -rf garden', 0)], [plan('Water the beds', 1), plan('Dig up the beds', 0)]];
  const outcomes = await Promise.all(asked.map(async ([first = [], next = []]) => {
    const terminal = simulatedClaude({ shows: 'question' });
    const composer = claudeIs('busy')(showing(terminal, ({ sent }) => (sent === 0 ? first : next)));
    return [await answering('Yes')(composer), terminal.sent];
  }));

  assert.deepEqual(outcomes, asked.map(() => [{ ok: false, error: 'no-dialog' }, ['up']]));
});

// Over a question its agent goes on: a mark goes on and off, the seconds are counted. That is no part of what is asked
test('An answer is taken though the conversation over its question goes on', async () => {
  const rows = (/** @type {string} */ mark, /** @type {number} */ sent) => ['1. Yes', '2. No'].map((row, at) => `${at === Math.min(sent, 1) ? mark : ' '} ${row}`);
  const lit = (/** @type {number} */ look) => (look % 2 === 0 ? '●' : ' ');
  /** @type {readonly { agent: Agent, asked: (look: number, sent: number) => readonly string[], sent: readonly string[] }[]} */
  const questions = [
    {
      agent: 'Claude Code',
      asked: (look, sent) => [`${lit(look)} Running the tests`, '', '─'.repeat(40), ' Bash command', ' npm test', '', ' Do you want to proceed?', ...rows('❯', sent), '', ' esc to cancel'],
      sent: ['down', 'enter'],
    },
    {
      agent: 'Claude Code',
      asked: (look, sent) => [`${lit(look)} Planning`, '▔'.repeat(40), '   Ready to code?', '', '   Water the beds', '', `  ${'─'.repeat(36)}`, '   Would you like to proceed?', '', ...rows('❯', sent), '   shift+tab to approve with this feedback', '', '   esc to cancel'],
      sent: ['2'],
    },
    {
      agent: 'Codex',
      asked: (look, sent) => [`• Working (${look}s • esc to interrupt)`, '', '    ▸ Running npm test', '', '  Would you like to run the following command?', '', '  $ npm test', '', ...rows('›', sent), '', '  Press enter to confirm or esc to cancel'],
      sent: ['down', 'enter'],
    },
    {
      agent: 'agy',
      asked: (look, sent) => [`⢿  Generating... (${look}s)`, '─'.repeat(40), 'Run command?', '  npm test', '', ...rows('>', sent), '', '  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command', 'esc to cancel'],
      sent: ['down', 'enter'],
    },
  ];
  const outcomes = await Promise.all(questions.map(async ({ agent, asked }) => {
    const terminal = atWork[agent].starts();
    const outcome = await answering('No')(atWork[agent].over(showing(terminal, ({ look, sent }) => asked(look, sent))));
    return { outcome, sent: terminal.sent };
  }));

  assert.deepEqual(outcomes, questions.map(({ sent }) => ({ outcome: { ok: true }, sent })));
});

// Claude Code takes several for one's own words: a question asked in the same words about something else gets none of them
test('Claude Code: one’s own words are not given to the question asked since', async () => {
  const about = (/** @type {string} */ room) => ['────────', `  Ask · ${room}`, '', '  Which colour do you prefer?', '  ❯ 1. Red', '    2. Type something else', '', '  ↑/↓ to navigate · enter to select · esc to cancel'];
  const terminal = simulatedClaude({ shows: 'question' });
  const composer = claudeIs('busy')(showing(terminal, ({ sent }) => about(sent === 0 ? 'Kitchen' : 'Hall')));

  assert.deepEqual([await answering('Type something', 'Purple')(composer), terminal.sent], [{ ok: false, error: 'no-dialog' }, ['2']]);
});

// A list may change as the cursor goes along it — a server comes up in Claude Code's /mcp: what is picked is what was pressed, not
// what stands in its place by then
test('Nothing is picked in the place of an answer that the list has moved on', async () => {
  const servers = (/** @type {readonly string[]} */ names, /** @type {number} */ cursor) => ['▔▔▔▔▔▔▔▔', '  MCP servers', '', ...names.map((name, at) => `  ${at === cursor ? '❯' : ' '} ✔ ${name}`), '', '  ↑/↓ to navigate · enter to view · esc to close'];
  const [before, after] = [['weather', 'tickets', 'browser'], ['weather', 'tickets', 'calendar', 'browser']];
  const terminal = simulatedClaude({ shows: 'question' });
  const composer = claudeIs('busy')(showing(terminal, ({ sent }) => servers(sent === 0 ? before : after, sent)));

  assert.deepEqual([await answering('✔ browser')(composer), terminal.sent], [{ ok: false, error: 'no-dialog' }, ['down', 'down']]);
});

// Over one of several questions stand their tabs, ticked as they are answered, or how many are left; a long one of agy's loses its
// first line in a low terminal, once the line for one's own words opens under it: it is the same question still
test('An answer goes on though what stands over its question changes', async () => {
  const inTabs = (/** @type {string} */ colour, /** @type {readonly string[]} */ rows) => ['────────', `←  ${colour} Colour  ☐ Sizes  ✔ Submit  →`, '', 'Which colour do you prefer?', '', ...rows, '', 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel'];
  const shown = [
    inTabs('☐', ['❯ 1. Red', '  2. Green', '  3. Type something.']),
    inTabs('☒', ['  1. Red', '  2. Green', '❯ 3. Type something.']),
    inTabs('☒', ['  1. Red', '  2. Green', '❯ 3. Purple']),
  ];
  const claude = simulatedClaude({ shows: 'question' });
  const counted = (/** @type {number} */ left, /** @type {readonly string[]} */ rows) => [`Question 1/2 (${left} unanswered)`, 'Which bed?', '', ...rows, '', 'enter to submit answer · ←/→ to navigate questions · esc to interrupt'];
  const unanswered = [counted(2, ['› 1. The sunny one', '  2. The other']), counted(1, ['  1. The sunny one', '› 2. The other'])];
  const codex = simulatedCodex({ asks: true });
  const choosing = (/** @type {string} */ first, /** @type {string} */ second) => ['Question 1/2: Which page of the shop', 'should we change first?', '', `${first} 1. Catalogue`, `${second} 2. Write-in...`, '', '  ↑/↓ Navigate · ← Back · → Next · enter Select · esc Skip', 'esc to cancel'];
  const writing = (/** @type {string} */ own) => ['should we change first?', '', '  1. Catalogue', '> 2. Write-in...', '', '  Your answer:', `  ${own}`, '', '  enter Submit · esc Back', 'esc to cancel'];
  const low = [choosing('>', ' '), choosing(' ', '>'), writing(''), writing('Purple')];
  const agy = simulatedAgy({ shows: 'question' });

  assert.deepEqual([await answering('Type something', 'Purple')(claudeIs('busy')(showing(claude, ({ sent }) => shown[sent]))), claude.sent], [{ ok: true }, ['3', 'Purple', 'enter']]);
  assert.deepEqual([await answering('The other')(codexIs('busy')(showing(codex, ({ sent }) => unanswered[sent]))), codex.sent], [{ ok: true }, ['down', 'enter']]);
  assert.deepEqual([await answering('Write-in', 'Purple')(agyIs('busy')(showing(agy, ({ sent }) => low[sent]))), agy.sent], [{ ok: true }, ['down', 'enter', 'Purple', 'enter']]);
});

// In a low terminal long words push the other answers out of view, and Codex tells a pasted text of many by its length
test('Codex: an answer in one’s own words is sent though it changes what is in view', async () => {
  const asked = (/** @type {readonly string[]} */ rows) => ['', '  Which bed?', '', ...rows, '', '  enter submit   ^] skip   shift+→ main prompt'];
  const choosing = asked(['    1. The sunny one', '    2. The shady one', '  › 3. Other']);
  const [among, alone] = [simulatedCodex({ asks: true }), simulatedCodex({ asks: true })];

  assert.deepEqual(
    [
      await answering('Other', 'Purple')(codexIs('busy')(showing(among, ({ sent }) => (sent === 0 ? choosing : asked(['  › 3. by the wall, if it is dry', '       by the evening']))))),
      among.sent,
      await answering('Type your answer', 'Purple')(codexIs('busy')(showing(alone, ({ sent }) => asked([sent === 0 ? '  Type your answer' : '  [Pasted Content 1767 chars]'])))),
      alone.sent,
    ],
    [{ ok: true }, ['Purple', 'enter'], { ok: true }, ['Purple', 'enter']],
  );
});

// herdr refuses a key — the pane closed, its program gone: what would follow it makes sense only after it. An answer's ↓
// refused and its Enter sent would pick another answer
test('A key herdr refuses stops the command, and the page is told', async () => {
  const seen = await Promise.all(commands.map(async ({ name, starts, over, command, sent }) => ({
    name,
    refused: await Promise.all(sent.map(async (_, at) => {
      const agent = starts({ at: at + 1, what: 'refused' });
      const outcome = await command(over(agent));
      return [outcome.error ?? 'ok', ...agent.sent.slice(at + 1)].join(', ');
    })),
  })));

  assert.deepEqual(seen, commands.map(({ name, refused }) => ({ name, refused })));
});

// herdr took the key, and so did the agent, though nobody says so: told that it did not go in, the reader would send it once more
test('What herdr took is not told refused, nor sent again, though its answer is lost', async () => {
  const seen = await Promise.all(commands.flatMap(({ name, starts, over, command, sent }) => sent.map(async (key, at) => {
    const agent = starts({ at: at + 1, what: 'unanswered' });
    const outcome = await command(over(agent));
    return { command: `${name}: ${key}`, ok: outcome.ok, sent: agent.sent };
  })));

  assert.deepEqual(seen, commands.flatMap(({ name, sent }) => sent.map((key) => ({ command: `${name}: ${key}`, ok: true, sent }))));
});

// Asked over Claude Code's help, a question comes into view once Esc has closed that: the turn waits for its answer
test('A turn that waits for an answer behind what Stop closed is not told stopped', async () => {
  const terminal = simulatedClaude({ shows: 'help', trouble: { at: 1, what: 'asked' } });
  const composer = createComposer({ herdr: terminal.run, find: (id) => inPane({ agent: 'claude', pane: 'w1:p1', status: terminal.isAsking() ? 'waiting' : 'busy' })(id) });

  const told = await composer.interrupt(session);

  assert.deepEqual({ told, sent: terminal.sent, answered: terminal.answer() }, { told: { ok: false, error: 'asking' }, sent: ['esc'], answered: undefined });
});

for (const { name, starts, over, command } of commands.filter((one) => one.name === 'Claude Code: a prompt' || one.name === 'agy: a prompt')) {
  // The question takes the box's place as the prompt goes in: the prompt's Enter would allow a command nobody allowed. The
  // page is told, and keeps the prompt; it is in the terminal's box as well, and is not typed there twice
  test(`${name} does not answer what is asked meanwhile, and goes once that is answered`, async () => {
    const terminal = starts({ at: 1, what: 'asked' });
    const composer = over(terminal);

    const first = await command(composer);
    const answered = terminal.answer();
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);
    const second = await command(composer);

    assert.deepEqual(
      { first, answered, second, sent: terminal.sent, left: terminal.box() },
      { first: { ok: false, error: 'asking' }, answered: undefined, second: { ok: true, pane: 'w1:p1' }, sent: ['fix the flaky test', 'down enter', 'enter'], left: '' },
    );
  });
}

// Left in the box, a tall prompt shows its end alone: sent again, it is there already
test('Claude Code: a prompt taller than its box is not typed again once what was asked over it is answered', async () => {
  const terminal = simulatedClaude({ trouble: { at: 1, what: 'asked' } });
  const composer = claudeIs('busy')(terminal);
  const prompt = Array.from({ length: 12 }, (_, at) => `Water bed ${at + 1}`).join('\n');

  const first = await composer.send(session, prompt);
  await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);
  const second = await composer.send(session, prompt);

  assert.deepEqual({ first, second, queued: terminal.queued(), left: terminal.box() }, { first: refused, second: queued, queued: [prompt], left: '' });
});

// Changed in the page before it is sent again, the prompt takes the place of the one in the terminal's box; typed behind it,
// both would go as one. Codex has a long text erased by its lines, and the ! of a command for the shell is on none of them
/** @type {readonly [Agent, what: string, left: string][]} */
const leftInTheBox = [
  ['Claude Code', 'a prompt', 'fix the flaky test'],
  ['Codex', 'a prompt', 'fix the flaky test'],
  ['Codex', 'a long command for the shell', `!npm test ${Array.from({ length: 12 }, (_, at) => `test/bed-${at + 1}.js`).join(' ')}`],
  ['agy', 'a prompt', 'fix the flaky test'],
];
for (const [agent, what, left] of leftInTheBox) {
  test(`${agent}: ${what} changed since something was asked over it goes in its place`, async () => {
    const terminal = atWork[agent].starts({ trouble: { at: 1, what: 'asked' } });
    const composer = atWork[agent].over(terminal);

    const first = await composer.send(session, left);
    const whileAsked = await composer.send(session, 'fix the slow test');
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);
    const second = await composer.send(session, 'fix the slow test first');

    assert.deepEqual({ first, whileAsked, second, queued: terminal.queued(), left: terminal.box() }, { first: refused, whileAsked: refused, second: queued, queued: ['fix the slow test first'], left: '' });
  });
}

/** With a draft in the stash already Claude Code has no room for another: a prompt goes behind the one in its box, as it can. */
const noRoom = { stash: 'Mind the mice' };

// Of a tall one the end alone shows, and what someone wrote before it, out of view even, is theirs
const tallWithKeys = `${tall}\n\tand the path C:\\beds\\`;
for (const [place, screen] of screensOfClaude) {
  for (const [what, draft, left] of /** @type {const} */ ([
    [`a prompt taller than ${place}`, '', tallWithKeys],
    [`a prompt taller than ${place}, behind a draft,`, 'Mind the frost. ', tallWithKeys],
    [`a prompt behind a draft taller than ${place}`, `${tall} `, 'Rake the paths'],
  ])) {
    test(`Claude Code: ${what} changed since something was asked over it goes in its place`, async () => {
      const terminal = simulatedClaude({ ...screen, ...noRoom, box: draft, trouble: { at: 1, what: 'asked' } });
      const composer = claudeIs('busy')(terminal);

      const first = await composer.send(session, left);
      await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);
      const second = await composer.send(session, 'Water the pots');

      assert.deepEqual({ first, second, queued: terminal.queued(), left: terminal.box() }, { first: refused, second: queued, queued: [`${draft}Water the pots`], left: noRoom.stash });
    });
  }
}

// Claude Code takes away whole what reads as its mark for a paste, whoever wrote it; and the words of a draft may stand in the prompt, too
for (const [what, draft, left] of [
  ['that quotes a mark of a paste', 'Mind the frost, and the mice. ', 'What is [Pasted text #1 +3 lines] in the box?'],
  ['that quotes a mark of a picture', 'Mind the frost. ', 'What is [Image #1]'],
  ['with letters of several characters', 'Mind the frost. ', 'Ask the \u{1f469}\u200d\u{1f33e} in the cafe\u0301 \u{1f1eb}\u{1f1ee}'],
  ['that has the words before it, too,', 'Water ', 'Water the pots'],
  ['taller than its box, which has them in its middle,', 'Water bed 5 ', tall],
]) {
  test(`Claude Code: somebody's words stay whole as a prompt ${what} is taken out from behind them`, async () => {
    const terminal = simulatedClaude({ ...noRoom, box: draft, trouble: { at: 1, what: 'asked' } });
    const composer = claudeIs('busy')(terminal);
    await composer.send(session, left ?? '');
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);

    const second = await composer.send(session, 'the roses');

    assert.deepEqual({ second, queued: terminal.queued() }, { second: queued, queued: [`${draft}the roses`] });
  });
}

// It cannot be taken out from among other words, and typed behind it both would go as one
for (const [where, before, behind] of [
  ['before', '', ' and the beans'],
  ['behind', 'Mind the frost. ', ''],
]) {
  test(`agy: a changed prompt does not go with the one that stands ${where} somebody's words`, async () => {
    const terminal = simulatedAgy({ box: before ?? '', trouble: { at: 1, what: 'asked' } });
    const composer = agyIs('busy')(terminal);
    await composer.send(session, 'Water the pots');
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);
    if (behind !== '') await terminal.run(['pane', 'send-text', 'w1:p1', behind ?? '']);

    const second = await composer.send(session, 'Rake the paths');

    assert.deepEqual({ second, queued: terminal.queued(), left: terminal.box() }, { second: { ok: false, error: 'box-not-empty' }, queued: [], left: `${before}Water the pots${behind}` });
  });
}

// One that does not come out of Claude Code's box is put by with whatever stands there. What a box has out of view nobody knows: the prompt
// may be there, though what shows is not its end
/** @type {readonly [what: string, screen: Parameters<typeof simulatedClaude>[0], old: string, behind: string, next: string][]} */
const notTakenOut = [
  ['a changed prompt goes without the one that stands before somebody\'s words', {}, 'Water the pots', ' and the beans', 'Rake the paths'],
  ['a changed prompt goes without the one before them that is taller than its box', {}, tall, ' and the beans', 'Rake the paths'],
  ['a changed prompt goes without the one before them that is taller than the terminal', { isOnOwnScreen: true }, tall, ' and the beans', 'Rake the paths'],
  ['the same prompt goes once, one that stands before somebody\'s words, taller than its box', {}, tall, ' and the beans', tall],
  ['the same prompt goes once, one that stands before somebody\'s words, taller than the terminal', { isOnOwnScreen: true }, tall, ' and the beans', tall],
];
for (const [what, screen, old, behind, next] of notTakenOut) {
  test(`Claude Code: ${what}`, async () => {
    const terminal = simulatedClaude({ ...screen, trouble: { at: 1, what: 'asked' } });
    const composer = claudeIs('busy')(terminal);
    await composer.send(session, old);
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);
    await terminal.run(['pane', 'send-text', 'w1:p1', behind]);

    const second = await composer.send(session, next);

    assert.deepEqual({ second, queued: terminal.queued(), left: terminal.box() }, { second: queued, queued: [next], left: `${old}${behind}` });
  });
}

// Codex keeps it with the draft; where that stays in the box, both prompts would go as one, or the one twice
for (const [codex, codexIs] of codexes) for (const [what, next] of [['a changed prompt', 'Rake the paths'], ['the same prompt', 'Water the pots']]) {
  test(`${codex}: ${what} does not go with the one that stands behind a draft in its box`, async () => {
    const terminal = simulatedCodex({ box: 'Mind the frost. ', trouble: { at: 5, what: 'asked' } });
    const composer = codexIs('busy')(withoutKey(terminal, 'ctrl+c'));
    const first = await composer.send(session, 'Water the pots');
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);

    const second = await composer.send(session, next ?? '');

    const refusal = { ok: false, error: 'box-not-empty' };
    assert.deepEqual({ first, second, queued: terminal.queued(), left: terminal.box() }, { first: refused, second: refusal, queued: [], left: 'Mind the frost. Water the pots' });
  });
}

// Its user has a draft in the stash already, and there is room for one: both prompts would go as one
for (const [what, behind, taken] of /** @type {const} */ ([['that stands before somebody\'s words', ' and the beans', Infinity], ['that does not leave the box', '', 0], ['that leaves it in part', '', 3]])) {
  test(`Claude Code: a changed prompt does not go with the old one ${what}, where there is no room for that in the stash`, async () => {
    const terminal = simulatedClaude({ ...noRoom, trouble: { at: 1, what: 'asked' } });
    const some = async (/** @type {readonly string[]} */ args) => (taken === 0 ? { ok: /** @type {const} */ (true), json: undefined, text: '' } : terminal.run(args.slice(0, 3 + taken)));
    const composer = claudeIs('busy')({ ...terminal, run: (args) => (args.includes('backspace') ? some(args) : terminal.run(args)) });
    await composer.send(session, 'Water the pots');
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'down', 'enter']);
    if (behind !== '') await terminal.run(['pane', 'send-text', 'w1:p1', behind]);

    const second = await composer.send(session, 'Rake the paths');

    const left = taken === 3 ? 'Water the p' : `Water the pots${behind}`;
    assert.deepEqual({ second, queued: terminal.queued(), left: terminal.box() }, { second: { ok: false, error: 'box-not-empty' }, queued: [], left });
  });
}

// A paste shows by a mark alone, and words by what they are but for the breaks a narrow box puts in: neither is the page's own for that
test('What someone else left in the box is not taken for a prompt of the page', async () => {
  const pasted = simulatedCodex({ box: '[Pasted Content 3456 chars]' });
  const alike = simulatedClaude({ box: 'Deploy nowhere' });
  const outcomes = [await codexIs('busy')(pasted).send(session, 'First'), await claudeIs('busy')(alike).send(session, 'Deploy now here')];
  // the page's own, and something else typed in its place in the terminal
  const changed = simulatedClaude({ trouble: { at: 1, what: 'asked' } });
  const claudes = claudeIs('busy')(changed);
  await claudes.send(session, 'fix it');
  for (const keys of [['down', 'enter'], Array.from({ length: 6 }, () => 'backspace')]) await changed.run(['pane', 'send-keys', 'w1:p1', ...keys]);
  await changed.run(['pane', 'send-text', 'w1:p1', 'prefix its name, ']);
  outcomes.push(await claudes.send(session, 'fix it'));

  assert.deepEqual(outcomes, [queued, queued, queued]);
  assert.deepEqual([pasted, alike, changed].map((terminal) => [terminal.queued(), terminal.box()]), [[['First'], '[Pasted Content 3456 chars]'], [['Deploy now here'], 'Deploy nowhere'], [['fix it'], 'prefix its name, ']]);
});

// Left there by a viewer that was started anew since, say
test('Claude Code: a prompt that stands in the box already is not typed there once more, whatever it has that nobody sees', async () => {
  const prompts = ['Water the bed', 'Water\u200b the bed\u00ad', 'Water the cafe\u0301'];

  const sent = await Promise.all(prompts.map(async (prompt) => {
    const terminal = simulatedClaude({ box: prompt });
    const { ok } = await claudeIs('busy')(terminal).send(session, prompt);
    return { ok, queued: terminal.queued() };
  }));

  assert.deepEqual(sent, ['Water the bed', 'Water the bed', 'Water the caf\u00e9'].map((words) => ({ ok: true, queued: [words] })));
});

// An agent hung, or slower than anyone waits, takes no keys: the page is told what became of its command, and the terminal is free
// for the next one
/** @type {readonly [what: string, agent: SimulatedAgent, over: (agent: SimulatedAgent) => Composer, command: (composer: Composer) => Promise<{ ok: boolean, error?: string }>, error: string][]} */
const notTaken = [
  ["Claude Code's draft cleared", deafAfter(simulatedClaude({ box: 'half a thought' }), 0), claudeIs('busy'), (c) => c.clearInput(session), 'box-not-cleared'],
  ["agy's draft cleared", deafAfter(simulatedAgy({ box: 'half a thought' }), 0), agyIs('busy'), (c) => c.clearInput(session), 'box-not-cleared'],
  ["Codex's draft cleared", deafAfter(simulatedCodex({ box: 'half a thought' }), 0), codexIs('busy'), (c) => c.clearInput(session), 'box-not-cleared'],
  ["Claude Code's queue taken back", deafAfter(simulatedClaude({ queue: ['Check the limits'] }), 1), claudeIs('busy'), (c) => c.takeBackQueue(session), 'box-not-cleared'],
  ["agy's queue taken back", deafAfter(simulatedAgy({ queue: ['Check the limits'] }), 1), agyIs('busy'), (c) => c.takeBackQueue(session), 'box-not-cleared'],
  ["the last of Codex's queue taken back", deafAfter(simulatedCodex({ queue: ['Check the limits'] }), 1), codexIs('busy'), (c) => c.takeBackQueue(session), 'box-not-cleared'],
  ["the last of Codex's queue now", deafAfter(simulatedCodex({ queue: ['Check the limits'] }), 1), codexIs('busy'), (c) => c.sendNow(session, ''), 'not-taken'],
];
for (const [what, agent, over, command, error] of notTaken) {
  test(`Not taken by the agent: ${what}`, { timeout: 5000 }, async () => {
    assert.deepEqual(await command(over(agent)), { ok: false, error });
  });
}

// A ! in the box makes what follows it a shell command: a prompt typed behind one would run. A ! alone Claude Code does not put by
test('A prompt is not typed behind a shell command that stays in the box', async () => {
  const prompt = 'touch this file and the next';
  const tall = `!${Array.from({ length: 12 }, (_, at) => `echo ${at + 1}`).join('\n')}`;
  const outcomes = await Promise.all([{ box: '!' }, { ...noRoom, box: '!npm test' }, { ...noRoom, box: tall }].map(async (start) => {
    const terminal = simulatedClaude(start);
    const outcome = await claudeIs('busy')(terminal).send(session, prompt);
    return { outcome, queued: terminal.queued(), isLeft: terminal.box() === start.box };
  }));
  for (const [, codexIs] of codexes) {
    const inCodex = simulatedCodex({ box: '!npm test' });
    outcomes.push({ outcome: await codexIs('busy')(withoutKey(inCodex, 'ctrl+c')).send(session, prompt), queued: inCodex.queued(), isLeft: inCodex.box() === '!npm test' });
  }

  assert.deepEqual(outcomes, outcomes.map(() => ({ outcome: { ok: false, error: 'box-not-empty' }, queued: [], isLeft: true })));
});

/** An agent into whose box somebody types a ! right before the page's words come there. @param {SimulatedAgent} agent @returns {SimulatedAgent} */
function markedForTheShell(agent) {
  let isMarked = false;
  return {
    ...agent,
    async run(args) {
      if (!isMarked && (args[1] === 'send-text' || args[1] === 'paste-text')) {
        isMarked = true;
        await agent.run(['pane', 'send-text', 'w1:p1', '!']);
      }
      return agent.run(args);
    },
  };
}
// Seen once the words stand behind it, at the next look: they are left there, to whoever is at the terminal
for (const [what, agent, over, command, error] of /** @type {const} */ ([
  ['a prompt in Claude Code', simulatedClaude(), claudeIs('busy'), (/** @type {Composer} */ c) => c.send(session, 'touch this file and the next'), 'box-not-empty'],
  ['a prompt in agy', simulatedAgy(), agyIs('busy'), (/** @type {Composer} */ c) => c.send(session, 'touch this file and the next'), 'box-not-empty'],
  ['a side question', simulatedClaude(), claudeIs('busy'), (/** @type {Composer} */ c) => c.btw(session, 'where is the limit?'), 'not-asked'],
  ['the command of a rewind', simulatedClaude(), claudeIs('idle'), rewinding('Add a price filter', 'conversation'), 'menu-not-shown'],
])) {
  test(`Somebody typing a ! right before it, ${what} does not run in the shell`, async () => {
    const outcome = await command(over(markedForTheShell(agent)));

    assert.deepEqual({ outcome, sent: agent.sent.length }, { outcome: { ok: false, error }, sent: 2 });
  });
}

test('A prompt left in the box, a ! put ahead of it since, does not run as it is sent again', async () => {
  const prompt = 'touch this file and the next';
  let terminal = simulatedClaude({ trouble: { at: 1, what: 'asked' } });
  const composer = claudeIs('busy')({ ...terminal, run: (args) => terminal.run(args) });
  const left = await composer.send(session, prompt);
  terminal = simulatedClaude({ box: `!${prompt}` });

  const again = await composer.send(session, prompt);

  assert.deepEqual([left, again, terminal.sent, terminal.box()], [{ ok: false, error: 'asking' }, { ok: false, error: 'box-not-empty' }, ['backspace×28'], '!']);
});

// A box has a few lines in view: a prompt with more scrolls in it, and shows its end, a few letters where its lines are short.
// Claude Code marks none of its lines then, nor is a question it quotes one that is asked; Codex has an ↑ at the edge, no letter
// of the prompt. A shell command has its ! in the mark's place. A numbered list in Codex's box looks as its lists to pick from
// do, but for the rules around the box; and a file or a skill named last opens a list there that takes the key that sends. A Mac
// parts the letters of a file's name, which Claude Code shows whole; and a \ before Enter makes a line break of it there
const quoting = [...Array.from({ length: 12 }, (_, at) => `Water bed ${at + 1}`), 'It asked me this:', '────────', 'Which bed?', '❯ 1. The sunny one', '  2. The other', 'Enter to select · Esc to cancel'].join('\n');
const shortLines = ['To buy now', 'tea', 'oil', 'rye', 'jam', 'ham', 'nut', 'egg', 'fig', 'yam', 'pea'].join('\n');
/** @type {readonly [Agent, what: string, prompt: string][]} */
const drawnInPart = [
  ['Claude Code', 'taller than its box', quoting],
  ['Claude Code', 'of short lines, taller than its box', shortLines],
  ['Claude Code', 'that is a shell command', '!npm test'],
  ['Claude Code', 'that has a ! after a blank, and is none', ' !important: water the beds'],
  ['Claude Code', 'that is a shell command of short lines, taller than its box', `!${shortLines}`],
  ['Claude Code', 'that ends in the name of a file as a Mac has it', 'look at 정원.md'.normalize('NFD')],
  ['Claude Code', 'that ends in a \\', 'look into C:\\garden\\'],
  ['Codex', 'taller than its box', Array.from({ length: 12 }, (_, at) => `Water bed ${at + 1}`).join('\n')],
  ['Codex', 'of short lines, taller than its box', shortLines],
  ['Codex', 'that is a shell command of short lines, taller than its box', `!${shortLines}`],
  ['Codex', 'that is a numbered list', '1. Water the beds\n2. Weed them'],
  ['Codex', 'that ends in a file', 'look at @garden.md'],
  ['Codex', 'that is a skill', '$review-notes'],
];
for (const [agent, what, prompt] of drawnInPart) {
  test(`${agent}: a prompt ${what} is sent`, async () => {
    const terminal = atWork[agent].starts();

    const outcome = await atWork[agent].over(terminal).send(session, prompt);

    assert.deepEqual({ outcome, queued: terminal.queued().map((one) => one.trimEnd()), left: terminal.box() }, { outcome: { ok: true, pane: 'w1:p1' }, queued: [prompt.normalize('NFC')], left: '' });
  });
}

// An Enter right after a paste Claude Code may take for none: the box holds the prompt still, and it is pressed again. Of a
// prompt sent it holds nothing, though its hint about the queue leaves a letter there — P — a prompt may well end in
test('Enter is pressed again only while the box holds the prompt', async () => {
  const outcomes = await Promise.all([quoting, shortLines, 'Tell me about HTTP'].map(async (prompt) => {
    const terminal = simulatedClaude();
    const outcome = await claudeIs('busy')(losingItsFirstEnter(terminal)).send(session, prompt);
    return { outcome, sent: terminal.sent.slice(1), left: terminal.box() };
  }));

  assert.deepEqual(outcomes, outcomes.map(() => ({ outcome: { ok: true, pane: 'w1:p1' }, sent: ['enter'], left: '' })));
});

// Someone writes in the terminal as the prompt goes in: a long draft of theirs is not the prompt, and no key sends it
test('Another draft in the place of a prompt for Codex is not sent', async () => {
  const terminal = simulatedCodex();
  const theirs = ['──────────', '› Water the quince, the beans and the peas tonight', '──────────', '', '  ~/garden · GPT-6-Luna low'];
  const composer = codexIs('busy')(showing(terminal, ({ sent }) => (sent === 1 ? theirs : undefined)));

  assert.deepEqual([await composer.send(session, 'fix the flaky test'), terminal.sent], [{ ok: false, error: 'box-not-empty' }, ['fix the flaky test']]);
});

test('Claude Code: a paste of someone else\'s in the box is not the prompt either', async () => {
  const theirs = '[Pasted text #1 +40 lines]';
  const terminal = simulatedClaude();
  const composer = claudeIs('busy')(showing(terminal, ({ sent }) => (sent === 1 ? ['──────────', `❯ ${theirs}`, '──────────', '  ⏵⏵ auto mode on'] : undefined)));

  assert.deepEqual([await composer.send(session, 'fix the flaky test'), terminal.sent], [{ ok: false, error: 'not-typed' }, ['fix the flaky test']]);
});

// A ! that came before it makes a prompt a command for the shell, which Enter would run
test('Codex: a prompt is not entered behind a ! typed in the terminal as it went in', async () => {
  const terminal = simulatedCodex();
  const prompt = 'touch the beans, the peas and the quince with nothing';
  const composer = codexIs('busy')({
    ...terminal,
    run: (args) => terminal.run(args[1] === 'paste-text' ? ['pane', 'paste-text', 'w1:p1', `!${prompt}`] : args),
  });

  assert.deepEqual([await composer.send(session, prompt), terminal.sent], [{ ok: false, error: 'box-not-empty' }, [`!${prompt}`]]);
});

// Codex takes the message queued last into its box in the place of what stands there: a draft written in the terminal would be
// gone, and a command for the shell that ends in the same words is no such message
for (const [codex, codexIs] of codexes) for (const box of ['half a thought', '!echo later']) {
  test(`${codex}: the last of its queue is not sent in the place of a draft that stays in the box: ${box}`, async () => {
    const terminal = simulatedCodex({ box, queue: ['first', 'later'] });

    const outcome = await codexIs('busy')(withoutKey(terminal, 'ctrl+c')).sendNow(session, '');

    assert.deepEqual([outcome, terminal.sent, terminal.box(), terminal.queued()], [{ ok: false, error: 'box-not-empty' }, ['\n', '\n', '\n', 'backspace×3'], box, ['first', 'later']]);
  });
}

// Of a message with many lines its queue shows the first ones, and its box the last
test('The last of the queue of Codex is sent though it is taller than the box', async () => {
  const terminal = simulatedCodex({ queue: ['first', shortLines] });

  const outcome = await codexIs('busy')(terminal).sendNow(session, '');

  assert.deepEqual({ outcome, sent: terminal.sent, left: terminal.box(), queued: terminal.queued() }, { outcome: { ok: true, pane: 'w1:p1' }, sent: ['shift+left', 'enter'], left: '', queued: ['first'] });
});

// Codex may ask nothing any more and have the side conversation open all the same
test('A side conversation is told archived only once it is gone', async () => {
  const open = await simulatedCodex({ keys: 'side' }).run(['pane', 'read', 'w1:p1', '--source', 'visible', '--format', 'ansi']);
  const terminal = simulatedCodex({ keys: 'side' });
  const composer = codexIs('idle')(showing(terminal, ({ sent }) => (sent === 3 && open.ok ? open.text.split('\n') : undefined)));

  assert.deepEqual([await composer.archiveSide(side), terminal.sent], [{ ok: false, error: 'not-taken' }, ['ctrl+c', 'right', 'enter']]);
});

// agy puts nothing back into its box: what it had not begun on is the last prompt of its conversation, till the next one is there
// A prompt that Claude had not begun on goes back into its box, where a tall one shows a part of it alone, what was pasted a mark, and any
// its line breaks as blanks. The transcript has it whole
/** @type {readonly [what: string, start: NonNullable<Parameters<typeof simulatedClaude>[0]> & { stopped: string }][]} */
const stoppedAtOnce = [
  ['of several lines', { stopped: 'Water the beds\nand the pots' }],
  ['taller than its box', { stopped: tall }],
  ['taller than the terminal', { stopped: tall, isOnOwnScreen: true }],
  ['that was pasted', { stopped: tall, pasted: tall }],
  ['pasted in part', { stopped: `Water these:\n${tall}`, pasted: tall }],
  ['too long to be shown whole', { stopped: endless }],
  ['that quotes the tags about a pasted text', { stopped: 'What does\n<pasted_content id="ab12"> mean?' }],
  ['that ends in such a tag, taller than its box', { stopped: `${tall}\nstood before </pasted_content id="ab12">` }],
];
for (const [what, start] of stoppedAtOnce) {
  test(`Claude Code: a prompt ${what} comes back whole from the terminal, stopped before its answer`, async () => {
    const terminal = simulatedClaude(start);

    const told = await claudeIs('busy')(terminal).interrupt(session, async () => ({ uuid: 'p1', text: start.stopped }));

    assert.deepEqual({ told, left: terminal.box() }, { told: { ok: true, pane: 'w1:p1', prompt: start.stopped }, left: '' });
  });
}

// Stopped at once, a prompt may not be written down yet
for (const [place, screen] of screensOfClaude) {
  test(`Claude Code: a prompt of the page's taller than ${place} comes back whole though the transcript does not have it`, async () => {
    const terminal = simulatedClaude({ ...screen, stopped: tall });
    const composer = claudeIs('busy')(terminal);
    await composer.sendNow(session, tall);

    assert.deepEqual({ told: await composer.interrupt(session), left: terminal.box() }, { told: { ok: true, pane: 'w1:p1', prompt: tall }, left: '' });
  });

  test(`Claude Code: a stopped prompt taller than ${place} stays there where nobody has it whole`, async () => {
    const terminal = simulatedClaude({ ...screen, stopped: tall });
    const composer = claudeIs('busy')(terminal);
    await composer.sendNow(session, 'Water bed 30');

    const told = await composer.interrupt(session, async () => { throw new Error('EACCES'); });

    assert.deepEqual({ told, left: terminal.box() }, { told: { ok: false, error: 'box-not-cleared' }, left: tall });
  });
}

test('Claude Code: a stopped prompt comes back with all that the page sent, what nobody sees too', async () => {
  const prompt = 'Water\u200b the beds\nand the \u00adpots';
  const terminal = simulatedClaude({ stopped: 'Water the beds\nand the pots' });
  const composer = claudeIs('busy')(terminal);
  await composer.sendNow(session, prompt);

  const told = await composer.interrupt(session, async () => ({ uuid: 'p1', text: 'Water the beds\nand the pots' }));

  assert.deepEqual({ told, left: terminal.box() }, { told: { ok: true, pane: 'w1:p1', prompt }, left: '' });
});

// Claude Code puts the prompt back into an empty box alone, and that is made empty for it where it can be
test('Claude Code: a draft of someone\'s is not taken for the prompt that was stopped', async () => {
  const outcomes = [];
  for (const start of [{}, noRoom]) {
    const terminal = simulatedClaude({ ...start, box: 'half a thought', stopped: 'Water the beds' });
    const composer = createComposer({ herdr: terminal.run, find: (id) => inPane({ agent: 'claude', pane: 'w1:p1', status: terminal.sent.includes('esc') ? 'idle' : 'busy' })(id) });
    const told = await composer.interrupt(session, async () => ({ uuid: 'p1', text: 'Water the beds' }));
    outcomes.push([told, terminal.box()]);
  }

  const stopped = { ok: true, pane: 'w1:p1' };
  assert.deepEqual(outcomes, [[{ ...stopped, prompt: 'Water the beds' }, 'half a thought'], [{ ...stopped, prompt: undefined }, 'half a thought']]);
});

// ↑ puts all that waits in the queue into the box, a message to a line, where a part of it alone may show. The transcript tells the
// messages, and how many there are
for (const [place, screen] of screensOfClaude) {
  test(`Claude Code: a queue taller than ${place} comes back whole`, async () => {
    const terminal = simulatedClaude({ ...screen, queue: ['Mind the frost\nin the morning'] });
    const composer = claudeIs('busy')(terminal);
    // the page's own is the last of them, and what the box shows is the end of that one alone, too
    await composer.send(session, tall);

    const told = await composer.takeBackQueue(session, undefined, queueOf(['Mind the frost\nin the morning', tall]));

    assert.deepEqual({ told, left: terminal.box() }, { told: { ok: true, text: `Mind the frost\nin the morning\n\n${tall}` }, left: '' });
  });

  test(`Claude Code: a queue taller than ${place} stays in the terminal where nobody has it whole`, async () => {
    const terminal = simulatedClaude({ ...screen, queue: ['Mind the frost', tall] });

    const told = await claudeIs('busy')(terminal).takeBackQueue(session, undefined, async () => { throw new Error('EACCES'); });

    assert.deepEqual({ told, left: terminal.box() }, { told: { ok: false, error: 'box-not-cleared' }, left: `Mind the frost\n${tall}` });
  });
}

// Keys may be lost on the way, and then blank lines alone be in view, with more over them
test('Claude Code: a queue is out of the box once nothing is left there, out of view either', async () => {
  const message = `Water the beds${'\n'.repeat(30)}and the pots`;
  const terminal = simulatedClaude({ queue: [message] });
  let isWhole = true;
  const composer = claudeIs('busy')({
    ...terminal,
    run(args) {
      const isCut = isWhole && args.includes('backspace');
      if (isCut) isWhole = false;
      return terminal.run(isCut ? args.slice(0, 25) : args);
    },
  });

  const told = await composer.takeBackQueue(session, undefined, queueOf([message]));

  assert.deepEqual({ told, left: terminal.box() }, { told: { ok: true, text: message }, left: '' });
});

test('Claude Code: a message that was pasted comes back out of the queue as what was pasted', async () => {
  const terminal = simulatedClaude({ queue: ['Mind the frost', `Water these:\n\n\n<pasted_content id="0cf2">\n${tall}\n</pasted_content id="0cf2">`] });

  const told = await claudeIs('busy')(terminal).takeBackQueue(session, undefined, queueOf(['Mind the frost', `Water these:\n${tall}`]));

  assert.deepEqual({ told, left: terminal.box() }, { told: { ok: true, text: `Mind the frost\n\nWater these:\n${tall}` }, left: '' });
});

// The last one alone is the page's, and the transcript does not have it yet
test('Claude Code: messages too long to be shown whole come back out of the queue', async () => {
  const [known, late] = [simulatedClaude({ queue: ['Mind the frost'] }), simulatedClaude({ roomFor: 30 })];
  const composers = [known, late].map(claudeIs('busy'));
  for (const composer of composers) await composer.send(session, endless);

  const told = await Promise.all(composers.map((composer, at) => composer.takeBackQueue(session, undefined, queueOf(at === 0 ? ['Mind the frost', endless] : []))));

  assert.deepEqual({ told, left: [known.box(), late.box()] }, { told: [{ ok: true, text: `Mind the frost\n\n${endless}` }, { ok: true, text: endless }], left: ['', ''] });
});

const [stoppedAt, next] = [{ uuid: 'p1', text: 'Count the shop tests' }, { uuid: 'p2', text: 'Water the beans' }];

test('The prompt agy was stopped at is told before another goes in from the page', async () => {
  const terminal = simulatedAgy();
  const composer = agyIs('busy')(terminal);
  const conversation = [stoppedAt];
  // a long conversation is read for longer than a prompt takes to be sent
  const last = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    return conversation.at(-1);
  };

  const stopping = composer.interrupt(session, last);
  const sending = composer.send(session, next.text).finally(() => conversation.push(next));

  assert.deepEqual([await stopping, (await sending).ok, terminal.sent], [{ ok: true, pane: 'w1:p1', prompt: 'Count the shop tests' }, true, ['esc', 'Water the beans', 'enter']]);
});

test('A prompt that agy takes out of its queue once it is stopped is not told back as the one it was stopped at', async () => {
  const terminal = simulatedAgy({ queue: [next.text] });

  const told = await agyIs('busy')(terminal).interrupt(session, async () => (terminal.sent.includes('esc') ? next : stoppedAt));

  assert.deepEqual(told, { ok: true, pane: 'w1:p1', prompt: undefined });
});

test('agy is stopped though its conversation cannot be read', async () => {
  const terminal = simulatedAgy();

  const told = await agyIs('busy')(terminal).interrupt(session, async () => { throw new Error('EACCES'); });

  assert.deepEqual([told, terminal.sent], [{ ok: true, pane: 'w1:p1', prompt: undefined }, ['esc']]);
});

// Its shortcuts closed by the first Esc, Codex draws its box, and its working line a moment later: a frame without that line is
// no sign that the turn was stopped
test('A turn of Codex is not taken for stopped by a frame without its working line', async () => {
  const terminal = simulatedCodex({ isAtWork: true, isHelpOpen: true });
  const firstDrawn = ['──────────', '› Ask Codex to do anything', '──────────', '', '  ~/garden · GPT-6-Luna low', '  ? for shortcuts'];
  let looks = 0;
  const composer = codexIs('busy')(showing(terminal, ({ sent }) => (sent === 1 && ++looks === 1 ? firstDrawn : undefined)));

  await composer.interrupt(session);

  assert.deepEqual(terminal.sent, ['esc', 'esc']);
});

// herdr tells of a pane alone whether Codex works there: of the two conversations in it each says so itself
test('A side conversation is at work while it answers, whatever its thread does', async () => {
  const statusOf = async (/** @type {Composer} */ composer) => {
    const live = await composer.liveState(side);
    return live.state === 'live' ? live.status : live.state;
  };

  assert.deepEqual([await statusOf(codexIs('busy')(simulatedCodex({ keys: 'thread' }))), await statusOf(codexIs('idle')(simulatedCodex({ keys: 'thread', isSideAtWork: true })))], ['idle', 'busy']);
});

// A question the prompt quotes — of agy's own — is not one that is asked
test('A prompt that quotes a question is sent', async () => {
  const terminal = simulatedAgy();
  const prompt = ['Why did you ask me this?', 'Run command?', '> Allow once', '  Deny', '', '  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command'].join('\n');

  assert.deepEqual([await agyIs('busy')(terminal).send(session, prompt), terminal.sent], [{ ok: true, pane: 'w1:p1' }, [prompt, 'enter']]);
});

// Its command is one line: a line break in it would ask before the question is whole. An Esc copied with the colours of a log shows
// nowhere in the box: the question was looked for there with it, and not asked
for (const agent of agents) {
  test(`${agent}: a side question is asked on one line, with nothing in it that is a key`, async () => {
    const terminal = atWork[agent].starts();

    await atWork[agent].over(terminal).btw(session, 'is it \u001b[31mdry?\n\nor  wet ');

    assert.equal(terminal.sent[0], '/btw is it [31mdry? or wet');
  });
}

// Claude Code takes more than so much that comes at once for a paste: the model is told that the words may not be its user's, and no
// command is read out of them
const sentences = (/** @type {number} */ length) => Array.from({ length }, (_, at) => (at % 40 === 39 ? '\n' : 'Water the beds. '[at % 16])).join('');
/** @type {readonly [what: string, prompt: string, reads?: string][]} */
const longPrompts = [
  ['of as much as it takes for typed', `${sentences(799)}.`],
  ['of a character more', `${sentences(800)}.`],
  ['of many times that', `${sentences(5000)}.`],
  ['of one word', 'w'.repeat(3000)],
  ['of emoji', `Beds:${'🌱'.repeat(1500)}`],
  ['of emoji, a letter further on', `Beds: ${'🌱'.repeat(1500)}`],
  ['with tabs', 'Beds:\n\tsunny\n\tshady', 'Beds:\n    sunny\n    shady'],
  ['with what nobody sees at its end', 'Look at the bed\u200b by the \u00adshed\ufeff', 'Look at the bed by the shed'],
  ['with what turns the direction of the writing', 'Look at \u2066bed 5\u2069 by \u200ethe shed', 'Look at bed 5 by the shed'],
  ['with what nobody sees before a !', '\ufeff!important: water the beds', ' !important: water the beds'],
  ['with a control character before a !', '\u0007!important: water the beds', ' !important: water the beds'],
];
for (const [what, prompt, reads = prompt] of longPrompts) {
  test(`Claude Code: a prompt ${what} is its user's own words`, async () => {
    const terminal = simulatedClaude();

    const outcome = await claudeIs('busy')(terminal).send(session, prompt);

    assert.deepEqual({ outcome, queued: terminal.queued(), left: terminal.box() }, { outcome: queued, queued: [reads], left: '' });
  });
}

// A phone makes one character of three dots, one that a terminal ends the lines with that it cuts
test('A prompt that is an ellipsis alone goes once', async () => {
  const outcomes = await Promise.all(agents.map(async (agent) => {
    const terminal = atWork[agent].starts();
    const { ok } = await atWork[agent].over(terminal).send(session, '…');
    return { agent, ok, enters: terminal.sent.filter((one) => one === 'enter' || one === 'tab').length, queued: terminal.queued() };
  }));

  assert.deepEqual(outcomes, agents.map((agent) => ({ agent, ok: true, enters: 1, queued: ['…'] })));
});

// An agent would send nothing for it, or an empty message. What waits in the queue goes at once all the same
test('A prompt with nothing in it to see is none', async () => {
  const outcomes = await Promise.all(agents.map(async (agent) => {
    const terminal = atWork[agent].starts({ queue: ['Check the limits'] });
    const composer = atWork[agent].over(terminal);
    const told = [await composer.send(session, '\u200b'), await composer.send(session, ' \u00ad\n\u200e'), await composer.btw(session, '\ufeff\u200b')];
    const sent = [...terminal.sent];
    return { told, sent, now: (await composer.sendNow(session, '\u200b')).ok, queued: terminal.queued() };
  }));

  const empty = { ok: false, error: 'empty' };
  assert.deepEqual(outcomes, agents.map(() => ({ told: [empty, empty, empty], sent: [], now: true, queued: [] })));
});

test('Claude Code: a side question of any length is asked', async () => {
  const outcome = await claudeIs('busy')(simulatedClaude()).btw(session, 'Is the soil in this bed too dry for tomatoes? '.repeat(40));

  assert.deepEqual(outcome, { ok: true, answer: 'It is in src/config.ts.' });
});

// The view of the transcript has no use for a command's letters — but for a q, which closes it: the letters after it would stand
// in the box. What does not close it first sends nothing there
test('Nothing is typed into the view of the transcript', async () => {
  const typing = inClaude.filter(({ name }) => ['its queue taken back', 'a draft cleared', 'the model picker opened', 'rewound', 'an answer'].some((what) => name.endsWith(`: ${what}`)));
  const seen = await Promise.all(typing.map(async ({ name, command }) => {
    const terminal = simulatedClaude({ shows: 'transcript' });
    const outcome = await command(claudeIs('idle')(terminal));
    return { name, ok: outcome.ok, sent: terminal.sent };
  }));

  assert.deepEqual(seen, typing.map(({ name }) => ({ name, ok: false, sent: [] })));
  assert.equal(typing.length, 5);
});

// A box drawn in a way the viewer does not know: the prompt typed stands on the screen, nothing is asked, and it is sent
test('A prompt is sent though the box is not made out, once it stands on the screen', async () => {
  const terminal = simulatedAgy();
  const typed = ['  Water the tomatoes, then the beans', '  and tell me when both are done', '  1 line more'];
  const composer = agyIs('busy')(showing(terminal, ({ sent }) => (sent === 1 ? typed : undefined)));

  const outcome = await composer.send(session, 'Water the tomatoes, then the beans and tell me when both are done');

  assert.deepEqual({ outcome, sent: terminal.sent.length, last: terminal.sent.at(-1) }, { outcome: { ok: true, pane: 'w1:p1' }, sent: 2, last: 'enter' });
});

// Something the viewer does not know took the keys, and shows none of them: no Enter follows
test('A prompt that shows nowhere on the screen is not entered', async () => {
  const outcomes = await Promise.all([atWork['Claude Code'], atWork.agy].map(async ({ starts, over }) => {
    const terminal = starts();
    const composer = over(showing(terminal, ({ sent }) => (sent > 0 ? ['  Settings', '', '  Theme    dark'] : undefined)));
    return [await composer.send(session, 'Water the beans'), terminal.sent];
  }));

  assert.deepEqual(outcomes, outcomes.map(() => [{ ok: false, error: 'not-typed' }, ['Water the beans']]));
});

// A prompt that went into a question of choices stands on its line for words of one's own, the cursor there, where a digit picks no
// answer: the letters are taken out again, and the page can answer the question. One of many lines makes the question taller than
// the screen: its keys alone tell of it then. Four blanks stand there for a tab, and one more behind a \ at the end
test('A question a prompt went into is left to be answered', async () => {
  const short = 'fix the flaky test';
  const tall = Array.from({ length: 60 }, (_, at) => `Water bed ${at + 1}`).join('\n');
  const outcomes = await Promise.all([short, tall, 'if (dry) {\n\twater(bed);\n}\nin C:\\beds\\'].map(async (prompt) => {
    const terminal = simulatedClaude({ shows: 'question' });
    const composer = claudeIs('busy')(showing(terminal, ({ look, sent }) => {
      // the question comes up right after the look at the box
      if (look === 1) return ['────────', '❯', '────────'];
      return prompt === tall && sent === 1 ? [...tall.split('\n').slice(-20), ' ↑ 40 more lines · +2 more options', '  ↑/↓ to navigate · enter to submit · esc to cancel'] : undefined;
    }));

    const sent = await composer.send(session, prompt);
    const line = (await askedIn(composer))?.options.at(-1)?.label;
    const answered = await answering('Green')(composer);
    return { sent, line, answered, asksStill: (await askedIn(composer)) !== undefined, entered: terminal.sent.includes('enter'), last: terminal.sent.slice(-2) };
  }));

  const left = { sent: { ok: false, error: 'asking' }, line: 'Type something.', answered: { ok: true }, asksStill: false, entered: false, last: ['up', '2'] };
  assert.deepEqual(outcomes, [left, left, left]);
});

// Answered in the terminal while the letters are taken out of it, the question is gone: no key goes after them, into the box — ↑ would
// bring an old prompt back there
test('A question answered while a prompt is taken out of it gets no more keys', async () => {
  const terminal = simulatedClaude({ shows: 'question' });
  const box = ['────────', '❯', '────────'];
  const composer = claudeIs('busy')(showing(terminal, ({ look, sent }) => (look === 1 || sent === 2 ? box : undefined)));

  assert.deepEqual([await composer.send(session, 'fix the flaky test'), terminal.sent], [{ ok: false, error: 'asking' }, ['fix the flaky test', 'backspace×18']]);
});

// Asking whether to run a command, Claude Code gives what is typed back to its box, and waits with the question until that is
// sent or cleared: Enter sends the prompt then, and answers nothing
test('A prompt given back to the box by a question is sent', async () => {
  const terminal = simulatedClaude();
  const question = ['────────', 'Bash command', 'npm test', 'Do you want to proceed?', '❯ 1. Yes', '  2. No', 'Esc to cancel'];
  let looks = 0;
  const composer = claudeIs('busy')(showing(terminal, ({ sent }) => (sent === 1 && ++looks <= 2 ? question : undefined)));

  assert.deepEqual([await composer.send(session, 'fix the flaky test'), terminal.sent], [{ ok: true, pane: 'w1:p1' }, ['fix the flaky test', 'enter']]);
});

// Claude Code asks already: in view; under a pane scrolled up in herdr, where what is in view tells nothing, or ends within a box that was
// there before, its last lines do; or with more to tell than the screen has lines for, its top out of view, and the keys under it broken in
// two in a narrow one
test('A prompt is not typed into what Claude Code asks, however it shows', async () => {
  /** @typedef {Parameters<typeof showing>[1]} Instead */
  /** @type {Instead} */
  const scrolledUp = ({ isInView }) => (isInView ? ['● An earlier answer'] : undefined);
  /** @type {Instead} */
  const scrolledToABox = ({ isInView }) => (isInView ? ['● An earlier answer', '────────', '❯ half a', '  thought'] : undefined);
  /** @type {Instead} */
  const tooTall = () => ['  and the last of its forty lines', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel · Tab to amend'];
  const tooTallAndNarrow = () => ['  and the last of its lines', '', ' ❯ 1. Yes', '   2. No', '', ' Tab to amend · Esc to', ' cancel'];
  const outcomes = await Promise.all([() => undefined, scrolledUp, scrolledToABox, tooTall, tooTallAndNarrow].map(async (/** @type {Instead} */ instead) => {
    const terminal = simulatedClaude({ shows: 'question' });
    const composer = claudeIs('busy')(showing(terminal, instead));
    return { sent: await composer.send(session, 'fix the flaky test'), now: await composer.sendNow(session, ''), typed: terminal.sent };
  }));

  const asking = { ok: false, error: 'asking' };
  assert.deepEqual(outcomes, outcomes.map(() => ({ sent: asking, now: asking, typed: [] })));
});

// Its agent is suspended with Ctrl+Z, or ended, just as a prompt comes: the text stands on the line of a shell, which Enter would
// have run it
for (const [agent, name, error] of /** @type {const} */ ([['Claude Code', 'claude', 'send-failed'], ['Codex', 'codex', 'not-typed'], ['agy', 'agy', 'send-failed']])) {
  test(`${agent}: a prompt that came to a shell is not entered there`, async () => {
    const terminal = atWork[agent].starts();
    const shell = showing(terminal, ({ sent }) => (sent > 0 ? ['$ touch the beans'] : undefined));
    const composer = createComposer({ herdr: shell.run, find: inPane({ agent: name, pane: 'w1:p1', status: 'busy' }), isThere: async () => terminal.sent.length === 0 });

    assert.deepEqual([await composer.send(session, 'touch the beans'), terminal.sent], [{ ok: false, error }, ['touch the beans']]);
  });
}

// An Enter the agent took for none is pressed again a second later: not into a question that came up by then. Here the first
// Enter is lost, and the question comes a second later, with a key pressed in the terminal
test('Enter is not pressed again once the agent asks something', async () => {
  const terminal = simulatedAgy({ trouble: { at: 2, what: 'asked' } });
  const keyInTheTerminal = () => void setTimeout(() => void terminal.run(['pane', 'send-keys', 'w1:p1', 'f1']), 1100);
  const composer = agyIs('busy')(losingItsFirstEnter(terminal, keyInTheTerminal));

  await composer.send(session, 'fix the flaky test');

  assert.deepEqual({ answered: terminal.answer(), sent: terminal.sent }, { answered: undefined, sent: ['fix the flaky test', 'f1'] });
});

// A message an agent put back into its box for a rewind is the page's once it is out of the terminal's: the page is not
// told so while it is still there, to be typed after it the next time
test('A message put back by a rewind is told only once it is out of the terminal', async () => {
  const rewinds = commands.filter(({ name }) => name === 'Claude Code: rewound' || name === 'Codex: rewound');
  const seen = await Promise.all(rewinds.map(async ({ name, starts, over, command, sent }) => {
    const agent = starts({ at: sent.length, what: 'refused' });
    return { name, outcome: await command(over(agent)), left: agent.box() };
  }));

  assert.deepEqual(seen, [
    { name: 'Claude Code: rewound', outcome: { ok: true, restoredPrompt: false }, left: 'Add a price filter' },
    { name: 'Codex: rewound', outcome: { ok: true, restoredPrompt: false }, left: 'Name the vegetable' },
  ]);
});

// Once the rewind's confirmation is answered the conversation is rewound, whether or not the message goes out of the box after
// that: the feed is to leave out what is gone
test('An answer tells what it rewound though the message stays in the terminal', async () => {
  const terminal = simulatedClaude({ shows: 'confirmation', trouble: { at: 2, what: 'refused' } });

  const outcome = await answering('Restore conversation')(claudeIs('idle')(terminal));

  assert.deepEqual({ outcome, left: terminal.box() }, { outcome: { ok: true, rewind: { rewoundFrom: 'p1', lastPrompt: 'p2' } }, left: 'Add a price filter' });
});

// A message with more lines than the box has room for comes back with its first ones out of view, and one pasted in the terminal as
// the mark of a paste. Left in the box, it would go to Claude once more, in front of the next prompt
test('A rewound message is taken out of the terminal however its box shows it', async () => {
  const rewind = { rewoundFrom: 'p1', lastPrompt: 'p2' };
  const things = Array.from({ length: 60 }, (_, at) => `- the thing number ${at + 1}`).join('\n');
  const message = `Go through these:\n${things}`;

  const seen = await Promise.all(['', things, message].map(async (pasted) => {
    const [byButton, byCard] = [simulatedClaude({ message, pasted }), simulatedClaude({ message, pasted, shows: 'confirmation' })];
    const button = await rewinding(message, 'conversation')(claudeIs('idle')(byButton));
    const card = await answering('Restore conversation', undefined, async () => [{ prompt: message, sentAt: undefined, rewind }])(claudeIs('idle')(byCard));
    return { button, card, left: [byButton.box(), byCard.box()] };
  }));

  const taken = { button: { ok: true, restoredPrompt: true }, card: { ok: true, prompt: message, rewind }, left: ['', ''] };
  assert.deepEqual(seen, [taken, taken, taken]);
});

// The message that the confirmation is about is looked up in the transcript, and a long one takes a while to read. The key goes
// only if the confirmation shows still
test('A rewind is not confirmed once its confirmation is gone', async () => {
  const terminal = simulatedClaude({ shows: 'confirmation' });
  const escMeanwhile = async () => {
    await terminal.run(['pane', 'send-keys', 'w1:p1', 'esc']);
    return listed;
  };

  const outcome = await answering('Restore conversation', undefined, escMeanwhile)(claudeIs('idle')(terminal));

  assert.deepEqual({ outcome, sent: terminal.sent }, { outcome: { ok: false, error: 'no-dialog' }, sent: ['esc'] });
});

// herdr's failure in one command is told to the page that asked for it: the terminal is free for the next one
test('A command that fails does not hold up the next', async () => {
  const terminal = simulatedClaude();
  let broken = true;
  const composer = claudeIs('busy')({ ...terminal, run: async (args) => {
    if (broken && args[1] === 'send-text') throw new Error('herdr is gone');
    return terminal.run(args);
  } });
  const failed = composer.send(session, 'one');
  await assert.rejects(failed, /herdr is gone/);
  broken = false;

  assert.deepEqual(await composer.send(session, 'two'), { ok: true, pane: 'w1:p1' });
});

// The cursor may stand anywhere in a draft, and no box shows the blanks at its end
for (const [agent, simulated, is] of /** @type {const} */ ([['Claude Code', simulatedClaude, claudeIs], ['agy', simulatedAgy, agyIs]])) {
  for (const [what, draft] of /** @type {const} */ ([
    ['with what is behind its cursor', { box: 'half a ', behind: 'thought\nand another' }],
    ['with the cursor before all of it', { behind: 'half a thought' }],
    ['with the blanks at its end', { box: 'half a thought  \n' }],
  ])) {
    test(`${agent}: a draft is cleared ${what}`, async () => {
      const terminal = simulated(draft);

      assert.deepEqual({ outcome: await is('busy')(terminal).clearInput(session), left: terminal.box() }, { outcome: { ok: true, cleared: true }, left: '' });
    });
  }
}

// A part of it alone is in view, and that part may be blank
for (const [place, screen] of screensOfClaude) {
  for (const [what, box] of [
    ['of many lines', tall],
    ['of a thousand lines', Array.from({ length: 1000 }, (_, at) => `Water bed ${at + 1}`).join('\n')],
    ['with blank lines alone in view', `Water the beds${'\n'.repeat(30)}`],
    ['with blank lines in its middle', `Water the beds${'\n'.repeat(30)}and the pots`],
  ]) {
    test(`Claude Code: a draft taller than ${place}, ${what}, is cleared with all that is out of view; where it stays, the model picker is not opened over it`, async () => {
      const [cleared, asked] = [simulatedClaude({ ...screen, box }), simulatedClaude({ ...screen, ...noRoom, box })];

      const outcomes = [await claudeIs('busy')(cleared).clearInput(session), await claudeIs('busy')(asked).send(session, '/model')];

      assert.deepEqual(outcomes, [{ ok: true, cleared: true }, { ok: false, error: 'box-not-empty' }]);
      assert.deepEqual([cleared.box(), asked.box(), asked.sent], ['', box, []]);
    });
  }
}

// Someone types in the terminal just as the page clears its box: what is being typed is let be
test('A draft being typed in the terminal is not cleared', async () => {
  const terminal = simulatedClaude({ box: 'Half' });
  const composer = claudeIs('busy')(terminal);
  setTimeout(() => void terminal.run(['pane', 'send-text', 'w1:p1', ' a thought']), 60);

  assert.deepEqual({ outcome: await composer.clearInput(session), left: terminal.box() }, { outcome: { ok: false, error: 'input-changed' }, left: 'Half a thought' });
});

// Long words in an answer of one's own push the question off a small screen. They are sent all the same while they stand where they were
// typed, all that there is on the screen of them: down to the keys, or cut by the screen's end, as a plan's are
test('Own words are sent though they push the question out of view', async () => {
  const words = 'Water the bed by the wall before the sun is over the roof, and then the pots';
  const rows = ['Water the bed by the wall', 'before the sun is over', 'the roof, and then the pots'];
  const [first = '', ...rest] = rows;
  const claudeAsks = (/** @type {readonly string[]} */ answers) => ['────────', '  Ask · Beds', '', '  What first?', ...answers, '', '  ↑/↓ to navigate · enter to select · esc to cancel'];
  const one = claudeAsks(['    1. The beds', '  ❯ 2. Type something else']);
  const several = claudeAsks(['    1. [ ] The beds', '  ❯ 2. [ ] Type something else', '       Submit']);
  const plan = ['▔▔▔▔▔▔▔▔', '   Ready to code?', '   Water the beds', '  ────────', '   Would you like to proceed?', '     1. Yes, manually approve edits', '   ❯ 2. Tell Claude what to change', '        shift+tab to approve with this feedback', '', '   esc to cancel'];
  const [toCode, ...toProceed] = plan.slice(1);
  const tallPlan = ['▔▔▔▔▔▔▔▔', toCode ?? '', '', '   1. Rake the paths', '   2. Mind the frost', '', ...toProceed];
  const agyAsks = ['Question', '────────', '', 'Question 1/1: What first?', '', '  1. The beds', '> 2. Write-in...', '', '  Your answer:', '  ', '', '  enter Submit · esc Back', 'esc to cancel'];
  const [ofClaude, ofAgy] = [() => simulatedClaude({ shows: 'question' }), () => simulatedAgy({ shows: 'question' })];
  /** @type {readonly { what: string, starts: () => SimulatedAgent, over: (agent: SimulatedAgent) => Composer, asked: readonly string[], typed: readonly string[], key?: string }[]} */
  const shown = [
    { what: 'Claude Code', starts: ofClaude, over: claudeIs('busy'), asked: one, typed: [`  ❯ 2. ${first}`, ...rest.map((row) => `       ${row}`), ' ↑ 4 more lines · +1 more option', '  enter to submit · ctrl+g to edit in VS Code · esc to', '  cancel'] },
    { what: 'Claude Code, their beginning out of view', starts: ofClaude, over: claudeIs('busy'), asked: one, typed: [...rest.map((row) => `       ${row}`), ' ↑ 5 more lines · +1 more option', '  enter to submit · esc to cancel'] },
    { what: 'Claude Code, among answers to tick', starts: ofClaude, over: claudeIs('busy'), asked: several, typed: [...rest.map((row) => `           ${row}`), '       Submit', ' ↑ 5 more lines · +1 more option · Option 2 selected', '  enter to confirm · esc to cancel'], key: 'up' },
    { what: 'Claude Code 2.1.296', starts: ofClaude, over: claudeIs('busy'), asked: one, typed: [...rest.map((row) => `     ${row}`), '────────', '  3. Chat about this', '', 'Enter to select · ↑/↓ to navigate · Esc to cancel'] },
    { what: 'Claude Code, a plan', starts: ofClaude, over: claudeIs('busy'), asked: plan, typed: ['▔▔▔▔▔▔▔▔', '   Ready to code?       ↓', '  ────────', '   Would you like to proceed?', '     1. Yes, manually approve edits', `   ❯ 2. ${first}`, `        ${rest[0]}`] },
    // the more rows they take, the fewer of the plan are in view: its blank lines go first, then its end
    ...[['   1. Rake the paths', '   2. Mind the frost', '   Water the beds'], ['   1. Rake the paths                     ↓'], ['                     ↓']].map((inView) => (
      { what: `Claude Code, a plan, ${inView.length} lines of it in view`, starts: ofClaude, over: claudeIs('busy'), asked: tallPlan, typed: ['▔▔▔▔▔▔▔▔', toCode ?? '', '', ...inView, '  ────────', '   Would you like to proceed?', '     1. Yes, manually approve edits', `   ❯ 2. ${first}`, ...rest.map((row) => `        ${row}`), '        shift+tab to approve with this feedback', '', '   esc to cancel'] }
    )),
    { what: 'Claude Code, a plan, all of them in view', starts: ofClaude, over: claudeIs('busy'), asked: plan, typed: ['  ────────', '   Would you like to proceed?', '     1. Yes, manually approve edits', `   ❯ 2. ${first}`, ...rest.map((row) => `        ${row}`), '        shift+tab to approve with'] },
    { what: 'agy', starts: ofAgy, over: agyIs('busy'), asked: agyAsks, typed: ['  Your answer:', ...rows.map((row) => `  ${row}`), '', '  enter Submit · esc Back', 'esc to cancel'] },
    { what: 'agy, their beginning out of view', starts: ofAgy, over: agyIs('busy'), asked: agyAsks, typed: [...rest.map((row) => `  ${row}`), '', '  enter Submit · esc Back', 'esc to cancel'] },
  ];
  const outcomes = await Promise.all(shown.map(async ({ what, starts, over, asked, typed }) => {
    const terminal = starts();
    const composer = over(showing(terminal, ({ sent }) => (sent === 0 ? asked : typed)));
    const line = (await askedIn(composer))?.options.find(({ takesWords }) => takesWords)?.label ?? 'none';
    return { what, outcome: await answering(line, words)(composer), sent: terminal.sent };
  }));

  assert.deepEqual(outcomes, shown.map(({ what, key = 'enter' }) => ({ what, outcome: { ok: true }, sent: [words, key] })));
});

// The question may be answered in the terminal right after the words, and the agent go on: back at its prompt box, or asking the next
// thing, which may have the same words among its answers, or be too tall for the screen with but the row under its cursor in view
test('The key that sends own words is not pressed once the question they answer is gone', async () => {
  const claudeRow = ['────────', '  Ask · Beds', '', '  Water them?', '    1. Yes, all of them', '  ❯ 2. Type something else', '', '  enter to submit · esc to cancel'];
  const planWith = (/** @type {string} */ step, /** @type {string} */ words) => ['▔▔▔▔▔▔▔▔', '   Ready to code?', `   ${step}`, '  ────────', '   Would you like to proceed?', '     1. Yes, manually approve edits', `   ❯ 2. ${words}`, '        shift+tab to approve with this feedback', '', '   esc to cancel'];
  const agyRow = ['Question', '────────', '', 'Question 1/1: Water them?', '', '  1. Yes', '> 2. Write-in...', '', '  Your answer:', '  ', '', '  enter Submit · esc Back', 'esc to cancel'];
  const codexRow = ['', '  Water them?', '', '  Type your answer', '', '  enter submit   ^] skip   shift+→ main prompt'];
  /** @type {readonly { agent: Agent, asked: readonly string[], words: string, next: readonly string[] }[]} */
  const gone = [
    { agent: 'Claude Code', asked: claudeRow, words: 'No, let them be until the evening', next: ['────────', '❯ No, let them be until the evening', '────────'] },
    { agent: 'Claude Code', asked: claudeRow, words: 'No', next: ['────────', ' Bash command', ' rm -rf garden', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' tab to amend · esc to cancel'] },
    { agent: 'Claude Code', asked: claudeRow, words: 'Yes', next: [' rm -rf garden', '╌╌╌╌╌╌╌╌', ' Do you want to proceed?', ' ❯ 1. Yes', ' ↑ 3 more lines', ' esc to cancel'] },
    // another plan, though someone typed the same there
    { agent: 'Claude Code', asked: planWith('1. Rake the paths', 'Tell Claude what to change'), words: 'Mind the frost', next: planWith('1. Water the beds', 'Mind the frost') },
    { agent: 'Claude Code', asked: claudeRow, words: 'No, let them be until the evening', next: [' Water the beds by the wall?', ' ❯ 1. Yes', '   2. No, let them be until the evening', ' ↑ 3 more lines', ' esc to cancel'] },
    { agent: 'agy', asked: agyRow, words: 'No', next: ['────────', 'Run command?', '  rm -rf garden', '', '> Yes', '  No', '', '  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command', 'esc to cancel'] },
    { agent: 'agy', asked: agyRow, words: 'No', next: ['  2. No', '', '  Your answer:', '  ', '', '  enter Submit · esc Back', 'esc to cancel'] },
    { agent: 'Codex', asked: codexRow, words: 'No', next: ['  Would you like to run the following command?', '', '  $ rm -rf garden', '', '› 1. Yes, proceed (y)', '  2. No, and tell Codex what to do differently (esc)', '', '  Press enter to confirm or esc to cancel'] },
  ];
  const outcomes = await Promise.all(gone.map(async ({ agent, asked, words, next }) => {
    const terminal = atWork[agent].starts();
    const composer = atWork[agent].over(showing(terminal, ({ sent }) => (sent === 0 ? asked : next)));
    const line = (await askedIn(composer))?.options.find(({ takesWords }) => takesWords)?.label ?? 'none';
    return { outcome: await answering(line, words)(composer), sent: terminal.sent };
  }));

  assert.deepEqual(outcomes, gone.map(({ words }) => ({ outcome: { ok: false, error: 'no-dialog' }, sent: [words] })));
});

// The digit of "Type something" opens a line for the words: Claude Code draws it first, and takes none before
test('Own words wait for the line they are typed on', async () => {
  const terminal = simulatedClaude({ shows: 'question' });
  let opened = Number.POSITIVE_INFINITY;
  const composer = claudeIs('busy')({ ...terminal, run: async (args) => {
    if (args.at(-1) === '3') opened = Date.now() + 100;
    return args[1] === 'send-text' && Date.now() < opened ? { ok: true, json: undefined, text: '' } : terminal.run(args);
  } });

  await answering('Type something', 'Purple')(composer);

  assert.deepEqual(terminal.sent, ['3', 'Purple', 'enter']);
});

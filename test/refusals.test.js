import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArchiveReply, parseBtwReply, parseClearInput, parseLiveState, parseOutcome, parseStopOutcome, parseTakeBack } from '../public/model/composer.js';
import { parseDialogReply } from '../public/model/dialog.js';
import { noPane, refusals } from '../public/model/refusals.js';
import { parseRewindReply } from '../public/model/rewind.js';
import { composerOver } from '../test-support/agents.js';

/**
 * @typedef {import('../public/model/refusals.js').TerminalCommand} TerminalCommand
 * @typedef {ReturnType<typeof composerOver>} Composer
 */

const session = '3f2c9a50-1111-4222-8333-944455556666';

/** What the page makes of the viewer's reply to each command. @type {Readonly<Record<TerminalCommand, (json: unknown) => unknown>>} */
const read = {
  send: parseOutcome,
  interrupt: parseStopOutcome,
  clearInput: parseClearInput,
  takeBackQueue: parseTakeBack,
  archiveSide: parseArchiveReply,
  btw: parseBtwReply,
  answer: parseDialogReply,
  rewind: parseRewindReply,
};

/** The ways each command is given to the server's composer. @type {Readonly<Record<TerminalCommand, readonly ((composer: Composer) => Promise<unknown>)[]>>} */
const given = {
  send: [(composer) => composer.send(session, 'Run the tests'), (composer) => composer.sendNow(session, '')],
  interrupt: [(composer) => composer.interrupt(session)],
  clearInput: [(composer) => composer.clearInput(session)],
  takeBackQueue: [(composer) => composer.takeBackQueue(session)],
  archiveSide: [(composer) => composer.archiveSide(session)],
  btw: [(composer) => composer.btw(session, 'Where is the limit set?'), (composer) => composer.resumeBtw(session, 'Where is the limit set?')],
  answer: [(composer) => composer.answer(session, { dialog: 'which-colour', pressed: { option: 0 }, words: '' }, async () => [])],
  rewind: [(composer) => composer.rewind(session, { stepsUp: 1, prompt: 'Run the tests', sentAt: undefined, action: 'conversation' })],
};

const commands = /** @type {readonly TerminalCommand[]} */ (Object.keys(refusals));

/** As it comes to the page. @param {unknown} reply @returns {unknown} */
const overTheWire = (reply) => JSON.parse(JSON.stringify(reply));

test('A session in no pane has every command refused, nothing asked of herdr, and the page is told what keeps the session from it', async () => {
  const places = [...noPane.alone.map((kind) => ({ kind })), ...noPane.withStatus.map((kind) => ({ kind, status: 'busy' }))];
  for (const place of places) {
    const composer = composerOver({ herdr: async (args) => assert.fail(`herdr was asked: ${args.join(' ')}`), find: async () => place });
    const { kind, ...status } = place;

    assert.deepEqual(parseLiveState(overTheWire(await composer.liveState(session))), { state: kind, ...status });
    for (const command of commands) {
      for (const give of given[command]) assert.deepEqual(read[command](overTheWire(await give(composer))), { ok: false, error: kind }, `${command}, ${kind}`);
    }
  }
});

test('The page takes each reason a command may be refused for, and none that is another command’s, or nobody’s', () => {
  const reasons = new Set([...Object.values(refusals).flat(), 'viewer-failed']);
  // no answer to a question reached the terminal then; and how far a rewind went is to be looked up there
  /** @type {Partial<Record<TerminalCommand, unknown>>} */
  const unexplained = { answer: { ok: false, error: 'send-failed' }, rewind: { ok: false, error: 'not-finished' } };
  for (const command of commands) {
    /** @type {readonly string[]} */
    const own = refusals[command];
    for (const error of reasons) {
      assert.deepEqual(read[command](overTheWire({ ok: false, error })), own.includes(error) ? { ok: false, error } : unexplained[command], `${command}, ${error}`);
    }
  }
});

test('What the viewer did not say is no reply to a command: no answer at all, or one of what stands in front of it', () => {
  for (const command of commands) {
    const none = command === 'answer' ? { ok: false, error: 'send-failed' } : undefined;
    assert.deepEqual([undefined, '<title>Sign in</title>', { error: 'offline' }].map(read[command]), [none, none, none], command);
  }
});

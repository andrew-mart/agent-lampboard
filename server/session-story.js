// @ts-check
// What a session is about, as far as a name for it needs that (naming.js): the title that its agent or its user gave it, and what
// its user wrote. Of a long one the first prompt and the latest are read, from the two ends of its transcript.
//
// A prompt counts only where its own record says that somebody wrote it. A program that drives an agent — claude -p, codex exec —
// has it write the program's prompts down as its user's, and most of the sessions on a computer may be of that kind: what is in
// them is not the viewer's to pass on.
import { interpretEntry } from '../public/model/entry.js';
import { isRecord, text } from '../public/model/narrow.js';
import { claudeBuiltIns } from './claude-builtins.js';
import { formats } from './formats.js';
import { openJoined } from './joined.js';
import { parseLine, tailsOf } from './tail.js';

/**
 * @typedef {{ id: string, text: string, at: number }} Prompt — at: when it was written, ms
 * @typedef {object} Story
 * @property {string | undefined} title — as the transcript tells it: Codex and agy keep theirs elsewhere
 * @property {readonly Prompt[]} prompts — in their order, some in the middle of a long session left out
 */

/** So much of a transcript's start is looked through for the first prompt. */
const headBytes = 256 * 1024;
/** So many prompts at least are looked for at its end. */
const latestPrompts = 5;

/**
 * @param {import('./joined.js').TranscriptFile} file
 * @returns {Promise<Story>}
 */
export async function readStory({ agent, parts }) {
  const joined = await openJoined(parts);
  try {
    const head = Buffer.alloc(Math.min(joined.size, headBytes));
    await joined.read(head, 0);
    const start = toldIn(agent, head.toString('utf8').split('\n'));
    if (joined.size <= headBytes) return storyOf(start);
    let end = start;
    for await (const lines of tailsOf(joined, 0)) {
      end = toldIn(agent, lines);
      if (end.prompts.length >= latestPrompts) break;
    }
    const [first] = start.prompts;
    const latest = end.prompts.filter(({ id }) => id !== first?.id);
    return storyOf({ titles: [...start.titles, ...end.titles], prompts: first === undefined ? latest : [first, ...latest] });
  } finally {
    await joined.close();
  }
}

/** @typedef {{ titles: readonly { title: string, custom: boolean }[], prompts: readonly Prompt[] }} ToldIn */

/** The title its user gave a session stands before those its agent makes up. @param {ToldIn} told @returns {Story} */
function storyOf({ titles, prompts }) {
  return { title: (titles.findLast(({ custom }) => custom) ?? titles.at(-1))?.title, prompts };
}

/**
 * @param {import('./sessions.js').Agent} agent
 * @param {readonly string[]} lines
 * @returns {ToldIn}
 */
function toldIn(agent, lines) {
  const reading = formats[agent].reading();
  const records = lines.flatMap((line) => reading.translate(parseLine(line)));
  return {
    titles: records.flatMap(interpretEntry).flatMap((event) => (event.kind === 'title' ? [event] : [])),
    prompts: records.filter(isBySomebody).flatMap(interpretEntry).flatMap(promptOf),
  };
}

/** Whether somebody wrote what a record has as the user's: not a program, nor the agent itself. @param {unknown} record */
function isBySomebody(record) {
  // a session of a kind that Claude Code names runs in the background
  if (!isRecord(record) || record.isSidechain === true || record.sessionKind !== undefined) return false;
  return text(record.entrypoint)?.startsWith('sdk') !== true && record.promptSource !== 'sdk' && record.promptSource !== 'system';
}

/** @param {import('../public/model/entry.js').DisplayEvent} event @returns {Prompt[]} */
function promptOf(event) {
  const isPrompt = event.kind === 'prompt' || (event.kind === 'command' && isSkill(event.text));
  return isPrompt && event.text.trim() !== '' ? [{ id: event.id, text: event.text.trim(), at: Date.parse(event.at) }] : [];
}

const builtIns = new Set(claudeBuiltIns.map(({ name }) => name));

/** Whether a command sets the agent to work: a skill, or a command of the user's own. The others are to Claude Code itself. @param {string} command */
function isSkill(command) {
  return command.startsWith('/') && !builtIns.has(command.split(/\s/, 1)[0] ?? '');
}

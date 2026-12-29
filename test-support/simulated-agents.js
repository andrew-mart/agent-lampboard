// @ts-check
// Claude Code, Codex and agy in a pane of herdr's, made up: each draws its screens as the agent does and takes the keys as
// it would — simply, but whole enough for every command the page has. One thing may go wrong on the way: herdr refuses
// something sent into the pane, or the agent asks something right after it.

/**
 * @typedef {import('../server/composer.js').HerdrReply} HerdrReply
 * @typedef {{ at: number, what: 'refused' | 'unanswered' | 'asked' | 'asked, drawn late' | 'asked before' | 'a plan before' }} Trouble — at:
 *   which of the things sent it comes with, the first one 1; refused: herdr does not take it; unanswered: it does, and the agent, but
 *   herdr's answer is lost on the way; asked: the agent takes it and at once asks whether to run a command; drawn late: a tenth of a
 *   second passes before its screen shows either; before: it asks first, and what was sent comes into the question; a plan before:
 *   Claude Code asks what to do with a plan, and words come onto the line for what to change in it
 */

/**
 * @typedef {object} SimulatedAgent
 * @property {(args: readonly string[]) => Promise<HerdrReply>} run — herdr's commands to its pane
 * @property {string[]} sent — all that was sent into the pane, in order: text typed or pasted, keys; ✗ — refused
 * @property {(command: string) => void} asks — asks whether to run a command, as trouble has it do
 * @property {() => boolean} isAsking — whether it waits for an answer to that
 * @property {() => string | undefined} answer — what was answered to that, the last one if it asked several; "moved" — nothing
 *   yet, but its cursor is no longer on the first answer
 * @property {() => string} box — the text in the agent's prompt box
 * @property {() => readonly string[]} queued — the prompts it took, at work, for later
 */

/** What a terminal sends for a key, where the viewer types that itself. */
const keysByBytes = new Map([
  ...Object.entries({ '\u001b[2~': 'insert', '\u001b[3~': 'delete', '\u001b[A': 'up', '\u001b[D': 'left', '\u001b[F': 'end', '\u001b[H': 'home' }),
  ...Object.entries({ '\u0003': 'ctrl+c', '\u0005': 'ctrl+e', '\u0015': 'ctrl+u', '\u001f': 'ctrl+/', '\u007f': 'backspace' }),
]);
/** Those of them that do nothing to the words in the box. */
const silentKeys = new Set(['insert', 'left', 'home', 'end', 'ctrl+e']);
/** A text pasted, within the marks that a terminal puts about one; a key; words. */
const partOfInput = /\u001b\[200~([^]*?)\u001b\[201~|\u001b\[(?:\d+~|[ADFH])|[\u0003\u0005\u0015\u001f\u007f]|[^\u001b\u0003\u0005\u0015\u001f\u007f]+/g;

/** @typedef {{ kind: 'typed' | 'pasted' | 'key', what: string }} Input — a part of what comes to an agent at once */

/**
 * What comes to an agent of a command to its pane: herdr passes a text on as it is, keys and marks in it.
 * @param {string | undefined} command
 * @param {readonly string[]} given
 * @returns {readonly Input[]}
 */
function inputsOf(command, given) {
  if (command === 'send-keys') return given.map((key) => ({ kind: 'key', what: key }));
  // herdr takes it in UTF-8: half an emoji is none
  const text = Buffer.from(given.join(' ')).toString();
  if (command === 'paste-text') return [{ kind: 'pasted', what: text }];
  return [...text.matchAll(partOfInput)].map(([whole, pasted]) => {
    const key = keysByBytes.get(whole);
    if (key !== undefined) return { kind: 'key', what: key };
    return pasted === undefined ? { kind: 'typed', what: whole } : { kind: 'pasted', what: pasted };
  });
}

/** What was sent, as a test reads it: the words, and the keys before them and behind them that do something. @param {readonly Input[]} inputs */
function toldOf(inputs) {
  const isWords = (/** @type {Input} */ { kind }) => kind !== 'key';
  const [first, last] = [inputs.findIndex(isWords), inputs.findLastIndex(isWords)];
  const keysAmong = (/** @type {readonly Input[]} */ some) => counted(some.map(({ what }) => what).filter((key) => !silentKeys.has(key)));
  if (first === -1) return counted(inputs.map(({ what }) => what));
  const words = inputs.slice(first, last + 1).filter(isWords).map(({ what }) => what).join('');
  return [keysAmong(inputs.slice(0, first)), words, keysAmong(inputs.slice(last + 1))].filter((part) => part !== '').join(' ');
}

/** A screen as herdr reads it in text: without its styles, nor the blanks at the end of a line. @param {string} screen */
const asText = (screen) => screen.replace(/\u001b\[[\d;]*m/g, '').replace(/ +$/gm, '');

const rule = '─'.repeat(50);

/** The answer that opens a line of one's own words, its digit too. */
const ownWords = 'Type something.';

/**
 * What an agent asks: the arrows go along its answers, Enter picks the one under the cursor, a digit its own, Esc leaves. With a
 * line for words of one's own what is typed goes there, the cursor with it — a digit, too, then.
 * @param {readonly string[]} lines — what it says over them
 * @param {readonly string[]} answers
 */
function createQuestion(lines, answers) {
  let cursor = 0;
  let own = '';
  const onOwnWords = () => answers[cursor] === ownWords;
  /** @type {string | undefined} */
  let picked;
  return {
    lines,
    /** Whether it has such a line. */
    takesWords: answers.includes(ownWords),
    /** @param {string} mark — how the agent marks the row under the cursor */
    rows: (mark) => answers.map((answer, at) => ({ answer: answer === ownWords && own !== '' ? own : answer, mark: at === cursor ? mark : ' ' })),
    isOpen: () => picked === undefined,
    answer: () => picked ?? (cursor === 0 ? undefined : 'moved'),
    /** @param {string} text */
    type(text) {
      if (!answers.includes(ownWords)) return;
      cursor = answers.indexOf(ownWords);
      own += text;
    },
    /** @param {string} key */
    press(key) {
      if (key === 'down') cursor = Math.min(answers.length - 1, cursor + 1);
      if (key === 'up') cursor = Math.max(0, cursor - 1);
      if (key === 'backspace') own = own.slice(0, -1);
      if (key === 'enter') picked = onOwnWords() ? own : answers[cursor];
      if (key === 'esc') picked = 'left with Esc';
      if (key === 'ctrl+c') picked = 'left with Ctrl+C';
      if (!/^\d$/.test(key)) return;
      if (onOwnWords()) own += key;
      else if (answers[Number(key) - 1] === ownWords) cursor = Number(key) - 1;
      else picked = answers[Number(key) - 1];
    },
  };
}

/** @typedef {ReturnType<typeof createQuestion>} Question */

/** Whether to run a command: the first answer is the one nobody gave. @param {string} command */
const commandQuestion = (command) => createQuestion([command, 'Do you want to run it?'], ['Yes', 'No']);
/** What to do with a plan of Claude's. */
const planQuestion = () => createQuestion(['Ready to code?', 'Would you like to proceed?'], ['Yes, and use auto mode', 'Yes, manually approve edits', ownWords]);

/**
 * The pane of an agent, as herdr reads it and types into it.
 * @param {object} agent - question: the one that came as trouble, while it is open
 * @param {(question: Question | undefined) => string} agent.screen
 * @param {(key: string, question: Question | undefined) => void} agent.press
 * @param {(text: string, question: Question | undefined, at: number) => void} agent.type - at: its place in what comes at once
 * @param {(text: string, question: Question | undefined, at: number) => void} agent.paste
 * @param {() => string} agent.box
 * @param {() => readonly string[]} agent.queued
 * @param {Trouble | undefined} trouble
 * @returns {SimulatedAgent}
 */
function paneWith({ screen, press, type, paste, box, queued }, trouble) {
  /** @type {string[]} */
  const sent = [];
  /** @type {Question | undefined} */
  let question;
  /** The screen as it was before what was sent last, and until when it stands. @type {{ text: string, until: number } | undefined} */
  let earlier;
  const open = () => (question?.isOpen() === true ? question : undefined);
  /** @param {string} told @param {() => void} take @returns {HerdrReply} */
  const take = (told, take) => {
    const comes = sent.length + 1 === trouble?.at ? trouble.what : undefined;
    sent.push(comes === 'refused' ? `✗ ${told}` : told);
    if (comes === 'refused') return { ok: false, error: 'refused', missing: false };
    if (comes === 'asked, drawn late') earlier = { text: screen(open()), until: Date.now() + 100 };
    if (comes === 'asked before') question = commandQuestion('npm test');
    if (comes === 'a plan before') question = planQuestion();
    take();
    if (comes === 'asked' || comes === 'asked, drawn late') question = commandQuestion('npm test');
    if (comes === 'unanswered') return { ok: false, error: 'herdr did not answer', missing: false, isLost: true };
    return { ok: true, json: { result: { type: 'ok' } }, text: '' };
  };
  return {
    sent,
    asks: (command) => void (question = commandQuestion(command)),
    isAsking: () => open() !== undefined,
    answer: () => question?.answer(),
    box,
    queued,
    async run(args) {
      const [, command, , ...rest] = args;
      if (command === 'read') {
        const shown = earlier !== undefined && Date.now() < earlier.until ? earlier.text : screen(open());
        return { ok: true, json: undefined, text: rest.at(-1) === 'text' ? asText(shown) : shown };
      }
      const inputs = inputsOf(command, rest);
      return take(toldOf(inputs), () => {
        for (const [at, { kind, what }] of inputs.entries()) {
          if (kind === 'key') press(what, open());
          else (kind === 'pasted' ? paste : type)(what, open(), at);
        }
      });
    },
  };
}

/**
 * @typedef {object} Looked — a look at the agent's screen
 * @property {number} look — which one, the first 1
 * @property {number} sent — how many things were sent into the pane before it
 * @property {boolean} isInView — it reads what is in view, which a pane scrolled up in herdr has other lines in; else the last
 *   lines
 */

/**
 * An agent with another screen in the place of its own at times: drawn late, out of view, or in a way the viewer does not know.
 * @param {SimulatedAgent} agent
 * @param {(looked: Looked) => readonly string[] | undefined} instead — the lines read; none: its own
 * @returns {SimulatedAgent}
 */
export function showing(agent, instead) {
  let look = 0;
  return {
    ...agent,
    async run(args) {
      const lines = args[1] === 'read' ? instead({ look: ++look, sent: agent.sent.length, isInView: args.includes('visible') }) : undefined;
      return lines === undefined ? agent.run(args) : { ok: true, json: undefined, text: lines.join('\n') };
    },
  };
}

/**
 * An agent that takes nothing more once so many things were sent to it: herdr has them all the same.
 * @param {SimulatedAgent} agent
 * @param {number} sent
 * @returns {SimulatedAgent}
 */
export function deafAfter(agent, sent) {
  let lost = 0;
  return {
    ...agent,
    async run(args) {
      if (args[1] === 'read' || agent.sent.length < sent) return agent.run(args);
      if (++lost > 50) throw new Error('sent to for good, though it takes nothing');
      return { ok: true, json: undefined, text: '' };
    },
  };
}

/**
 * An agent whose user has given a key something else to do: nothing that shows.
 * @param {SimulatedAgent} agent
 * @param {string} key
 * @returns {SimulatedAgent}
 */
export function withoutKey(agent, key) {
  const [bytes] = [...keysByBytes].find(([, name]) => name === key) ?? [];
  const without = (/** @type {readonly string[]} */ args) => (bytes === undefined ? args : args.map((part) => part.replaceAll(bytes, '')));
  return { ...agent, run: async (args) => (args.includes(key) ? { ok: true, json: undefined, text: '' } : agent.run(without(args))) };
}

/** Ctrl+J and Ctrl+/ as Windows Terminal hands them on, down and up, in win32-input-mode; and the bytes that they are elsewhere. */
const recordsOfKeys = /** @type {const} */ ([
  ['\u001b[74;36;10;1;8;1_\u001b[74;36;10;0;8;1_', '\n'],
  ['\u001b[191;53;47;1;8;1_\u001b[191;53;47;0;8;1_', '\u001f'],
]);

/**
 * Codex in a terminal of Windows'. Those two keys reach it by such records alone, not as herdr sends keys. Nothing comes of a line break that
 * is pasted alone: a paste comes as the keys that it is made of, and that is none of Codex's.
 * @param {SimulatedAgent} agent
 * @returns {SimulatedAgent}
 */
export function onWindows(agent) {
  return {
    ...agent,
    async run(args) {
      const [subject = '', command = '', pane = '', ...given] = args;
      if (command === 'send-keys') {
        const comeThrough = given.filter((key) => key !== 'ctrl+j' && key !== 'ctrl+/');
        return comeThrough.length === 0 ? { ok: true, json: undefined, text: '' } : agent.run([subject, command, pane, ...comeThrough]);
      }
      if (command !== 'send-text') return agent.run(args);
      const typed = given.join(' ').replaceAll('\u001b[200~\n\u001b[201~', '');
      return agent.run([subject, command, pane, recordsOfKeys.reduce((bytes, [record, elsewhere]) => bytes.replaceAll(record, elsewhere), typed)]);
    },
  };
}

/**
 * An agent in whose terminal something is done right after so many things were sent to it; none: after the first look.
 * @param {SimulatedAgent} agent
 * @param {number} sent
 * @param {() => void} done
 * @returns {SimulatedAgent}
 */
export function meanwhile(agent, sent, done) {
  let isDone = false;
  return {
    ...agent,
    async run(args) {
      const reply = await agent.run(args);
      if (!isDone && agent.sent.length === sent) {
        isDone = true;
        done();
      }
      return reply;
    },
  };
}

/**
 * An agent in whose terminal something is done right before what the viewer sends there: after its last look.
 * @param {SimulatedAgent} agent
 * @param {string} sent — a key, or a part of a text; the first of them
 * @param {() => unknown} done
 * @param {number} [nth] - the second one, say
 * @returns {SimulatedAgent}
 */
export function rightBefore(agent, sent, done, nth = 1) {
  let count = 0;
  return {
    ...agent,
    async run(args) {
      if (has(args, sent) && ++count === nth) await done();
      return agent.run(args);
    },
  };
}

/**
 * The same right after the first of them, before the next look.
 * @param {SimulatedAgent} agent
 * @param {string} sent
 * @param {() => unknown} done
 * @returns {SimulatedAgent}
 */
export function rightAfter(agent, sent, done) {
  let isDone = false;
  return {
    ...agent,
    async run(args) {
      const reply = await agent.run(args);
      if (isDone || !has(args, sent)) return reply;
      isDone = true;
      await done();
      return reply;
    },
  };
}

/** Whether a command to the pane sends this key, or this part of a text. @param {readonly string[]} args @param {string} sent */
const has = ([, command, , ...given], sent) => command !== 'read' && inputsOf(command, given).some(({ kind, what }) => (kind === 'key' ? what === sent : what.includes(sent)));

/**
 * An agent that takes Enter for none the first time: herdr has it, and nothing comes of it.
 * @param {SimulatedAgent} agent
 * @param {() => void} [lost] - called then
 * @returns {SimulatedAgent}
 */
export function losingItsFirstEnter(agent, lost = () => undefined) {
  let isLost = false;
  return {
    ...agent,
    async run(args) {
      if (isLost || !args.includes('enter')) return agent.run(args);
      isLost = true;
      lost();
      return { ok: true, json: undefined, text: '' };
    },
  };
}

/** For how long the screen of such an agent is not as it should be, ms. */
const drawnAfter = { late: 2000, 'in parts': 80 };

/**
 * An agent that draws nothing of what came to it for two seconds, being at something else; or that draws it in two goes: a look right after
 * several keys that came at once shows the screen as it was before the last of them.
 * @param {SimulatedAgent} agent
 * @param {'late' | 'in parts'} drawing
 * @returns {SimulatedAgent}
 */
export function slowToDraw(agent, drawing) {
  /** @type {{ until: number, text: string } | undefined} */
  let earlier;
  const screen = async () => {
    const read = await agent.run(['pane', 'read', 'w1:p1', '--source', 'visible', '--format', 'ansi']);
    return read.ok ? read.text : '';
  };
  return {
    ...agent,
    async run(args) {
      const [subject = '', command = '', pane = '', ...given] = args;
      const isLate = earlier !== undefined && Date.now() < earlier.until;
      if (command === 'read' && isLate) return { ok: true, json: undefined, text: args.at(-1) === 'text' ? asText(earlier?.text ?? '') : (earlier?.text ?? '') };
      if (command === 'read') return agent.run(args);
      const parts = command === 'send-text' ? (given.join(' ').match(partOfInput) ?? []) : given;
      const first = drawing === 'in parts' ? parts.length - 1 : 0;
      const send = (/** @type {readonly string[]} */ some) => agent.run([subject, command, pane, ...(command === 'send-text' ? [some.join('')] : some)]);
      if (first > 0) await send(parts.slice(0, first));
      earlier = { until: Date.now() + drawnAfter[drawing], text: isLate && first === 0 ? (earlier?.text ?? '') : await screen() };
      return send(parts.slice(first));
    },
  };
}

/**
 * Keys as the tests write them: "down×4 up".
 * @param {readonly string[]} keys
 */
function counted(keys) {
  /** @type {{ key: string, times: number }[]} */
  const runs = [];
  for (const key of keys) {
    const last = runs.at(-1);
    if (last?.key === key) last.times++;
    else runs.push({ key, times: 1 });
  }
  return runs.map(({ key, times }) => (times === 1 ? key : `${key}×${times}`)).join(' ');
}

/**
 * Lines of a box, the first one opened by the agent's mark.
 * @param {string} mark
 * @param {string} text
 */
const boxLines = (mark, text) => text.split('\n').map((line, at) => `${at === 0 ? mark : ' '} ${line}`.trimEnd());

/** How many lines of a draft a box of Claude Code's, or Codex's, has in view on a small screen: the last ones. */
const linesInView = 7;
/** The columns of Codex's box, and those that a line has there, behind its mark and before the edge. */
const widthOfCodex = 40;
const lineOfCodex = widthOfCodex - 3;
/** Those that a line has in Claude Code's box, behind its mark. */
const lineOfClaude = rule.length - 2;
/**
 * The rows that a box makes of a line: one with no room for all of it goes on in the next, from a blank on, or from the edge where it has none.
 * @param {string} line
 * @param {number} width
 */
const wrapped = (line, width) => line.match(new RegExp(`.{1,${width}}(?:\\s|$)|.{${width}}`, 'gu'))?.map((row) => row.trimEnd()) ?? [''];
/** Those of a text in Codex's box: a line that fills the last of its rows has one more, for the cursor behind it. @param {string} text */
const inCodexBox = (text) => text.split('\n').flatMap((line) => {
  const rows = wrapped(line, lineOfCodex);
  return rows.at(-1)?.length === lineOfCodex ? [...rows, ''] : rows;
});
/** The rows of a terminal that Claude Code draws on without the alternate screen. */
const terminalRows = 20;
/** The lines of a draft that its box has in view in a low terminal. */
const linesInLowView = 3;
/** What Claude Code takes for words of its user's: so many characters with no key among them, and of a paste so many lines. */
const wordsAtMost = { characters: 800, pastedLines: 3 };

/** The mark that stands in its box for a longer text. @param {string} text @param {number} number - of the pastes, the first 1 */
function markOf(text, number) {
  const breaks = text.split('\n').length - 1;
  const more = breaks === 1 ? ' +1 line' : ` +${breaks} lines`;
  return `[Pasted text #${number}${breaks === 0 ? '' : more}]`;
}
/** Of a text this long that is put back into its box it shows the beginning and the end alone, and a mark for the rest. */
const shownWhole = { atMost: 10_000, atEachEnd: 500 };
/** A mark at the end of the box, one that somebody typed too. */
const lastMark = /\[(?:(?:Image|Pasted text) #\d+(?: \+\d+ lines?)?|\.\.\.Truncated text #\d+ \+\d+ lines\.\.\.)\]$/;
/** The box without what a Backspace takes: a mark, or a letter with its accents, or an emoji of several characters. @param {string} text */
const withoutLast = (text) => {
  const last = lastMark.exec(text)?.[0] ?? [...new Intl.Segmenter().segment(text.slice(-50))].at(-1)?.segment ?? '';
  return text.slice(0, text.length - last.length);
};

/** What nobody sees. Claude Code's box holds it, as a Backspace each tells, but shows none of it, and the model is given none. */
const unseen = /[\u0080-\u009f\u00ad\u034f\u200b\u2060-\u2064\u3164\ufeff]/g;
/** So does what turns the direction of the writing, and in the place of some of it the box shows a mark. */
const turning = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const markedTurning = /[\u202a-\u202e\u2066-\u2069]/g;
/**
 * How many characters the key that sends takes out of the box, for its user to look at what is left. Nothing is sent then.
 * @param {string} box
 */
const takenOutOf = (box) => (box.match(turning)?.length ?? 0) + (box.startsWith('/') ? (box.match(unseen)?.length ?? 0) : 0);

/** What the model reads in place of the mark. @param {string} text */
const asPasted = (text) => `\n\n<pasted_content id="0cf2">\n${text}\n</pasted_content id="0cf2">\n`;
const pastedPart = /\n*<pasted_content id="0cf2">\n([^]*?)\n<\/pasted_content id="0cf2">\n?/g;
/** A prompt as it is given to the model, and put back: a tag that its words speak of has a \, for it not to be taken for one of these. @param {string} text */
const spokenOf = (text) => text.replace(/<(?=\/?pasted_content\b)/g, '<\\');

/** Whether a text typed while Claude Code asks something goes to its box: it begins with two words. Else its lines are keys. */
const isForItsBox = /^[^\S\n]*\S+[^\S\n]+\S/;

/**
 * Claude Code's box between its rules, over its footer: of a draft with more lines the last ones, the rule over them telling
 * how many are out of view, none of them marked; a shell command with its ! in the mark's place, on the first line in view of a
 * tall one. A letter and an accent of its own show as the one letter they make, and what nobody sees is left out. The rule over it
 * ends in the session's name, if it was given one.
 * @param {string} text
 * @param {string | undefined} name
 * @param {number} most - the lines it has room for
 */
function claudeBox(text, name, most) {
  const forTheShell = text.startsWith('!');
  const shown = (forTheShell ? text.slice(1) : text).replace(markedTurning, '\ufffd').replace(turning, '').replace(unseen, '');
  const lines = shown.normalize('NFC').split('\n').flatMap((line) => wrapped(line, lineOfClaude));
  const out = Math.max(0, lines.length - most);
  const [first = '', ...rest] = lines.slice(out);
  const mark = out > 0 ? ' ' : '❯';
  // whatever stands in it, a rule is as wide as the box
  const top = name === undefined ? rule : ` ${name} ─`.padStart(rule.length, '─');
  return [
    out > 0 ? `─── ↑ ${out} more `.padEnd(rule.length, '─') : top,
    `${forTheShell ? '!' : mark} ${first}`.trimEnd(),
    ...rest.map((line) => `  ${line}`),
    rule,
    forTheShell ? '  ! for shell mode' : '  ⏵⏵ auto mode on',
  ];
}

/** How the rewind's confirmation shows a message: three rows of it at most. @param {string} message */
function beginning(message) {
  const lines = message.split('\n');
  return lines.length > 3 ? [...lines.slice(0, 2), `${lines[2]}…`] : lines;
}

/**
 * Claude Code at work, a message waiting to be rewound to. What it asks stands in its box's place.
 * @param {object} [start]
 * @param {string} [start.box]
 * @param {string} [start.behind] - the rest of what is in the box, behind the cursor: nothing, unless told
 * @param {readonly string[]} [start.queue]
 * @param {string} [start.name] - the session's, as /rename gives it one
 * @param {boolean} [start.isOnOwnScreen] - it draws on the terminal's own screen, not on the alternate one: a draft whole, and all but
 *   the last lines of a tall one are scrolled away
 * @param {number} [start.roomFor] - its box has room for so many lines: for seven, unless told
 * @param {number} [start.rowsOfBox] - a low terminal ends so many rows under the rule over its box, on the alternate screen: with 11 rows
 *   or 10 there are three, with 9 or 8 two, and one with 7 or 6
 * @param {'box' | 'question' | 'models' | 'panel' | 'confirmation' | 'transcript' | 'help'} [start.shows] - question: of its
 *   own, answered by the page: with a draft in the box it waits till that is gone; models: /model's picker; panel: a side question's;
 *   confirmation: /rewind's of the message; transcript: Ctrl+O's view of the conversation, which q closes, whatever it is typed in;
 *   help: /help's
 * @param {boolean} [start.isHelpOpen] - its shortcuts, under the box, till an Esc closes them
 * @param {string} [start.stopped] - the prompt it puts back into its box, an empty one, when it is stopped
 * @param {string} [start.message] - the one waiting to be rewound to
 * @param {string} [start.pasted] - the end of that one, or of the one stopped, that was pasted: the mark of a paste comes back for it
 * @param {number} [start.action] - where the cursor is among the actions of the confirmation; the second takes what is typed
 * @param {string} [start.stash] - a draft that its user put by with Ctrl+S: nothing, unless told
 * @param {string} [start.stashKey] - the key that does it: Ctrl+S, unless its user has another one
 * @param {boolean} [start.tellsOfStash] - its screen says that there is one: it does, unless told
 * @param {Trouble} [start.trouble]
 */
export function simulatedClaude({ box: draft = '', behind = '', queue: waiting = [], name, isOnOwnScreen = false, roomFor = linesInView, rowsOfBox, shows = 'box', isHelpOpen = false, stopped, message = 'Add a price filter', pasted = '', action = 0, stash: putBy, stashKey = 'ctrl+s', tellsOfStash = true, trouble } = {}) {
  const models = ['Sonnet', 'Opus'];
  const own = createQuestion(['Which colour do you prefer?'], ['Red', 'Green', ownWords]);
  let box = draft;
  let rest = behind;
  const whole = () => box + rest;
  /** The pastes whose marks stand in its box, by the mark. @type {Map<string, string>} */
  const pastes = new Map();
  /** What the model is given of the box. */
  const prompt = () => {
    const words = spokenOf(box.replace(unseen, '').normalize('NFC'));
    return pastes.size === 0 ? words : [...pastes].reduce((text, [mark, pasted]) => text.replace(mark, () => asPasted(pasted)), words).trim();
  };
  /** The mark of a paste in the place of it. @param {string} text */
  const marked = (text) => {
    const mark = markOf(text, pastes.size + 1);
    pastes.set(mark, text);
    return mark;
  };
  /** What comes at once goes into the box: as words, or as the mark of a paste. @param {string} text @param {{ isPasted: boolean }} how */
  const putInBox = (text, { isPasted }) => {
    const isLong = text.length > wordsAtMost.characters || (isPasted && text.split('\n').length > wordsAtMost.pastedLines);
    box += isLong ? marked(text) : text.replaceAll('\t', isPasted ? '    ' : '');
  };
  /** The words back in the box, of many the first and the last. @param {string} words */
  const shortened = (words) => {
    if (words.length <= shownWhole.atMost) return words;
    const [first, last] = [words.slice(0, shownWhole.atEachEnd), words.slice(-shownWhole.atEachEnd)];
    const middle = words.slice(first.length, -last.length);
    const mark = `[...Truncated text #${pastes.size + 1} +${middle.split('\n').length - 1} lines...]`;
    pastes.set(mark, middle);
    return `${first}${mark}${last}`;
  };
  /** A prompt back in the box. @param {string} prompt */
  const putBack = (prompt) => {
    box = shortened(spokenOf(prompt.slice(0, prompt.length - pasted.length)));
    putInBox(pasted, { isPasted: true });
  };
  let queue = [...waiting];
  /** The messages out of its queue into the box: commands for the shell stay there while there are others, and come back as one. */
  const takeQueueBack = () => {
    const commands = queue.filter((one) => one.startsWith('!'));
    const words = queue.filter((one) => !one.startsWith('!')).map((one) => one.replace(pastedPart, (_, pasted) => marked(pasted)));
    box = shortened(words.length > 0 ? words.join('\n') : commands.map((one, at) => (at === 0 ? one : one.slice(1))).join('\n'));
    queue = words.length > 0 ? commands : [];
  };
  let back = stopped;
  /** The draft put by, with what of it was behind the cursor. It has room for one. */
  let stash = putBy === undefined ? undefined : { box: putBy, rest: '' };
  /** Ctrl+X is the first of two keys. */
  let isChord = false;
  /** Into the stash with the draft, or out of it into the empty box. A ! with no words behind it is no draft. */
  const pressStash = () => {
    if (whole().trim() !== '' && whole() !== '!') [stash, box, rest] = [{ box, rest }, '', ''];
    else if (whole() === '' && stash !== undefined) [box, rest, stash] = [stash.box, stash.rest, undefined];
  };
  /**
   * What was put by comes back by itself once something was sent or a command is over, the cursor at its end — but for a command. It is
   * lost if the command puts something into the box itself.
   */
  const unstash = () => {
    if (stash === undefined || /^[!/]/.test(stash.box)) return;
    [box, rest, stash] = [stash.box + stash.rest, '', undefined];
  };
  let shortcuts = isHelpOpen;
  /** @type {'box' | 'question' | 'models' | 'panel' | 'messages' | 'confirmation' | 'transcript' | 'help'} */
  let view = shows;
  /** Where the cursor is in a list: the models, or the messages from "(current)" up. */
  let cursor = 0;
  let chosen = action;
  let aside = '';
  /** Whether what stands in the place of its box was opened by a command: what was put by comes back once that is over. */
  let isOfCommand = false;
  /** When Esc was pressed in its box last: soon after, it says that another one empties it. */
  let escapedAt = -Infinity;
  const isToBeCleared = () => whole() !== '' && Date.now() - escapedAt < 800;
  /** The words that an Esc closed the list for, which stood over its box for them. */
  let closedFor = '';
  /** What a command alone in its box may go on as, or a file named last there: the list takes an Esc for itself. */
  const list = () => {
    if (whole() === closedFor) return [];
    if (/^\/\S*$/.test(whole())) return ['  ❯ /compact        Free up context', '    /model          Choose a model'];
    return /(?:^|\s)@\S+$/.test(whole()) ? ['    + garden.md'] : [];
  };
  /** How many characters it took out of the box, for its user to look at what is left. */
  let removed = 0;
  /** Its box under a question, words having come for it: it has the keys till it is empty. */
  let underQuestion = false;
  /** Where the words go that come at once: its box, or — line by line, as keys — the question. The first of them tell. */
  let isForBox = true;

  /** @param {Question} question */
  const asking = (question) => ['● Working on it', rule, ...question.lines, ...question.rows('❯').map(({ answer, mark }, at) => `${mark} ${at + 1}. ${answer}`), '', 'Enter to select · ↑/↓ to navigate · Esc to cancel'];
  /**
   * What it asks about a plan. A low terminal has the answer under the cursor in view alone, words on its line in as many rows as they
   * take, and its keys if there is room for them.
   * @param {Question} question
   */
  const askingOfPlan = ({ lines: [ready = '', proceed = ''], rows }) => {
    const over = ['● Here is my plan.', '▔'.repeat(40), `   ${ready}`, `  ${'─'.repeat(36)}`, `   ${proceed}`];
    const answers = rows('❯').map(({ answer, mark }, at) => `   ${mark} ${at + 1}. ${answer.replaceAll('\n', '\n        ')}`);
    const keys = ['', '   ctrl+g to edit in VS Code · esc to cancel'];
    if (rowsOfBox === undefined) return [...over, ...answers, ...keys];
    const chosen = answers.find((row) => row.includes('❯')) ?? '';
    return [...over, ...[...chosen.split('\n'), ...keys].slice(0, rowsOfBox === linesInLowView ? 5 : rowsOfBox + 1)];
  };
  /** @param {string} text */
  const boxWith = (text) => claudeBox(text, name, isOnOwnScreen ? Infinity : rowsOfBox === undefined ? roomFor : linesInLowView);
  /** What of its lines the terminal shows. @param {readonly string[]} lines */
  const inView = (lines) => {
    const end = rowsOfBox === undefined ? undefined : lines.findIndex((line) => line.startsWith('─')) + 1 + rowsOfBox;
    return lines.slice(isOnOwnScreen ? -terminalRows : 0, end).join('\n');
  };
  const listed = ['  ! for shell mode        esc twice to clear input', '  / for commands          shift+tab to cycle modes'];
  /**
   * At its right edge it tells of the draft put by: over the box or, on the terminal's own screen, under it. A list stands in the place
   * of that.
   * @param {readonly string[]} lines
   */
  const withNotice = (lines) => {
    if (list().length > 0) return isOnOwnScreen ? [...lines.slice(0, -1), ...list()] : [...list(), ...lines];
    if (stash === undefined || !tellsOfStash) return lines;
    const notice = '\u001b[2mdraft stashed\u001b[22m';
    const toTheEdge = rule.length - 'draft stashed'.length - 2;
    return isOnOwnScreen ? [...lines.slice(0, -1), `${(lines.at(-1) ?? '').padEnd(toTheEdge)}${notice}`] : [`${' '.repeat(toTheEdge)}${notice}`, ...lines];
  };
  /** When the box was empty again under its question, which takes keys a moment later: whoever typed there may have more to type. */
  let emptiedAt = -Infinity;
  const isQuestionWaiting = () => view === 'question' && (whole() !== '' || Date.now() - emptiedAt < 700);
  const boxShown = () => {
    if (whole() === '' && queue.length > 0) return withNotice([rule, '❯ \u001b[7mP\u001b[27m\u001b[2mress up to edit queued messages\u001b[22m', rule, '  ⏵⏵ auto mode on']);
    const drawn = [
      ...(isToBeCleared() ? ['  esc again to clear'] : []),
      ...(removed > 0 ? [`  Removed ${removed} invisible characters · review your prompt · enter to send`] : []),
      ...boxWith(whole()),
    ];
    const footed = shortcuts ? [...drawn.slice(0, -1), ...listed] : drawn;
    return withNotice(footed);
  };
  const screens = {
    box: () => ['● Working on it', ...boxShown()],
    help: () => ['● Working on it', '▔'.repeat(40), '  Help  General   Commands   Custom commands', '', '  Shortcuts', ...listed, '', '  ←/→ to switch · esc to close'],
    transcript: () => ['❯ fix the flaky test', '', '● Fixed.', '', rule, '  working · Showing detailed transcript · ctrl+o to toggle · ? for shortcuts'],
    question: () => {
      if (!isQuestionWaiting()) return asking(own);
      const waiting = asking(own).slice(0, -1).map((line) => line.replace('❯', ' '));
      return [...waiting, whole() === '' ? '  You can answer in a moment' : '  Send or clear your message to answer · ctrl+s to stash', '', ...boxShown()];
    },
    models: () => ['Select model', ...models.map((model, at) => `${at === cursor ? '❯' : ' '} ${at + 1}. ${model}`), '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel'],
    // without an edge it stands over the box, which takes no key then
    panel: () => (isOnOwnScreen
      ? ['● Working on it', '', `  /btw ${aside}`, '', '    It is in src/config.ts.', '', '  c to copy · f to fork · esc to close', '', ...boxWith('')]
      : ['● Working on it', '▔'.repeat(20), `    /btw ${aside}`, '      It is in src/config.ts.', '    ↑/↓ to scroll · c to copy · f to fork · Esc to close']),
    messages: () => ['▔'.repeat(40), '  Rewind', '', '  Restore the code and/or conversation to the point before…', '', `  ${cursor === 1 ? '❯' : ' '} ${message.split('\n')[0]}`, '', `  ${cursor === 0 ? '❯' : ' '} (current)`, '', '  Enter to continue · Esc to cancel'],
    confirmation: () => [
      '▔'.repeat(40),
      '  Rewind',
      '',
      '  Restore to the point before you sent this message:',
      '',
      ...beginning(message).map((row) => `  │ ${row}`),
      '  │ (3m ago)',
      '',
      ...['Restore conversation', `Summarize from here${chosen === 1 ? ': add context (optional)' : ''}`, 'Never mind'].map((one, at) => `  ${at === chosen ? '❯' : ' '} ${at + 1}. ${one}`),
    ],
  };
  const presses = {
    /** @param {string} key */
    box(key) {
      if (key === 'insert') return;
      const isNow = isChord && key === 'ctrl+s';
      isChord = key === 'ctrl+x';
      if (isChord) return;
      if (key === stashKey && !isNow) return pressStash();
      if (key === 'ctrl+s' && !isNow) return;
      if (key === 'delete') rest = rest.slice(1);
      else if (key !== 'backspace') [box, rest] = [whole(), ''];
      // a \ right before Enter makes a line break of it
      if (key === 'enter' && box.endsWith('\\')) {
        box = `${box.slice(0, -1)}\n`;
        return;
      }
      removed = key === 'enter' || key === 'ctrl+s' ? takenOutOf(box) : 0;
      if (removed > 0) {
        box = box.replace(turning, '').replace(unseen, '');
        return;
      }
      const isSent = (key === 'enter' || key === 'ctrl+s') && box !== '';
      if (key === 'enter' && box === '/model') view = 'models';
      else if (key === 'enter' && box === '/rewind') view = 'messages';
      else if (key === 'enter' && box.startsWith('/btw ')) [aside, view] = [box.slice('/btw '.length), 'panel'];
      else if (key === 'enter' && box !== '') queue.push(prompt());
      if (key === 'enter' || key === 'ctrl+s') box = '';
      if (key === 'ctrl+s') queue = [];
      isOfCommand = view !== 'box' && view !== 'question';
      if (isSent && !isOfCommand) unstash();
      if (key === 'up' && box === '') takeQueueBack();
      if (key === 'backspace') box = withoutLast(box);
      if (key !== 'esc') return;
      if (shortcuts || list().length > 0) {
        [shortcuts, closedFor] = [false, whole()];
        return;
      }
      // Esc stops the turn and gives the prompt back; twice, it empties the box
      if (back !== undefined) {
        // a draft of someone's stays as it is
        if (whole() === '') putBack(back);
        back = undefined;
      }
      else if (isToBeCleared()) [box, escapedAt] = ['', -Infinity];
      // twice in the empty box it opens the messages to rewind to, as /rewind does
      else if (whole() === '' && Date.now() - escapedAt < 800) [view, cursor, isOfCommand, escapedAt] = ['messages', 0, false, -Infinity];
      else escapedAt = Date.now();
    },
    /** @param {string} key */
    question(key) {
      own.press(key);
      if (!own.isOpen()) view = 'box';
    },
    /** @param {string} key */
    models(key) {
      if (key === 'down') cursor = 1;
      if (key === 'up') cursor = 0;
      if (key === 's' || key === 'enter' || key === 'esc') view = 'box';
    },
    /** @param {string} key */
    panel(key) {
      if (key === 'esc') view = 'box';
    },
    /** @param {string} key */
    messages(key) {
      if (key === 'down') cursor = 0;
      if (key === 'up') cursor = 1;
      if (key === 'enter') view = cursor === 1 ? 'confirmation' : 'box';
      if (key === 'esc') view = 'box';
    },
    /** @param {string} key */
    help(key) {
      if (key === 'esc') view = 'box';
    },
    /** @param {string} key */
    transcript(key) {
      if (key === 'ctrl+o' || key === 'esc') view = 'box';
    },
    /** @param {string} key */
    confirmation(key) {
      if ((key === '1' && chosen !== 1) || (key === 'enter' && chosen === 0)) {
        view = 'box';
        putBack(message);
      }
      if (key === 'up') chosen -= 1;
      if (key === 'down') chosen += 1;
      if (key === 'esc') view = 'messages';
    },
  };
  /** @param {string} key */
  const pressIn = (key) => {
    const over = isQuestionWaiting() ? 'box' : view;
    presses[over](key);
    if (over === 'box' && whole() === '') emptiedAt = Date.now();
    if (over === 'box' || view !== 'box' || !isOfCommand) return;
    // a message that the command put back takes the place of what was put by
    const putBackByIt = box;
    unstash();
    if (putBackByIt !== '') [box, rest] = [putBackByIt, ''];
  };
  /** @param {string} text @param {{ isPasted: boolean }} how */
  const putInto = (text, how) => {
    // the letters are keys of the panel's: f forks the conversation
    if (view === 'panel') return;
    if (view === 'question' && !isQuestionWaiting()) own.type(text);
    else if (view !== 'transcript') putInBox(text, how);
    else if (text.includes('q')) [box, view] = [text.slice(text.indexOf('q') + 1), 'box'];
  };
  /** @param {string} text @param {{ isPasted: boolean }} how */
  const putUnder = (text, how) => {
    underQuestion = true;
    putInto(text, how);
  };
  return paneWith(
    {
      screen(question) {
        if (question === undefined) return inView(screens[view]());
        if (question.takesWords) return askingOfPlan(question).join('\n');
        return inView([...asking(question), ...(underQuestion ? boxWith(box) : [])]);
      },
      press(key, question) {
        if (question === undefined || underQuestion) pressIn(key);
        else question.press(key);
        if (whole() === '') underQuestion = false;
      },
      type(text, question, at) {
        if (at === 0) isForBox = underQuestion || isForItsBox.test(text);
        if (question === undefined) putInto(text, { isPasted: false });
        else if (question.takesWords) question.type(text);
        else if (isForBox) putUnder(text, { isPasted: false });
        else for (const key of text.split('\n').map((line) => line.trim()).filter((line) => [...line].length === 1)) question.press(key);
      },
      paste(text, question, at) {
        if (at === 0) isForBox = true;
        (question === undefined ? putInto : putUnder)(text, { isPasted: true });
      },
      box: whole,
      queued: () => queue,
    },
    trouble,
  );
}

/**
 * agy at work, a message waiting to be rewound to. What it asks stands in its box's place.
 * @param {object} [start]
 * @param {string} [start.box]
 * @param {string} [start.behind] - the rest of what is in the box, behind the cursor: nothing, unless told
 * @param {readonly string[]} [start.queue]
 * @param {'box' | 'question'} [start.shows] - question: of its own, answered by the page
 * @param {string} [start.aside] - a side question answered, its answer open over the box
 * @param {Trouble} [start.trouble]
 */
export function simulatedAgy({ box: draft = '', behind = '', queue: waiting = [], shows = 'box', aside: asked, trouble } = {}) {
  const message = 'Add a price filter';
  const own = createQuestion(['Which page?'], ['Catalogue', 'Checkout']);
  let box = draft;
  let rest = behind;
  const whole = () => box + rest;
  let queue = [...waiting];
  /** @type {'box' | 'question' | 'messages'} */
  let view = shows;
  let cursor = 0;
  let aside = asked;

  const top = ['      Antigravity CLI 1.5.4', '', '⢿  Generating...'];
  /** @param {Question} question */
  const asking = (question) => [...top, rule, ...question.lines, '', ...question.rows('>').map(({ answer, mark }) => `${mark} ${answer}`), '', '  ↑/↓ Navigate · tab Amend · ctrl+g edit/expand command', 'esc to cancel'];
  const messages = () => ['Rewind Conversation', '', `${cursor === 1 ? '>' : ' '} ${message}`, `${cursor === 0 ? '>' : ' '} (current)`, 'Keyboard: ↑/↓ Navigate  enter Select  esc Cancel'];
  const screen = () => [
    ...top,
    ...queue.map((text, at) => `▸ ${text}${at === queue.length - 1 ? ' (alt+m to send immediately)' : ''}`),
    ...(aside === undefined ? [] : [` ┃ /btw ${aside}`, ' ┃', ' ┃   Yes, it is.', ' ┃ Enter/Esc to dismiss']),
    rule,
    ...boxLines('>', whole()),
    rule,
    ...(view === 'messages' ? messages() : [queue.length > 0 ? '  Press up to edit queued messages' : '? for shortcuts']),
  ];
  /** @param {string} key */
  const pressInBox = (key) => {
    if (key === 'delete') rest = rest.slice(1);
    else if (key !== 'backspace') [box, rest] = [whole(), ''];
    if (key === 'enter' && box === '' && aside !== undefined) aside = undefined;
    else if (key === 'enter' && box === '/rewind') view = 'messages';
    else if (key === 'enter' && box.startsWith('/btw ')) aside = box.slice('/btw '.length);
    else if (key === 'enter' && box !== '') queue.push(box);
    if (key === 'alt+m' && box === '') queue = [];
    if (key === 'enter' || key === 'alt+m') box = '';
    if (key === 'up' && box === '') [box, queue] = [queue.join('\n'), []];
    if (key === 'backspace') box = box.slice(0, -1);
  };
  /** @param {string} key */
  const pressInMessages = (key) => {
    if (key === 'down') cursor = 0;
    if (key === 'up') cursor = 1;
    if (key === 'enter' && cursor === 1) box = message;
    if (key === 'enter' || key === 'esc') view = 'box';
  };
  /** @param {string} text @param {Question | undefined} question */
  const putInto = (text, question) => {
    if (question === undefined && view === 'box') box += text;
  };
  return paneWith(
    {
      screen: (question) => (question !== undefined ? asking(question) : view === 'question' ? asking(own) : screen()).join('\n'),
      press(key, question) {
        if (question !== undefined) question.press(key);
        else if (view === 'question') own.press(key);
        else (view === 'messages' ? pressInMessages : pressInBox)(key);
        if (!own.isOpen()) view = 'box';
      },
      type: putInto,
      paste: putInto,
      box: whole,
      queued: () => queue,
    },
    trouble,
  );
}

/** What Codex takes a letter for that is typed to its question whether to run a command: each is a key, and a line break is Ctrl+J, which goes down. */
const codexAnswers = new Map([['y', '1'], ['n', '2'], ['\n', 'down']]);

/**
 * Codex at its prompt box, a side conversation beside its thread or none: the keys go to one of the two, its box drawn
 * between rules, with a hint while it is empty. What it asks stands in the place of the box that has the keys.
 * @param {object} [start]
 * @param {string} [start.box] - of the thread
 * @param {readonly string[]} [start.queue]
 * @param {'thread' | 'side'} [start.keys] - where the keys go; told: a side conversation is open
 * @param {string} [start.sideBox]
 * @param {string} [start.switchKey] - what moves the keys between the two: Ctrl+/, unless its keymap has another
 * @param {boolean} [start.isAtWork] - on the thread's turn, which Esc in its box stops
 * @param {boolean} [start.isSideAtWork]
 * @param {boolean} [start.isHelpOpen] - its shortcuts, under the thread's box, till Esc closes them
 * @param {boolean} [start.asks] - it asks the thread something of its own, answered by the page
 * @param {boolean} [start.asksLater] - it does while it works: the question waits in its queue till Shift+Left opens it from an empty box
 * @param {string} [start.behind] - the rest of the thread's draft, behind the cursor: nothing, unless told
 * @param {string} [start.hint] - what stands in the thread's empty box
 * @param {boolean} [start.isNarrow] - the terminal has no room for two columns: whichever has the keys takes it whole
 * @param {boolean} [start.isInNormalMode] - its box works as vim does, and letters are keys there till an A or an i
 * @param {boolean} [start.keepsCleared] - ↑ goes back to what Ctrl+C cleared, too: it does, unless told
 * @param {string} [start.unknown] - a command that it does not know: Enter leaves it in the box, the cursor before it
 * @param {Trouble} [start.trouble]
 */
export function simulatedCodex({ box: draft = '', queue: waiting = [], keys, sideBox = '', switchKey = 'ctrl+/', isAtWork = false, isSideAtWork = false, isHelpOpen = false, asks = false, asksLater = false, behind = '', hint: ownHint = 'Ask Codex to do anything', isNarrow = false, isInNormalMode = false, keepsCleared = true, unknown, trouble } = {}) {
  const prompt = 'Name the vegetable';
  const own = createQuestion(['Which bed?'], ['The sunny one', 'The other']);
  /** Before the cursor, and behind it. */
  const boxes = { thread: draft, side: sideBox };
  const rests = { thread: behind, side: '' };
  /** @param {'thread' | 'side'} which */
  const wholeOf = (which) => boxes[which] + rests[which];
  /** What ↑ goes back through, the latest last, and how far it went. */
  const history = { thread: /** @type {string[]} */ ([]), side: /** @type {string[]} */ ([]) };
  const gone = { thread: 0, side: 0 };
  /** Ctrl+C with nothing in the box, no turn under way: it is the shell's terminal again. */
  let isOver = false;
  let isNormal = isInNormalMode;
  let queue = [...waiting];
  let sideOpen = keys !== undefined;
  /** @type {'thread' | 'side'} */
  let focus = keys ?? 'thread';
  /** Its backtrack: Esc primes it, Esc again browses the prompts, Enter reverts to before the one browsed. */
  /** @type {'none' | 'primed' | 'browsing' | 'reverted'} */
  let backtrack = 'none';
  /** The side conversation being archived: the choice under the cursor. */
  /** @type {'none' | 'cancel' | 'archive'} */
  let archiving = 'none';
  let isStopped = false;
  let helpOpen = isHelpOpen;
  let isOpened = asks;
  const isAsking = () => isOpened && own.isOpen() && focus === 'thread';

  const footers = { none: '  ? for shortcuts', primed: '  esc again to edit previous message', browsing: '  Browsing · ↑↓/jk ←→/hl · ↵ rewind · esc back', reverted: '  ? for shortcuts' };
  const footer = () => {
    if (isInNormalMode) return `${'  ? for shortcuts'.padEnd(40)}${isNormal ? 'NORMAL' : 'INSERT'} · 1 warning`;
    if (helpOpen) return '  ? / esc close';
    if (wholeOf('thread').startsWith('!')) return '  Shell mode';
    // the hint about shortcuts stands under an empty box alone
    return wholeOf('thread') !== '' && footers[backtrack] === footers.none ? '  tab to queue message' : footers[backtrack];
  };
  /** How its queue shows a message: three lines of it at most. @param {string} text */
  const followUp = (text) => {
    const lines = text.split('\n');
    return boxLines('  ↳', [...lines.slice(0, 3), ...(lines.length > 3 ? ['…'] : [])].join('\n  '));
  };
  /** What it says of its turn over the box. */
  const turn = () => {
    if (!isAtWork) return [];
    return [isStopped ? '■ Conversation interrupted - use /feedback if something went wrong' : '• Working (5s • esc to interrupt)', ''];
  };
  /** @param {Question} question */
  const asking = (question) => ['', ...question.lines, '', ...question.rows('›').map(({ answer, mark }, at) => `${mark} ${at + 1}. ${answer}`), '', '  enter to submit · esc to cancel'];
  /** What waits in its queue: the messages, or its question before them. */
  const queueShown = () => {
    if (asksLater && !isOpened) return ['• Queued follow-up inputs', '  ? 1 question', '    shift+← to answer', ''];
    return queue.length === 0 ? [] : ['• Queued follow-up inputs', ...queue.flatMap(followUp), '    shift+← edit last queued message'];
  };
  /** The first line in view of either box. */
  const tops = { thread: 0, side: 0 };
  /**
   * The lines in view of a draft that has more than there is room for: the one with the cursor is among them, and an arrow at the edge of the
   * first and of the last tells that there are more.
   * @param {readonly string[]} text @param {'thread' | 'side'} which
   */
  const viewOf = (text, which) => {
    const cursor = inCodexBox(boxes[which]).length - 1;
    const most = Math.max(0, text.length - linesInView);
    tops[which] = Math.min(most, Math.max(cursor - linesInView + 1, Math.min(tops[which], cursor)));
    const [from, to] = [tops[which], tops[which] + linesInView];
    // behind the mark of the box, in its last column
    const atEdge = (/** @type {string} */ line, /** @type {string} */ arrow) => `${line.padEnd(widthOfCodex - 3)}${arrow}`;
    const view = text.slice(from, to).map((line, at) => (at === 0 && from > 0 ? atEdge(line, '↑') : line));
    return to < text.length ? view.with(-1, atEdge(view.at(-1) ?? '', '↓')) : view;
  };
  /** A command for the shell has its ! in the mark's place. @param {'thread' | 'side'} which */
  const boxOf = (which) => {
    const hint = which === 'thread' ? ownHint : 'Ask a follow-up question';
    const empty = focus === which ? hint : '';
    const held = wholeOf(which);
    const text = inCodexBox(held === '' ? empty : held.replace(/^!/, ''));
    const lines = boxLines(held.startsWith('!') ? '!' : '›', viewOf(text, which).join('\n'));
    return focus === which ? ['─'.repeat(widthOfCodex), ...lines, '─'.repeat(widthOfCodex)] : lines;
  };
  /** @param {Question | undefined} question */
  const thread = (question) => [
    backtrack === 'browsing' ? `› \u001b[7m${prompt}\u001b[0m` : `› ${prompt}`,
    '',
    backtrack === 'reverted' ? '• Conversation reverted to this point. File changes are unchanged.' : '• Tomatoes',
    '',
    ...turn(),
    ...queueShown(),
    ...(question !== undefined ? asking(question) : isAsking() ? asking(own) : [...boxOf('thread'), '', '  ~/garden · GPT-6-Luna low', footer()]),
  ];
  /** @param {Question | undefined} question */
  const side = (question) => {
    if (question === undefined && archiving !== 'none') return [' Archive “Tomato colour”?', '', '  Cancel    Archive', '', ' ←/→ choose · Enter confirm · Esc cancel'];
    return [' Tomato colour ×', '', '› What colour is a ripe tomato?', '• Red', '', ...(isSideAtWork ? ['• Working (2s • esc to interrupt)', ''] : []), ...(question === undefined ? boxOf('side') : asking(question)), '', `  Side from main thread · ${switchKey} to switch · ctrl+c to archive`];
  };
  /** The two beside each other, a bar between them. @param {readonly string[]} left @param {readonly string[]} right */
  const beside = (left, right) => {
    const width = (/** @type {string} */ line) => line.replace(/\u001b\[[0-9;]*m/g, '').length;
    return Array.from({ length: Math.max(left.length, right.length) }, (_, at) => `${left[at] ?? ''}${' '.repeat(Math.max(0, 70 - width(left[at] ?? '')))}│${right[at] ?? ''}`);
  };
  /** @param {string} key */
  const pressInThread = (key) => {
    if (key === 'esc' && helpOpen) helpOpen = false;
    else if (key === 'esc' && isAtWork && !isStopped) isStopped = true;
    else if (backtrack !== 'none' && key === 'enter') [backtrack, boxes.thread] = ['reverted', prompt];
    else if (key === 'esc') backtrack = backtrack === 'none' ? 'primed' : backtrack === 'primed' ? 'browsing' : 'none';
    else if (key === 'shift+left' && asksLater && !isOpened) isOpened = wholeOf('thread') === '';
    // in the place of whatever the box holds
    else if (key === 'shift+left' && queue.length > 0) [boxes.thread, rests.thread] = [queue.pop() ?? '', ''];
    else pressInBox(key, 'thread');
  };
  /**
   * Another of the prompts that were in the box, by steps back: from an empty box, or from the end of the one that came last.
   * @param {'thread' | 'side'} which @param {number} steps
   */
  const goBack = (which, steps) => {
    const [all, from] = [history[which], gone[which]];
    const isOnLast = from > 0 && rests[which] === '' && boxes[which] === all[all.length - from];
    if (wholeOf(which) !== '' && !isOnLast) return;
    const to = (isOnLast ? from : 0) + steps;
    if (to > all.length) return;
    gone[which] = Math.max(0, to);
    [boxes[which], rests[which]] = [to > 0 ? (all[all.length - to] ?? '') : '', ''];
  };
  /** Out of the box, and into what ↑ goes back through. @param {'thread' | 'side'} which @param {string} [text] - as it stands there, unless told */
  const clearOf = (which, text = wholeOf(which)) => {
    history[which].push(text);
    [boxes[which], rests[which]] = ['', ''];
  };
  /** How many letters are before the cursor after a key that leads it somewhere; none: it is no such key. @param {string} key @param {'thread' | 'side'} which */
  const cursorAfter = (key, which) => {
    const [before, behind] = [boxes[which], rests[which]];
    const lengthOf = (/** @type {RegExp} */ part) => (part.exec(behind)?.[0] ?? '').length;
    if (key === 'left') return Math.max(0, before.length - 1);
    // the ! of a command stands on no line of it
    if (key === 'home') return before.lastIndexOf('\n') + (before.startsWith('!') && !before.includes('\n') ? 2 : 1);
    if (key === 'end') return before.length + lengthOf(/^[^\n]*/);
    // to the end of the line, and from there to that of the next one
    if (key === 'ctrl+e' && !isNormal) return before.length + lengthOf(/^(?:[^\n]+|\n[^\n]*)/);
    return undefined;
  };
  /** @param {string} key @param {'thread' | 'side'} which */
  const pressInBox = (key, which) => {
    if (key === 'up' || key === 'down') return goBack(which, key === 'up' ? 1 : -1);
    const cursor = cursorAfter(key, which);
    if (cursor !== undefined) {
      const whole = wholeOf(which);
      [boxes[which], rests[which]] = [whole.slice(0, cursor), whole.slice(cursor)];
      return;
    }
    if (key === 'ctrl+c' && wholeOf(which) !== '') {
      clearOf(which);
      if (!keepsCleared) history[which].pop();
      return;
    }
    if (key === 'delete') rests[which] = rests[which].slice(1);
    if (key === 'ctrl+k') rests[which] = rests[which].replace(/^(?:[^\n]+|\n)/, '');
    if (key === 'delete' || key === 'ctrl+k') return;
    if (key === 'enter' || key === 'tab') [boxes[which], rests[which]] = [wholeOf(which), ''];
    // a file or a skill named last has a list open over the box, which takes the key: the one named goes in
    if ((key === 'enter' || key === 'tab') && /(?:^|\s)[@$]\S+$/.test(boxes[which])) {
      boxes[which] = `${boxes[which].replace(/@(\S+)$/, '$1')} `;
      return;
    }
    if (key === 'enter' && boxes[which] === unknown) {
      [boxes[which], rests[which]] = ['', unknown];
      return;
    }
    // what was in the box of the thread before is behind that of its side conversation, too
    if (key === 'enter' && boxes[which].startsWith('/btw ')) [sideOpen, focus, history.side] = [true, 'side', [...history.thread]];
    if (key === 'tab' && boxes[which] !== '') queue.push(boxes[which]);
    // of what is sent the line breaks at the end are left out
    if ((key === 'enter' || key === 'tab') && boxes[which] !== '') clearOf(which, boxes[which].replace(/\n+$/, ''));
    // what is before the cursor on its line, or the line break there. The ! is no letter of the command
    if (key === 'ctrl+u') {
      const mark = boxes[which].startsWith('!') ? '!' : '';
      const before = boxes[which].slice(mark.length);
      boxes[which] = mark + before.slice(0, before.endsWith('\n') ? -1 : before.lastIndexOf('\n') + 1);
    }
    // in vim's normal mode it goes a letter back
    if (key === 'backspace' && isNormal) [boxes[which], rests[which]] = [boxes[which].slice(0, -1), boxes[which].slice(-1) + rests[which]];
    else if (key === 'backspace') boxes[which] = boxes[which].slice(0, -1);
    if (key !== 'ctrl+c') return;
    if (which === 'side') archiving = 'cancel';
    else if (isAtWork && !isStopped) isStopped = true;
    else isOver = true;
  };
  return paneWith(
    {
      screen(question) {
        if (isOver) return 'To continue this session, run:\n  codex resume\n$ ';
        const [ofThread, ofSide] = [thread(focus === 'thread' ? question : undefined), side(focus === 'side' ? question : undefined)];
        if (sideOpen && !isNarrow) return beside(ofThread, ofSide).join('\n');
        return (sideOpen && focus === 'side' ? ofSide : ofThread).join('\n');
      },
      press(key, question) {
        if (isOver) return;
        // what stands in the place of a box keeps the keys there
        if (question !== undefined) question.press(key);
        else if (archiving !== 'none') {
          if (key === 'enter' && archiving === 'archive') [sideOpen, focus] = [false, 'thread'];
          archiving = key === 'right' ? 'archive' : 'none';
        } else if (isAsking()) own.press(key);
        else if (key === switchKey) focus = sideOpen && focus === 'thread' ? 'side' : 'thread';
        else if (focus === 'side') pressInBox(key, 'side');
        else pressInThread(key);
      },
      type(text, question) {
        if (question === undefined && isNormal) {
          // of the letters that are keys A alone comes: to the end of the line, and out of that mode
          if (text !== 'A') return;
          isNormal = false;
          pressInBox('ctrl+e', focus);
        } else if (question === undefined) boxes[focus] += text;
        else for (const letter of text) question.press(codexAnswers.get(letter) ?? letter);
      },
      paste(text, question) {
        if (question === undefined) boxes[focus] += text;
      },
      box: () => wholeOf('thread'),
      queued: () => queue,
    },
    trouble,
  );
}

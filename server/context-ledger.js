// @ts-check
// What an agent's context consists of, each piece with its tokens. The API tells with each answer how many tokens the whole
// request had. So what came between two answers took exactly as many as the request grew by, and is shared out among the pieces
// that came by what their texts weigh (context-weights.js). All of them together always make up what the API counted.

/**
 * What a piece of the context is.
 * @typedef {import('../public/model/harness.js').PieceKind} PieceKind
 *
 * A part of the context that came at once from one source.
 * @typedef {object} Piece
 * @property {PieceKind} kind
 * @property {string} name What it is called: a file, a skill, a tool with what it was given.
 * @property {number} weight About how many tokens its text takes.
 * @property {true} [isSealed] Its text cannot be read: it takes what the others leave.
 * @property {string} [owner] Whose it is, "skill:tdd" (context-pieces.js).
 * @property {string} [path] The file that it is of.
 * @property {string} [tool] The tool that was called, or gave it.
 * @property {true} [isOpened] It is the text of a skill, not its line in the list.
 * @property {true} [isError] The tool that gave it failed.
 * @property {readonly string[]} [opens] The skills whose texts a tool was called to read.
 * @property {string} [why] What brought it (context-pieces.js).
 * @property {number | undefined} [at] When it came, in ms.
 * @property {string | undefined} [entry] The record that it came with, by its id: a compaction keeps some of them.
 * @property {string | undefined} [place] Where in the feed it is: "call:" and a tool call's id, or "entry:" and a record's.
 * @property {import('./context-reading.js').TextSource} [source] Where its text is to be read.
 *
 * @typedef {Piece & { tokens: number }} MeasuredPiece
 *
 * What a transcript tells of the context, in its order.
 * @typedef {{ type: 'start', pieces: readonly Piece[] }} Start The system prompt and the tools, in place of those before.
 * @typedef {{ type: 'added', pieces: readonly Piece[] }} Added What came into the context, to go with the next request.
 * @typedef {{ type: 'compacted', keeps: ReadonlySet<string> }} Compacted All that came was made a summary of, but for the records kept.
 * @typedef {Start | Added | Compacted | Answer} ContextEvent
 *
 * An answer of the model's. One that is written down in several records is told with each of them.
 * @typedef {object} Answer
 * @property {'answer'} type
 * @property {string} id
 * @property {string} model
 * @property {number} input How many tokens the request had.
 * @property {number} output How many the answer has, its thinking among them.
 * @property {number} thinking
 * @property {number} cached How many of the request's were read from the cache.
 * @property {readonly Piece[]} pieces What the answer consists of.
 * @property {number | undefined} [at] When it was written, in ms.
 *
 * How the context stood with an answer.
 * @typedef {object} Request
 * @property {number | undefined} at
 * @property {number} tokens How many the request had.
 * @property {number} cached How many of them were read from the cache.
 * @property {number} output
 * @property {readonly MeasuredPiece[]} came What it had that the request before did not, the answer before among it.
 * @property {boolean} isAnew The context was compacted before it, or this is the first one.
 */

/**
 * @typedef {Piece & { tokens: number | undefined }} HeldPiece tokens: none until it is measured
 * @typedef {{ id: string, model: string, input: number, output: number, thinking: number, pieces: HeldPiece[] }} LastAnswer
 */

/** What an estimate may be wrong by. A request that grew by less than this part of what came has let go of something. */
const leastPart = 0.4;
/** And one that grew by more than so many times that, and so many tokens, had something that the transcript does not tell of. */
const mostTimes = 3;
const unnoticed = 300;

/**
 * @param {readonly ContextEvent[]} events
 * @returns {{ pieces: readonly MeasuredPiece[], requests: readonly Request[], coming: readonly MeasuredPiece[] }} What the context had
 *   with the last answer, how it stood with each of them, and what goes with the next one, as far as its texts tell.
 */
export function keepLedger(events) {
  /** The system prompt and the tools. @type {HeldPiece[]} */
  let base = [];
  /** What came after them and was sent already. @type {HeldPiece[]} */
  let sent = [];
  /** What goes with the next request. @type {HeldPiece[]} */
  let coming = [];
  /** @type {LastAnswer | undefined} */
  let last;
  /** @type {Request[]} */
  const requests = [];
  /** Nothing is known of how the request grew: it is shared out among all that it has. */
  let isAnew = true;

  /** The pieces that came, measured by how much the request grew. @param {number} grown */
  const measureComing = (grown) => {
    const weight = coming.reduce((sum, piece) => sum + piece.weight, 0);
    if (grown < weight * leastPart) {
      shareOut(coming, weight);
      letGo(sent, weight - grown);
    } else if (grown > weight * mostTimes + unnoticed || weight === 0) {
      shareOut(coming, weight);
      if (grown > weight) coming.push({ kind: 'notes', name: 'Not written down', weight: 0, tokens: grown - weight });
    } else shareOut(coming, grown);
  };

  /** @param {Answer} answer */
  const takeAnswer = (answer) => {
    if (answer.id === last?.id) {
      last.output = Math.max(last.output, answer.output);
      last.thinking = Math.max(last.thinking, answer.thinking);
      last.pieces.push(...unmeasured(answer.pieces));
      return;
    }
    const grown = answer.input - (last === undefined ? 0 : last.input + last.output);
    if (last !== undefined) {
      measureAnswer(last);
      sent.push(...last.pieces);
    }
    // another model has other tokens
    if (isAnew || last?.model !== answer.model) shareOutAnew([...base, ...sent, ...coming], answer.input);
    else measureComing(grown);
    requests.push({ at: answer.at, tokens: answer.input, cached: answer.cached, output: answer.output, came: [...(last?.pieces ?? []), ...coming].map(rounded), isAnew: last === undefined });
    sent.push(...coming);
    coming = [];
    isAnew = false;
    last = { id: answer.id, model: answer.model, input: answer.input, output: answer.output, thinking: answer.thinking, pieces: unmeasured(answer.pieces) };
  };

  for (const event of events) {
    if (event.type === 'start') {
      base = unmeasured(event.pieces);
      isAnew = true;
    } else if (event.type === 'added') coming.push(...unmeasured(event.pieces));
    else if (event.type === 'compacted') {
      sent = [...sent, ...(last?.pieces ?? []), ...coming].filter(({ entry }) => entry !== undefined && event.keeps.has(entry));
      coming = [];
      last = undefined;
      isAnew = true;
    } else takeAnswer(event);
  }
  const held = last === undefined ? [] : [...base, ...sent].map(rounded);
  return { pieces: held.filter(({ tokens }) => tokens > 0), requests, coming: [...(last?.pieces ?? []), ...coming].map((piece) => rounded({ ...piece, tokens: piece.tokens ?? piece.weight })) };
}

/** @param {HeldPiece} piece @returns {MeasuredPiece} */
function rounded(piece) {
  return { ...piece, tokens: Math.round(piece.tokens ?? 0) };
}

/** @param {readonly Piece[]} pieces @returns {HeldPiece[]} */
function unmeasured(pieces) {
  return pieces.map((piece) => ({ ...piece, tokens: undefined }));
}

/**
 * Gives each piece its part of so many tokens: by the tokens it was found to have before, or by its weight.
 * @param {readonly HeldPiece[]} pieces
 * @param {number} tokens
 */
function shareOut(pieces, tokens) {
  const sizes = pieces.map((piece) => piece.tokens ?? piece.weight);
  const whole = sizes.reduce((sum, size) => sum + size, 0);
  if (whole === 0) return;
  pieces.forEach((piece, at) => {
    piece.tokens = (tokens * (sizes[at] ?? 0)) / whole;
  });
}

/**
 * Gives each piece of a request its part, when nothing is known of the request before it. What cannot be read has what the others
 * leave, by their weight.
 * @param {readonly HeldPiece[]} pieces
 * @param {number} tokens
 */
function shareOutAnew(pieces, tokens) {
  const sealed = pieces.find((piece) => piece.isSealed === true && piece.tokens === undefined);
  const others = pieces.filter((piece) => piece !== sealed);
  if (sealed !== undefined) sealed.tokens = Math.max(0, tokens - others.reduce((sum, piece) => sum + (piece.tokens ?? piece.weight), 0));
  shareOut(others, tokens - (sealed?.tokens ?? 0));
}

/** The API tells how much of an answer was thinking: the rest is its words and its calls. @param {LastAnswer} answer */
function measureAnswer({ output, thinking, pieces }) {
  shareOut(pieces.filter(({ kind }) => kind === 'thinking'), thinking);
  shareOut(pieces.filter(({ kind }) => kind !== 'thinking'), output - thinking);
}

/**
 * Takes so many tokens out of what was sent: an agent leaves out the thinking of before, and then what its tools gave, the
 * earliest first.
 * @param {readonly HeldPiece[]} sent
 * @param {number} tokens
 */
function letGo(sent, tokens) {
  const inOrder = [...sent.filter(({ kind }) => kind === 'thinking'), ...sent.filter(({ kind }) => kind === 'output')];
  let left = tokens;
  for (const piece of inOrder) {
    const taken = Math.min(left, piece.tokens ?? 0);
    piece.tokens = (piece.tokens ?? 0) - taken;
    left -= taken;
    if (left <= 0) return;
  }
}

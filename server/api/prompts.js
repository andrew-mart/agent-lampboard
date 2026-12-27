// @ts-check
// What the page's prompt box does in a session: a prompt sent into its terminal with the pictures attached, a turn stopped, a
// question of the agent's answered, the conversation rewound, a side question asked; and what the terminal shows for the box.
import { setTimeout as delay } from 'node:timers/promises';
import { withAttachedImages } from '../../public/model/attachments.js';
import { parseDialogAnswer } from '../../public/model/dialog.js';
import { text } from '../../public/model/narrow.js';
import { stoppedPrompt, unansweredPrompt } from '../branch.js';
import { fieldsOf, readBody, refuse, sendJson, sendPicture } from '../http.js';
import { needsPromptFileForImages, readPromptLine } from '../prompt-files.js';
import { createCutWatch } from '../prompt-cuts.js';
import { menuMessages, rewindTarget } from '../rewind.js';
import { maxChunkBytes, maxImageBytes, maxUploads, parseImages, parseImageType, parseUploadChunk, parseUploadNames } from '../uploads.js';

/**
 * @typedef {import('../http.js').Asked} Asked
 * @typedef {import('../http.js').Told & import('../http.js').OfSession} ToldOfSession
 * @typedef {import('../../public/model/composer.js').SendOutcome} SendOutcome
 *
 * @typedef {object} PromptsDeps
 * @property {import('../composer.js').Composer} composer
 * @property {import('../transcripts.js').Transcripts} transcripts
 * @property {Pick<import('../sessions.js').SessionIndex, 'info'>} sessions
 * @property {Pick<import('../viewer-state.js').ViewerState, 'uploads' | 'promptFiles' | 'phrases' | 'promptsSent'>} state
 *
 * A prompt as a page sent it.
 * @typedef {object} Prompt
 * @property {string} typed
 * @property {readonly import('../uploads.js').Image[]} images The pictures that came with it.
 * @property {readonly string[]} uploaded The paths of those uploaded ahead of it.
 * @property {boolean} isThroughFile The page asked for that: the terminal lost a piece of the prompt before.
 * @property {boolean} isNow What waits in the agent's queue goes at once, and the prompt with it: Ctrl+Enter on the page.
 * @property {boolean} isPhrase It counts among those sent most. A control of the page's sends some that do not: /model, /effort.
 */

/** A prompt with pictures in it: the page shrinks photos before sending, this leaves room for several. */
const maxSendBytes = 48 * 1024 * 1024;
/** How often a transcript is read for the prompt sent into it, and how long the prompt is waited for: Claude Code writes
 * one it queued only once it takes it. */
const cutPace = { pollMs: 250, giveUpMs: 15 * 60_000 };
/** How often a reply that is waited for shows that it is still coming. */
const keepAliveMs = 15_000;

/** In the id of a question shown in part, ahead of when the transcript was written to last. */
const writtenAtMark = '@';

/** What is told of a prompt that is in the box of its page again: from then on nothing is typed under the id it went by. */
const isBack = /** @type {const} */ ({ ok: true, isBack: true });

/** @type {readonly import('../rewind.js').RewindAction[]} */
const rewindActions = ['both', 'conversation', 'code', 'summarize-from', 'summarize-up-to'];

/**
 * @param {PromptsDeps} deps
 * @returns {import('../http.js').Addresses}
 */
export function promptAddresses({ composer, transcripts, sessions, state }) {
  const { uploads, promptFiles, phrases, promptsSent } = state;
  // a prompt the agent wrote down with a piece gone: the agent is stopped, the prompt held whole for a page (prompt-cuts.js)
  const cuts = createCutWatch({
    /** @param {string} session @param {import('../transcripts.js').Mark} mark */
    written: (session, mark) => transcripts.of(session).promptsSince(mark),
    stop: (session) => composer.interrupt(session),
    // a watch keeps nothing running: the server closed, it goes with it
    wait: (ms) => delay(ms, undefined, { ref: false }),
    now: Date.now,
    ...cutPace,
  });

  return {
    get: {
      // the commands and phrases sent from the page most, the most first (public/view/phrase-bar.js)
      '/api/phrases': async ({ response }) => sendJson(response, (await phrases.top(10)).map(({ text, count }) => ({ text, count }))),
      '/api/upload/*': sendUploaded,
    },
    bytes: { '/api/upload': receivePicture },
    maxBytes: { '/api/send': maxSendBytes },
    ofSession: {
      get: { '/api/live': sendLive },
      post: {
        '/api/send': takePrompt,
        '/api/send/back': giveBack,
        '/api/interrupt': interrupt,
        '/api/input/clear': async ({ session, response }) => sendJson(response, await composer.clearInput(session)),
        // a Codex side conversation archived, as Codex archives it (composer.js: archiveSide)
        '/api/side/archive': async ({ session, response }) => sendJson(response, await composer.archiveSide(session)),
        // what waits in the session's queue, taken out of its terminal for the page's box (composer.js: takeBackQueue)
        '/api/queue/back': async ({ session, body, response }) => {
          return sendJson(response, await composer.takeBackQueue(session, text(fieldsOf(body).shown)));
        },
        // a page put the prompt cut short back into its box: no other page puts it there again
        '/api/cut-taken': ({ session, response }) => {
          cuts.take(session);
          return sendJson(response, { ok: true });
        },
        '/api/rewind': rewind,
        '/api/dialog': answer,
        '/api/btw': askAside,
      },
    },
  };

  /**
   * The id of a question that the terminal shows a part of alone, which the next one may be alike in. The agent writes nothing into the
   * transcript while it waits for an answer: when it last did tells the two apart.
   * @param {string} session
   * @param {string} id — of that part
   */
  async function idOfPart(session, id) {
    return `${id}${writtenAtMark}${String(await transcripts.of(session).writtenAt())}`;
  }

  /** What the session's terminal shows, a question in it told from the next one. @param {string} session */
  async function liveOf(session) {
    const live = await composer.liveState(session);
    if (live.state !== 'live' || live.dialog?.isPart !== true) return live;
    return { ...live, dialog: { ...live.dialog, id: await idOfPart(session, live.dialog.id) } };
  }

  /** What the session's terminal shows, and the prompt that its agent got cut short, whole. @param {Asked & import('../http.js').OfSession} asked */
  async function sendLive({ session, response }) {
    const live = await liveOf(session);
    const held = cuts.held(session);
    return sendJson(response, held === undefined ? live : { ...live, cut: { text: held.text, lost: held.cut.lost, after: held.cut.after } });
  }

  /**
   * @param {ToldOfSession} told — { text, images?, uploads?, throughFile?, now?, phrase?, id?, refusalStands? }; refusalStands: one
   *   refused is not typed under its id any more, though it is told again
   */
  async function takePrompt({ session, body, response }) {
    const fields = fieldsOf(body);
    const attached = parseImages(fields.images);
    if (!attached.ok) return refuse(response, 400, attached.error);
    const uploaded = parseUploadNames(fields.uploads);
    if (!uploaded.ok) return sendJson(response, { ok: false, error: 'bad-uploads', message: uploaded.error }, 400);
    if (uploaded.names.length + attached.images.length > maxUploads) {
      return sendJson(response, { ok: false, error: 'bad-uploads', message: `Attach at most ${maxUploads} images at a time.` }, 400);
    }
    const found = await uploads.resolve(uploaded.names);
    if (!found.ok) return sendJson(response, { ok: false, error: 'missing-uploads', missing: found.missing }, 409);
    const send = () =>
      sendPrompt(session, {
        typed: text(fields.text) ?? '',
        images: attached.images,
        uploaded: found.paths,
        isThroughFile: fields.throughFile === true,
        isNow: fields.now === true,
        isPhrase: fields.phrase !== false,
      });
    // one sent again under the id it went by — its reply lost while the page was out of reach — is typed once
    const id = text(fields.id);
    if (id === undefined) return sendJson(response, await send());
    const outcome = await promptsSent.once(session, id, send);
    if (outcome.ok || fields.refusalStands !== true) return sendJson(response, outcome);
    const since = await letGoOf(session, id);
    return sendJson(response, 'isBack' in since ? outcome : since);
  }

  /**
   * A prompt that its page takes back into the box, not knowing whether it was typed.
   * @param {ToldOfSession} told — { id }
   */
  async function giveBack({ session, body, response }) {
    const id = text(fieldsOf(body).id);
    return id === undefined ? refuse(response, 400, 'No prompt named to give back') : sendJson(response, await letGoOf(session, id));
  }

  /**
   * Nothing is typed under an id any more: the prompt goes from its page's box under another one, and another tab may be about to tell
   * it under this. If it was typed, it is told as it went.
   * @param {string} session @param {string} id
   */
  async function letGoOf(session, id) {
    const letGo = () => promptsSent.once(session, id, async () => isBack);
    const outcome = await letGo();
    // refused, it was being typed just then
    return outcome.ok ? outcome : letGo();
  }

  /**
   * A prompt typed into its session's terminal. The agent opens its pictures by their paths.
   * @param {string} session
   * @param {Prompt} prompt
   * @returns {Promise<SendOutcome>}
   */
  async function sendPrompt(session, { typed, images, uploaded, isThroughFile, isNow, isPhrase }) {
    const saved = await uploads.save(images);
    const paths = [...uploaded, ...saved];
    const whole = withAttachedImages(typed, paths);
    // through a file the terminal gets a short line alone, to read the prompt there; the paths of many pictures would not come
    // whole through the kilobyte it reads at a time
    const isInFile = isThroughFile || needsPromptFileForImages(whole, paths.length);
    const line = isInFile ? readPromptLine(await promptFiles.save(whole), paths.length) : whole;
    // where the transcript stands before the prompt goes: what the agent writes down past it is read for the prompt
    const mark = await transcripts.of(session).end();
    const outcome = await (isNow ? composer.sendNow(session, line) : composer.send(session, line));
    if (!outcome.ok) {
      // the page sends its own again; those uploaded ahead stay, for it not to upload them anew
      await uploads.remove(saved);
      return outcome;
    }
    if (isPhrase) await phrases.sent(typed, Date.now());
    if (mark !== undefined) {
      void cuts.watch(session, line, mark).catch((error) => console.error(`Watching session ${session} for its prompt failed`, error));
    }
    return outcome;
  }

  /**
   * The turn stopped, as Esc in the terminal does it. A prompt Claude had not started on goes back to the page's box; if it
   * reached the transcript anyway, the feed hides it at once, as the terminal does. agy puts nothing back into its box: the
   * prompt it had done nothing for yet goes back to the page's box from its conversation — and stays in the feed, as agy's
   * terminal shows it, marked interrupted.
   * @param {ToldOfSession} told
   */
  async function interrupt({ session, response }) {
    const reply = await composer.interrupt(session, async () => unansweredPrompt((await conversationOf(session)).entries));
    const staysInFeed = async () => (await sessions.info(session))?.agent === 'agy';
    if (!reply.ok || reply.prompt === undefined || (await staysInFeed())) return sendJson(response, reply);
    const stopped = stoppedPrompt((await conversationOf(session)).entries, reply.prompt);
    // the stopped prompt is the latest there is
    if (stopped !== undefined) await transcripts.of(session).noteRewind({ rewoundFrom: stopped, lastPrompt: stopped });
    return sendJson(response, reply);
  }

  /**
   * The conversation as its feed shows it. A session without a transcript has no entries.
   * @param {string} session
   * @returns {Promise<import('../branch.js').Recorded>}
   */
  async function conversationOf(session) {
    return (await transcripts.of(session).read()) ?? { entries: [], rewoundFrom: undefined };
  }

  /**
   * The conversation taken back to before a message, as /rewind in the terminal does it. The feed hides the rewound messages
   * at once: the transcript shows the fork only when the next prompt arrives.
   * @param {ToldOfSession} told — { prompt: the message's uuid, action }
   */
  async function rewind({ session, body, response }) {
    const fields = fieldsOf(body);
    const action = rewindActions.find((known) => known === fields.action);
    if (action === undefined || typeof fields.prompt !== 'string') return refuse(response, 400, 'Bad rewind request');
    // the message is looked up before the terminal is rewound: a prompt sent meanwhile comes after the rewind
    const target = rewindTarget(await conversationOf(session), fields.prompt);
    // A message sent while Claude was working joined that turn: the menu does not list it.
    if (target === undefined) return sendJson(response, { ok: false, error: 'not-listed' }, 404);
    const { stepsUp, prompt, sentAt } = target;
    const reply = await composer.rewind(session, { stepsUp, prompt, sentAt, action });
    if (!reply.ok) return sendJson(response, reply);
    if (action === 'both' || action === 'conversation') await transcripts.of(session).noteRewind(target.rewind);
    return sendJson(response, reply.restoredPrompt ? { ok: true, prompt } : { ok: true });
  }

  /**
   * What the agent asks answered by keys.
   * @param {ToldOfSession} told — { dialog, pressed, words } (public/model/dialog.js: DialogAnswer)
   */
  async function answer({ session, body, response }) {
    const given = parseDialogAnswer(body);
    if (given === undefined) return refuse(response, 400, 'Bad answer');
    const [dialog = '', writtenAt] = given.dialog.split(writtenAtMark);
    if (writtenAt !== undefined && given.dialog !== (await idOfPart(session, dialog))) return sendJson(response, { ok: false, error: 'no-dialog' });
    // the answer to /rewind, typed in the page's box, puts a message back: the page gets it whole, from the transcript
    const outcome = await composer.answer(session, { ...given, dialog }, async () => menuMessages(await conversationOf(session)));
    if (!outcome.ok) return sendJson(response, outcome);
    if (outcome.rewind !== undefined) await transcripts.of(session).noteRewind(outcome.rewind);
    return sendJson(response, { ok: true, prompt: outcome.prompt });
  }

  /**
   * A side question, as /btw in the session's terminal. Claude may think for minutes — longer than a proxy in front of the
   * viewer waits for a reply that has not started (Cloudflare gives up after 100 s) — so the reply starts at once and gets a
   * space every few seconds until the answer comes: JSON allows spaces before the value.
   * @param {ToldOfSession} told — { question, resume }, resume: the question was asked before, and the page lost its request
   *   for it: its answer is read, and nothing is asked anew
   */
  async function askAside({ session, body, response }) {
    const { question: asked, resume } = fieldsOf(body);
    const question = text(asked) ?? '';
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    const keepAlive = setInterval(() => response.write(' '), keepAliveMs);
    try {
      response.end(JSON.stringify(await (resume === true ? composer.resumeBtw(session, question) : composer.btw(session, question))));
    } finally {
      clearInterval(keepAlive);
    }
  }

  /** A picture uploaded for a prompt, for the feed to show. @param {Asked} asked — rest: its name */
  async function sendUploaded({ rest, response }) {
    const picture = await uploads.read(decodeURIComponent(rest));
    if (picture === undefined) return refuse(response, 404, 'Not found');
    return sendPicture(response, picture, { cacheControl: 'private, max-age=86400' });
  }

  /**
   * A picture uploaded ahead of its prompt: whole, or a chunk at a time, one after another, so that a large one never hogs a
   * slow tunnel and goes on from where it was cut.
   * @param {Asked} asked — ?id=<the upload's>&offset=<n>&total=<n> with a chunk
   */
  async function receivePicture({ url, request, response }) {
    /** What is sent is let go, and nothing of it is taken. @param {string} error @param {number} status */
    const turnAway = (error, status) => {
      request.resume();
      return sendJson(response, { ok: false, error }, status);
    };
    const mediaType = parseImageType(request.headers['content-type']);
    if (mediaType === undefined) return turnAway('Only PNG, JPEG, GIF and WebP images can be attached.', 400);
    const part = parseUploadChunk(url.searchParams);
    if (part.kind === 'invalid') return turnAway(part.error, 400);
    if (part.kind === 'too-large') return turnAway(part.error, 413);
    const [most, tooLarge] = part.kind === 'chunk'
      ? [maxChunkBytes, `An upload chunk must be under ${maxChunkBytes / 1024} KB.`]
      : [maxImageBytes, `An attached image must be under ${maxImageBytes / 1024 / 1024} MB.`];
    if (Number(request.headers['content-length'] ?? 0) > most) return turnAway(tooLarge, 413);
    const bytes = await readBody(request, most);
    if (!request.complete) return;
    if (bytes === undefined) return sendJson(response, { ok: false, error: tooLarge }, 413);
    if (bytes.length === 0) return sendJson(response, { ok: false, error: 'An attached image must not be empty.' }, 400);
    if (part.kind === 'whole') {
      const { name } = await uploads.saveOne({ mediaType, bytes });
      return sendJson(response, { ok: true, name });
    }
    const { id, offset, total } = part;
    if (offset + bytes.length > total) return sendJson(response, { ok: false, error: 'Upload chunk exceeds the declared image size.' }, 400);
    const outcome = await uploads.appendChunk({ id, mediaType, offset, total, bytes });
    return sendJson(response, outcome, outcome.ok ? 200 : 409);
  }
}

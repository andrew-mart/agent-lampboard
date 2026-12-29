// @ts-check
// A draft that somebody left in an agent's box, while a command of the page's has the box for itself. The agent keeps it meanwhile, each
// in a way of its own (claude-stash.js, codex-stash.js), and it is back in the box once the command is over. One that cannot go back by
// then, for the agent asks something in the box's place, say, goes back after a later command; until it does, the page tells by what key
// it does so in the terminal.
//
// Whoever is typing at the draft is waited for. Words that somebody types while a command has the box nobody tells from those of the command.
import { settleOn, stepMs } from './agent-terminal.js';

/**
 * @typedef {import('./agent-terminal.js').AgentTerminal} AgentTerminal
 * @typedef {import('./agent-terminal.js').PromptBox} PromptBox
 *
 * @typedef {object} KeptDraft — a draft out of its box
 * @property {string} key — that brings it back, as whoever is at the terminal reads it
 * @property {string} text — as much of it as was in view
 * @property {number} prompts — so many of the page's at most have gone since it was put by, as far as the commands tell (around)
 */

/**
 * How an agent keeps a draft.
 * @typedef {object} DraftKeeper
 * @property {(screen: string) => Promise<string | undefined>} put — the draft on this screen out of the box; the key that brings it
 *   back; none: the agent does not keep it, and it stands in the box as before
 * @property {(draft: KeptDraft) => Promise<boolean>} bringBack — into the empty box; false: not now, and after a later command it may
 * @property {(screen: string, draft: KeptDraft) => boolean} isBack — whether the box has it again, whoever brought it back
 * @property {(screen: string) => boolean | undefined} [isTaken] - of an agent that keeps one draft alone: whether there is one already;
 *   none: the screen does not tell
 */

/**
 * The stash of a session.
 * @typedef {ReturnType<ReturnType<typeof createStashes>['of']>} Stash
 * @typedef {AgentTerminal & { stash: Pick<Stash, 'makeRoom'> }} StashingTerminal — for a command of the page's that wants its box empty
 */

/** Whoever types at a draft rests for less, most of the time. */
const restMs = 2000;
/** A rest is waited for so long at most: the page gives the viewer twenty seconds for all of a command. */
const patienceMs = 12_000;

/**
 * What is known of a session's box, and of its stash.
 * @typedef {object} Known
 * @property {KeptDraft | undefined} draft — of somebody's, put by for a command
 * @property {boolean} hasUsersOwn — whether its user has one there, by the last look that told
 * @property {boolean} isCommanded — whether a command is under way
 * @property {boolean} isWaiting — whether that waits for a rest now
 * @property {{ text: string | undefined, since: number } | undefined} shown — what the box held at the last look, and since when, ms
 */

/** @returns {Known} */
const nothingKnown = () => ({ draft: undefined, hasUsersOwn: false, isCommanded: false, isWaiting: false, shown: undefined });

/**
 * What the page is told in the place of a question that waits for a draft to be out of the box: whoever reads it there may have it shown.
 * @param {string} asker — the agent, by name
 * @returns {import('./dialog-steps.js').TerminalDialog}
 */
export const questionBehindDraft = (asker) => ({
  lines: [`${asker} has a question. It waits behind the draft in the terminal’s box.`],
  options: [{ label: 'Show the question', detail: 'The draft goes back into the box once it is answered.', current: true, steps: [] }],
  ways: [],
});

/**
 * That question shown in the place of the box, the draft put by for it.
 * @param {StashingTerminal} terminal
 * @param {object} question
 * @param {(screen: string) => boolean} question.isWaiting — whether it is, still
 * @param {() => Promise<unknown>} [question.open] - by its keys, from the empty box: it opens by itself, unless told
 * @returns {Promise<import('../public/model/dialog.js').DialogReply>}
 */
export async function showQuestion(terminal, { isWaiting, open = async () => undefined }) {
  const screen = (await terminal.read()) ?? '';
  if (!isWaiting(screen)) return { ok: false, error: 'no-dialog' };
  const isOpen = (/** @type {string} */ now) => terminal.box.textIn(now) === undefined;
  // it may have the place of the box as soon as the draft is out
  if (!(await terminal.stash.makeRoom({ seen: screen })) && !isOpen((await terminal.read()) ?? '')) return { ok: false, error: 'box-not-empty' };
  await open();
  return (await settleOn(terminal, isOpen)) === undefined ? { ok: false, error: 'no-dialog' } : { ok: true };
}

/** The drafts out of the boxes of an agent's sessions. */
export function createStashes() {
  /** @type {Map<string, Known>} */
  const sessions = new Map();

  return {
    /**
     * @param {string} session
     * @param {AgentTerminal} terminal
     * @param {DraftKeeper} keeper
     */
    of(session, terminal, keeper) {
      const known = sessions.get(session) ?? nothingKnown();
      sessions.set(session, known);
      const { box } = terminal;

      /** Whether a draft is back in the box: the one put by, or one that its user had in the agent's stash. @param {string} screen */
      const isBack = (screen) => (known.draft === undefined ? known.hasUsersOwn && keeper.isTaken?.(screen) === false : keeper.isBack(screen, known.draft));
      /** What the screen does not tell of the user's own is as it was. @param {string} screen */
      const noteUsersOwn = (screen) => {
        if (known.draft === undefined) known.hasUsersOwn = keeper.isTaken?.(screen) ?? known.hasUsersOwn;
      };
      /** Whether there is no room for one more. What the screen does not tell may be known from before. @param {string} screen */
      const isTaken = (screen) => {
        if (keeper.isTaken === undefined) return false;
        return keeper.isTaken(screen) ?? (known.hasUsersOwn || (known.draft !== undefined && !isBack(screen)));
      };
      /** For how long the box holds the same by now, ms, as far as anybody has looked. @param {string} screen */
      const stillFor = (screen) => {
        const text = box.textIn(screen);
        if (known.shown === undefined || known.shown.text !== text) known.shown = { text, since: Date.now() };
        return Date.now() - known.shown.since;
      };
      /** The screen once nobody types at the draft, or that was waited for long enough. @param {string} seen — as it was looked at last */
      const onceStill = async (seen) => {
        const till = Date.now() + patienceMs;
        let screen = seen;
        // with the draft sent, or taken out, there is nothing to wait for. The looks are counted, too: a clock may be set back
        for (let look = 0; look < patienceMs / stepMs && holdsDraft(box, screen) && stillFor(screen) < restMs && Date.now() < till; look++) {
          known.isWaiting = true;
          await terminal.wait(stepMs);
          screen = (await terminal.read()) ?? '';
        }
        known.isWaiting = false;
        return screen;
      };

      return {
        /** The key that brings its draft back in the terminal, while it is out of the box. */
        keyBack: () => known.draft?.key,
        /** Whether the agent has a draft there, one of its user's own, too, as far as anybody has looked. */
        hasDraft: () => known.draft !== undefined || known.hasUsersOwn,
        /** Whether a command waits for whoever is typing at the draft. */
        isWaiting: () => known.isWaiting,
        /** Whether the box has a draft again: the agent brings it back as soon as something was sent, maybe. */
        isBack,
        /** Takes in what a look of the page's shows. One beside a command tells nothing: the command has the box. @param {string} screen */
        look(screen) {
          if (known.isCommanded) return;
          stillFor(screen);
          if (known.draft !== undefined && isBack(screen)) known.draft = undefined;
          noteUsersOwn(screen);
        },
        /**
         * Makes room in the box: a draft there goes into the stash.
         * @param {{ seen?: string | undefined, isUrgent?: boolean }} [how] - seen: the screen as it was looked at last; isUrgent: though
         *   somebody is typing at the draft
         * @returns {Promise<boolean>} — whether there is, as of the last look; false: the draft stands there still, or something else is
         *   in the way by now
         */
        async makeRoom({ seen, isUrgent = false } = {}) {
          const first = seen ?? (await terminal.read());
          if (first !== undefined) noteUsersOwn(first);
          if (first === undefined || !holdsDraft(box, first)) return true;
          const screen = isUrgent ? first : await onceStill(first);
          if (!holdsDraft(box, screen)) return isEmpty(box, screen);
          const key = isTaken(screen) ? undefined : await keeper.put(screen);
          if (key === undefined) return false;
          known.draft = { key, text: box.textIn(screen) ?? '', prompts: 0 };
          return isEmpty(box, (await terminal.read()) ?? '');
        },
        /**
         * A command, and after it the draft in the box again.
         * @template T
         * @param {() => Promise<T>} command
         * @param {{ sendsPrompt: boolean }} [how] - sendsPrompt: a prompt may go by it, and stand before the draft where Codex keeps both.
         *   None does, unless told
         * @returns {Promise<T>}
         */
        async around(command, { sendsPrompt } = { sendsPrompt: false }) {
          known.isCommanded = true;
          try {
            return await command();
          } finally {
            if (known.draft !== undefined) {
              if (sendsPrompt) known.draft.prompts += 1;
              if (await keeper.bringBack(known.draft)) known.draft = undefined;
            }
            known.isCommanded = false;
          }
        },
      };
    },
  };
}

/** Whether a draft is there: of one taller than the box the part in view may be blank. @param {PromptBox} box @param {string} screen */
function holdsDraft(box, screen) {
  return (box.textIn(screen) ?? '') !== '' || box.isCutAbove(screen);
}

/** Whether the box is there with nothing in it. @param {PromptBox} box @param {string} screen */
function isEmpty(box, screen) {
  return box.textIn(screen) === '' && !box.isCutAbove(screen);
}

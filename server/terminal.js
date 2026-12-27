// @ts-check
// A herdr pane's terminal in the page — a shell, nvim, another agent:
//   its screen with colours, read again and again while a page shows it, sent when it changes;
//   the keys the page's terminal produced, typed into it as they are: Enter as \r, an arrow as its escape sequence,
//   Ctrl+C as \x03 — herdr passes the text to the terminal untouched.
// herdr tells no cursor position, so the page hides the cursor. How the screen is read and the keys typed — herdr's
// socket, or its program — is the PaneIo given.

/**
 * @typedef {{ ok: true } | { ok: false, error: 'herdr-missing' | 'gone' }} Typed — gone: the pane closed, or what the keys were
 *   for is not in front there any more, or herdr does not answer
 * @typedef {Typed | { ok: false, error: 'overtaken' }} TypeOutcome — overtaken: later keys of the same terminal came before
 * @typedef {{ typist: string, turn: number }} KeysTurn — where keys stand among those typed in one terminal of a page;
 *   typist: that terminal, by a name of its own; turn: counted from 1
 * @typedef {{ ok: true, text: string } | { ok: false, missing: boolean }} ScreenRead — missing: herdr is not installed
 * @typedef {{ read: (pane: string) => Promise<ScreenRead>, type: (pane: string, text: string) => Promise<Typed>, inFront: (pane: string) => Promise<readonly number[]> }} PaneIo —
 *   inFront: the processes that have the pane's keys
 */

/** @typedef {ReturnType<typeof createTerminals>} Terminals */

/** How many of the terminals typed in last are known by the turn of their keys. */
const knownTypists = 200;
/** How long keys wait for what the page has under way in their pane: a prompt takes about as long, a side question minutes. */
const commandMs = 1000;

/**
 * @param {{ io: PaneIo, commands: Pick<import('./pane-turns.js').PaneTurns, 'isFree' | 'whenFree'>, quickMs: number, slowMs: number, quickForMs: number }} deps —
 *   commands: what the page has under way in the panes; the screen is read every quickMs for quickForMs after it changed or was
 *   typed into, every slowMs otherwise
 */
export function createTerminals({ io, commands, quickMs, slowMs, quickForMs }) {
  /** When each pane was typed into or changed last. */
  /** @type {Map<string, number>} */
  const lively = new Map();
  /** The keys waiting for a send to the pane to finish, and that send's outcome. */
  /** @type {Map<string, { waiting: string, flight: Promise<Typed> }>} */
  const outboxes = new Map();
  /** The streams of each pane waiting for their next read: keys typed into the pane wake them. */
  /** @type {Map<string, Set<() => void>>} */
  const sleepers = new Map();
  /** The turn of the last keys of each typist, the one that typed last at the end. @type {Map<string, number>} */
  const turns = new Map();

  /**
   * Keys take their turn, unless later ones of the same typist have come before. A page gives a request up when no answer
   * comes, and the request may come all the same, held up on the way, after what was typed since.
   * @param {KeysTurn} keys
   * @returns {boolean} — whether they are in time
   */
  const takeTurn = ({ typist, turn }) => {
    if (turn <= (turns.get(typist) ?? 0)) return false;
    turns.delete(typist);
    turns.set(typist, turn);
    for (const old of turns.keys()) {
      if (turns.size <= knownTypists) break;
      turns.delete(old);
    }
    return true;
  };

  /**
   * Waits ms — less if the signal is aborted, or keys are typed into the pane meanwhile.
   * @param {string} pane
   * @param {number} ms
   * @param {AbortSignal} signal
   * @returns {Promise<void>}
   */
  const pause = (pane, ms, signal) =>
    new Promise((resolve) => {
      const waiting = sleepers.get(pane) ?? new Set();
      sleepers.set(pane, waiting);
      const wake = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', wake);
        waiting.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      signal.addEventListener('abort', wake, { once: true });
      waiting.add(wake);
    });

  /**
   * Waits for a command of the page's to be over, for keys not to come into the middle of it: a prompt would have them before its
   * Enter.
   * @param {string} pane
   * @returns {Promise<boolean>} — whether the keys may go in: not where the command left something else in front, to which they
   *   would be other keys — the shell of an agent it ended
   */
  const isClearSoon = async (pane) => {
    const before = await io.inFront(pane);
    await commands.whenFree(pane, commandMs);
    const now = await io.inFront(pane);
    // what an agent runs comes and goes beside it; and herdr may not tell
    return before.length === 0 || before.some((pid) => now.includes(pid));
  };

  /**
   * Sends what waits in the pane's outbox until nothing does; keys typed meanwhile go with the next send. Each send
   * wakes the pane's streams: the screen with the keys in it is read at once.
   * @param {string} pane
   * @param {{ waiting: string }} outbox
   * @returns {Promise<Typed>}
   */
  const flush = async (pane, outbox) => {
    /** @type {Typed} */
    let outcome = { ok: true };
    while (outbox.waiting !== '' && outcome.ok) {
      const mayGoIn = commands.isFree(pane) || (await isClearSoon(pane));
      const text = outbox.waiting;
      outbox.waiting = '';
      outcome = mayGoIn ? await io.type(pane, text) : { ok: false, error: 'gone' };
      for (const wake of [...(sleepers.get(pane) ?? [])]) wake();
    }
    outboxes.delete(pane);
    return outcome;
  };

  return {
    /**
     * Sends the pane's screen whenever it changes, until the signal is aborted or the pane is gone.
     * @param {string} pane
     * @param {(event: 'screen' | 'gone', data: unknown) => void} send — screen: { text } with ANSI colours; gone:
     *   { missing } — whether herdr is not installed
     * @param {AbortSignal} signal
     */
    async stream(pane, send, signal) {
      /** @type {string | undefined} */
      let shown;
      while (!signal.aborted) {
        const screen = await io.read(pane);
        if (!screen.ok) {
          send('gone', { missing: screen.missing });
          return;
        }
        if (screen.text !== shown) {
          shown = screen.text;
          lively.set(pane, Date.now());
          send('screen', { text: screen.text });
        }
        const quick = Date.now() - (lively.get(pane) ?? 0) < quickForMs;
        await pause(pane, quick ? quickMs : slowMs, signal);
      }
    },
    /**
     * @param {string} pane
     * @param {string} data — what the page's terminal produced
     * @param {KeysTurn} [order] - as the page tells it; one loaded before it told that does not
     * @returns {Promise<TypeOutcome>} — of the send that took these keys
     */
    async type(pane, data, order) {
      if (order !== undefined && !takeTurn(order)) return { ok: false, error: 'overtaken' };
      lively.set(pane, Date.now());
      // a NUL cannot go in a program's arguments, and no terminal program needs it from the page
      const keys = data.replaceAll('\0', '');
      const pending = outboxes.get(pane);
      if (pending !== undefined) {
        pending.waiting += keys;
        return pending.flight;
      }
      // In the map before the send starts: the keys typed while it is on its way join this outbox.
      const outbox = { waiting: keys, flight: Promise.resolve(/** @type {Typed} */ ({ ok: true })) };
      outboxes.set(pane, outbox);
      outbox.flight = flush(pane, outbox);
      return outbox.flight;
    },
  };
}

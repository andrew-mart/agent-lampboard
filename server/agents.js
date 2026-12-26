// @ts-check

/**
 * An agent the viewer works with: what it alone can tell of itself and of its sessions.
 * @typedef {object} Agent
 * @property {(session: string) => Promise<boolean>} holds It tells whether it has a session open now.
 * @property {(session: string) => Promise<import('../public/model/session-status.js').SessionStatus | undefined>} [statusOf] It
 *   tells the model and the effort that a session is at, when no status line wrote them (session-status.js).
 * @property {(folder: string | undefined) => Promise<readonly import('./commands.js').SlashCommand[]>} commands It lists what
 *   "/" offers in a session of this folder.
 * @property {() => Promise<import('../public/model/usage.js').Usage | undefined>} usage It tells how much of its account is
 *   used, once that has been read.
 * @property {() => Promise<readonly (import('../public/model/codex-models.js').CodexChoice | import('../public/model/agy-models.js').AgyModel)[]>} [models]
 *   It lists the models to choose from in a session, with their efforts.
 *
 * @typedef {Readonly<Record<import('../public/model/composer.js').Agent, Agent>>} Agents
 */

export {};

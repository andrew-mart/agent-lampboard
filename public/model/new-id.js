// @ts-check

/**
 * An id for what is made on the page before the viewer hears of it: a note, a prompt, a picture sent up. The time and a
 * random tail: crypto.randomUUID is only there on https and on the viewer's own computer.
 * @returns {string}
 */
export function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

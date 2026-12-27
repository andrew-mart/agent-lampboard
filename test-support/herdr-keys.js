// The keys that herdr presses by name, as its program and its socket read them, from 0.7.4 to 0.9.5. One that it has no name for it
// refuses, and with it all that were to be pressed in the same call: Delete is such a key, and so are Insert, Home, End, Page Up
// and Page Down.

/** @typedef {import('../server/composer.js').RunHerdr} RunHerdr */

const modifiers = new Set(['ctrl', 'control', 'shift', 'alt', 'option', 'meta', 'cmd', 'command', 'super', 'hyper']);
const named = new Set([
  'enter', 'return', 'esc', 'escape', 'tab', 'space', 'backspace', 'bs', 'left', 'right', 'up', 'down',
  'minus', 'plus', 'comma', 'period', 'slash', 'backslash', 'quote', 'double_quote', 'double-quote', 'semicolon', 'colon', 'percent', 'ampersand', 'backtick',
]);

/** Whether herdr has a key by this name: "enter", "ctrl+c", "shift+left", "f5", a character. @param {string} name */
export function hasKey(name) {
  if (name === '+') return true;
  const [key = '', ...more] = name.split('+').map((part) => part.trim().toLowerCase()).filter((part) => !modifiers.has(part));
  return more.length === 0 && (named.has(key) || [...key].length === 1 || /^f\d{1,2}$/.test(key));
}

/**
 * What stands in herdr's place in a test, refusing the keys that herdr refuses.
 * @param {RunHerdr} run
 * @returns {RunHerdr}
 */
export function withKeysOfHerdr(run) {
  return async (args) => {
    const [subject, command, , ...keys] = args;
    const unknown = subject === 'pane' && command === 'send-keys' ? keys.find((key) => !hasKey(key)) : undefined;
    return unknown === undefined ? run(args) : { ok: false, error: `invalid_key: unsupported key ${unknown}`, missing: false };
  };
}

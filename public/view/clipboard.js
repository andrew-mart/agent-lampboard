// @ts-check
// What the clipboard holds, as the browser hands it to the page: a moment after it was asked for, or once it has asked its
// reader. Safari does so only once Paste is tapped in the bubble it shows by the button, a tap elsewhere refuses it.

/** How long the browser is waited for: its reader may pass over what it asks. */
const clipboardMs = 60_000;

/**
 * To be asked for at a press and not later: Safari and Firefox hand it over only right after one.
 * @returns {Promise<{ words: string | undefined, pictures: readonly File[] }>} — words: none where it holds none. Refused where the
 *   browser keeps it from the page, or does not hand it over within a minute
 */
export function readClipboard() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new DOMException('The clipboard did not come', 'TimeoutError')), clipboardMs);
    void handedOver()
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });
}

/** Its words, and the pictures in it — or its words alone, where the browser hands over no more. */
async function handedOver() {
  const { clipboard } = navigator;
  if (clipboard === undefined) throw new DOMException('A page that is not secure has no clipboard', 'NotSupportedError');
  if (typeof clipboard.read !== 'function') return { words: someOf(await clipboard.readText()), pictures: [] };
  /** @type {File[]} */
  const pictures = [];
  /** @type {string | undefined} */
  let words;
  for (const item of await clipboard.read()) {
    const picture = item.types.find((type) => type.startsWith('image/'));
    if (picture !== undefined) pictures.push(new File([await item.getType(picture)], `pasted.${picture.slice('image/'.length)}`, { type: picture }));
    else if (words === undefined && item.types.includes('text/plain')) words = someOf(await (await item.getType('text/plain')).text());
  }
  return { words, pictures };
}

/** @param {string} words */
const someOf = (words) => (words === '' ? undefined : words);

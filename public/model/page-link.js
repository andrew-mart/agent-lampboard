// @ts-check
// Links to files in an HTML page that the side panel shows. A browser opens no file:/// address from a page of the web, so the
// panel opens the file itself. As long as the page's scripts are off, the panel hears of the press in the page
// (../view/shown-file.js). With them on the page is out of its reach, and tells of the press by a script of the viewer's
// (server/page-link-script.js).
//
// Safari calls no listener in a page whose scripts are off, the viewer's own neither (WebKit, seen on 2026-12-28): there such
// a link opens only with the page's scripts on.
import { isRecord, text } from './narrow.js';

/**
 * Whether a link leads to a file: by a whole path or a file:/// address, or from the page's folder. Not to a place in the page
 * or an address on the web.
 *
 * The viewer sends this function to pages with scripts by its text, so it uses nothing from outside itself.
 * @param {{ address: string, host: string }} link — address: as it is written; host: of the address made whole, which is a
 *   site's if the page says that its addresses start from there (<base>)
 * @param {string} pageHost — the host that the page came from, the viewer's
 * @returns {boolean}
 */
export function leadsToFile({ address, host }, pageHost) {
  if (/^(?:file:|[a-z]:[\\/])/i.test(address)) return true;
  return !/^(?:$|[#?]|[a-z][a-z0-9+.-]*:)/i.test(address) && host === pageHost;
}

/**
 * The address that a page with scripts tells of, as a link to a file is pressed in it: { agentLampboard: 'file-link', address }.
 * None in any other message.
 * @param {unknown} message
 * @returns {string | undefined}
 */
export function pressedAddressTold(message) {
  return isRecord(message) && message.agentLampboard === 'file-link' ? text(message.address) : undefined;
}

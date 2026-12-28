// @ts-check
// The script that the viewer adds to an HTML page sent with its scripts on, which is out of the side panel's reach then. It
// tells the panel of each press on a link to a file, for the panel to open (public/model/page-link.js), and keeps the reader's
// place as the panel gives the page more room or less (public/view/keep-place.js). With the page's scripts off the panel does
// both from outside (public/view/page-presses.js, shown-file.js). Plain ASCII, as the script for the page's scroll
// (file-views/server: scrollBridge) is: the page may be in any encoding.
import { leadsToFile } from '../public/model/page-link.js';

// loaded by its address: it is of a page, with a browser's types, and the server is to have none of them
/** @type {{ keepPlace: () => unknown }} */
const { keepPlace } = await import(String(new URL('../public/view/keep-place.js', import.meta.url)));

export const pageScript = `<script>
(function () {
  if (window.parent === window) return;
  (${keepPlace})(window);
  ${leadsToFile}
  window.addEventListener('click', function (event) {
    var link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (event.defaultPrevented || !(link instanceof HTMLAnchorElement)) return;
    var address = link.getAttribute('href').trim();
    if (!leadsToFile({ address: address, host: link.host }, location.host)) return;
    event.preventDefault();
    window.parent.postMessage({ agentLampboard: 'file-link', address: address }, '*');
  });
})();
</script>
`;

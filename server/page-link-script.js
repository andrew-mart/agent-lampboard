// @ts-check
// The script that the viewer adds to an HTML page sent with its scripts on: it tells the side panel of each press on a link
// to a file, for the panel to open (public/model/page-link.js). With its scripts off the panel does the same from outside
// (pressedFileAddress in public/view/file-links.js). Plain ASCII, as the script for the page's scroll (file-views/server:
// scrollBridge) is: the page may be in any encoding.
import { leadsToFile } from '../public/model/page-link.js';

export const pageLinkScript = `<script>
(function () {
  if (window.parent === window) return;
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

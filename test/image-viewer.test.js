import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
// The icons are drawn when their module loads: the DOM is set up before it.
Object.assign(globalThis, { window, document: window.document });
const { inlineImage, showPicturesPressed } = await import('../public/view/picture.js');
const { pageAround } = await import('../test-support/around-view.js');
const page = pageAround(window);
showPicturesPressed(page.overlays);
beforeEach(() => window.document.body.replaceChildren());

const url = '/api/image?session=3f2c9a50-1111-4222-8333-944455556666&at=120&n=0';

/** A picture in the feed, as a prompt with an attached screenshot shows it. */
function pictureInFeed() {
  const picture = inlineImage({ url });
  window.document.body.append(picture);
  return picture;
}

/** The viewer over the page, if it is open. */
const viewer = () => window.document.querySelector('.image-viewer');

// A picture in the feed is a thumbnail: a click shows it over the whole page, a click on it there shows it at its own
// size, and a click beside it closes the view
test('inlineImage_Should_OpenPictureOverPage_ShowItsOwnSizeOnClick_And_CloseOnClickBeside', () => {
  pictureInFeed().click();
  const shown = viewer()?.querySelector('img')?.src;
  page.press(viewer()?.querySelector('img'));
  const ownSize = viewer()?.classList.contains('own-size');
  page.press(viewer());

  assert.deepEqual({ shown, ownSize, open: viewer() !== null }, { shown: `http://localhost${url}`, ownSize: true, open: false });
});

test('A picture of the page\'s own, an agent\'s mark, shows nothing at a press', () => {
  const mark = window.document.createElement('img');
  mark.src = '/assets/mark.svg';
  window.document.body.append(mark);

  page.press(mark);

  assert.equal(viewer(), null);
});

// Esc closes the picture alone, wherever the focus went meanwhile: the page's own Esc — closing the file panel or a
// drawer, stopping the agent — waits for the next one. The focus goes back where it was
test('inlineImage_Should_ClosePictureWithEscape_WithThePageLeftAsItIs', () => {
  const box = window.document.createElement('textarea');
  window.document.body.append(box);
  const picture = pictureInFeed();

  box.focus();
  picture.click();
  const opened = window.document.activeElement === viewer()?.querySelector('.image-viewer-close');
  page.escape();
  const closed = { open: viewer() !== null, focus: window.document.activeElement === box };
  picture.click();
  box.focus();
  page.escape();

  assert.deepEqual({ opened, closed, again: viewer() !== null, agentStopped: page.agentStopped() }, { opened: true, closed: { open: false, focus: true }, again: false, agentStopped: 0 });
});

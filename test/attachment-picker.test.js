import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
// the icons are drawn as their module loads: the DOM is set up first
Object.assign(globalThis, { window, document: window.document });
const { createAttachmentPicker } = await import('../public/view/attachment-picker.js');
const { showPicturesPressed } = await import('../public/view/picture.js');
const { pageAround } = await import('../test-support/around-view.js');

// A picture attached in the box shows larger at a press on its thumbnail — over the whole page, as a picture in the feed
// does — and × closes it, the picture still attached
test('attachmentPicker_Should_ShowPictureOverPage_AtPressOnItsThumbnail', (t) => {
  const made = URL.createObjectURL;
  URL.createObjectURL = () => 'blob:shop/screenshot-1';
  t.after(() => {
    URL.createObjectURL = made;
  });
  const picker = createAttachmentPicker({
    kept: { images: [{ mediaType: 'image/png', blob: new window.Blob(['png bytes'], { type: 'image/png' }), uploaded: undefined, partial: undefined }], keep: () => undefined },
    onChange: () => undefined,
    onError: () => undefined,
  });
  window.document.body.replaceChildren(picker.list);
  showPicturesPressed(pageAround(window).overlays);
  const thumbnail = picker.list.querySelector('.attachment img');
  assert.ok(thumbnail instanceof window.HTMLImageElement);

  thumbnail.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const shown = window.document.querySelector('.image-viewer img')?.getAttribute('src');
  window.document.querySelector('.image-viewer-close')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { shown, closed: window.document.querySelector('.image-viewer') === null, attached: picker.images().length },
    { shown: 'blob:shop/screenshot-1', closed: true, attached: 1 },
  );
});

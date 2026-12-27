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
  const picker = createAttachmentPicker({ add: () => undefined, remove: () => undefined });
  picker.show([{ mediaType: 'image/png', blob: new window.Blob(['png bytes'], { type: 'image/png' }), uploaded: undefined, partial: undefined }], { isLocked: false });
  window.document.body.replaceChildren(picker.list);
  showPicturesPressed(pageAround(window).overlays);
  const thumbnail = picker.list.querySelector('.attachment img');
  assert.ok(thumbnail instanceof window.HTMLImageElement);

  thumbnail.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const shown = window.document.querySelector('.image-viewer img')?.getAttribute('src');
  window.document.querySelector('.image-viewer-close')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

  assert.deepEqual(
    { shown, closed: window.document.querySelector('.image-viewer') === null, attached: picker.list.querySelectorAll('.attachment').length },
    { shown: 'blob:shop/screenshot-1', closed: true, attached: 1 },
  );
});

test('Files picked are attached, and the same can be picked again; the thumbnails tell which are uploaded, and give their pictures back once gone', (t) => {
  /** @type {string[]} */
  const letGo = [];
  const [make, revoke] = [URL.createObjectURL, URL.revokeObjectURL];
  let made = 0;
  Object.assign(URL, { createObjectURL: () => `blob:shop/${(made += 1)}`, revokeObjectURL: (/** @type {string} */ address) => letGo.push(address) });
  t.after(() => Object.assign(URL, { createObjectURL: make, revokeObjectURL: revoke }));
  /** @type {unknown[]} */
  const added = [];
  const picker = createAttachmentPicker({ add: (files) => added.push(files), remove: () => undefined });
  const [first, second] = ['one', 'two'].map((name) => ({ mediaType: 'image/png', blob: new window.Blob([name], { type: 'image/png' }), uploaded: undefined }));
  assert.ok(first && second);
  let isPickerOpen = false;
  picker.input.addEventListener('click', () => (isPickerOpen = true));
  // a browser says nothing of a file picked a second time while the field has it still
  let isEmptied = false;
  Object.defineProperty(picker.input, 'value', { set: (value) => (isEmptied = value === ''), configurable: true });

  picker.button.click();
  Object.defineProperty(picker.input, 'files', { value: [first.blob], configurable: true });
  picker.input.dispatchEvent(new window.Event('change'));
  picker.show([first, second], { isLocked: false });
  const before = [picker.list.hidden, picker.list.classList.contains('locked')];
  picker.show([{ ...first, uploaded: 'one.png' }, second], { isLocked: true });
  const marked = [...picker.list.querySelectorAll('.attachment')].map((tile) => tile.classList.contains('uploaded'));
  const going = [picker.list.hidden, picker.list.classList.contains('locked'), made];
  picker.show([second], { isLocked: false });
  const oneGone = [...letGo];
  picker.show([], { isLocked: false });

  assert.deepEqual([isPickerOpen, added, isEmptied], [true, [[first.blob]], true]);
  assert.deepEqual([before, marked, going], [[false, false], [true, false], [false, true, 2]]);
  assert.deepEqual([oneGone, letGo, picker.list.hidden], [['blob:shop/1'], ['blob:shop/1', 'blob:shop/2'], true]);
});

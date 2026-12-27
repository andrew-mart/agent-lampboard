// @ts-check
// Pictures attached in the prompt box: picked from files or the camera, pasted or dropped; shown as thumbnails until sent.
// One pressed is shown larger over the whole page, as a picture in the feed is (picture.js).
import { arrange, h } from './dom.js';
import { icon } from './icons.js';

/** @typedef {import('../model/box-state.js').AttachedImage} AttachedImage */

/**
 * @param {{ add: (files: readonly File[]) => void, remove: (image: AttachedImage) => void }} box
 */
export function createAttachmentPicker({ add, remove }) {
  const input = h('input', { attrs: { type: 'file', accept: 'image/*', multiple: '', hidden: '' } });
  const button = h('button', { className: 'composer-attach', title: 'Attach images', attrs: { type: 'button', 'aria-label': 'Attach images' } }, [icon('attach')]);
  const list = h('div', { className: 'composer-attachments', attrs: { hidden: '' } });
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    add([...(input.files ?? [])]);
    input.value = '';
  });

  /**
   * The thumbnails, by the bytes of their pictures: a picture is another object each time more of it is uploaded.
   * @type {Map<Blob, { tile: HTMLElement, removal: HTMLButtonElement, url: string }>}
   */
  const thumbnails = new Map();
  /** @param {AttachedImage} image */
  const thumbnailOf = (image) => {
    const known = thumbnails.get(image.blob);
    if (known !== undefined) return known;
    const url = URL.createObjectURL(image.blob);
    const preview = h('img', { title: 'Show it larger', attrs: { alt: '', src: url } });
    const removal = h('button', { className: 'attachment-remove', title: 'Remove', attrs: { type: 'button', 'aria-label': 'Remove image' } }, [icon('cross')]);
    removal.addEventListener('click', () => remove(image));
    const made = { tile: h('div', { className: 'attachment' }, [preview, removal]), removal, url };
    thumbnails.set(image.blob, made);
    return made;
  };
  /** @param {ReadonlySet<Blob>} kept */
  const letGoOfAllBut = (kept) => {
    for (const [blob, { url }] of thumbnails) {
      if (kept.has(blob)) continue;
      URL.revokeObjectURL(url);
      thumbnails.delete(blob);
    }
  };

  return {
    button,
    list,
    input,
    /** @param {readonly AttachedImage[]} images @param {{ isLocked: boolean }} how — isLocked: on their way, none is removed */
    show(images, { isLocked }) {
      letGoOfAllBut(new Set(images.map(({ blob }) => blob)));
      const tiles = images.map((image) => {
        const { tile, removal } = thumbnailOf(image);
        tile.classList.toggle('uploaded', image.uploaded !== undefined);
        removal.disabled = isLocked;
        return tile;
      });
      list.classList.toggle('locked', isLocked);
      list.hidden = tiles.length === 0;
      arrange(list, tiles);
    },
    dispose: () => letGoOfAllBut(new Set()),
  };
}

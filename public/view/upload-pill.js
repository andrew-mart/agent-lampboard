// @ts-check
// The pictures of a prompt read or going up, in the box's row of buttons in the phrases' place — the box keeps its height:
// a pill that fills as they go, what it says over the fill.
import { uploadProgressText } from '../model/image-upload.js';
import { h } from './dom.js';
import { icon } from './icons.js';

/** @param {{ cancel: () => void }} actions — cancel: the upload given up */
export function createUploadPill({ cancel }) {
  const label = h('span', { className: 'composer-upload-label' });
  const cancelTitle = 'Cancel the upload';
  const cancelButton = h('button', { className: 'composer-upload-cancel', title: cancelTitle, attrs: { type: 'button', 'aria-label': cancelTitle } }, [icon('cross')]);
  const bar = h('progress', { className: 'composer-upload-bar', attrs: { max: '100', value: '0' } });
  const element = h(
    'div',
    { className: 'composer-upload', title: 'Uploading the images', attrs: { hidden: '', role: 'status', 'aria-live': 'polite' } },
    [bar, icon('upload'), label, cancelButton],
  );
  cancelButton.addEventListener('click', cancel);
  return {
    element,
    /**
     * @param {object} box
     * @param {{ done: number, total: number } | undefined} box.reading — the pictures picked and not read yet
     * @param {{ upload: import('../model/image-upload.js').UploadProgress | undefined } | undefined} box.sending — a prompt on its
     *   way, its pictures going up before it
     */
    show({ reading, sending }) {
      const upload = sending?.upload;
      // one picture is read in a moment: nothing to say of it
      const isRead = sending === undefined && reading !== undefined && reading.total > 1;
      element.hidden = upload === undefined && !isRead;
      cancelButton.hidden = upload === undefined;
      if (upload !== undefined) {
        label.textContent = uploadProgressText(upload);
        bar.value = upload.percent;
      } else if (isRead) {
        label.textContent = `Preparing ${reading.done} of ${reading.total}`;
        bar.value = Math.round((reading.done / reading.total) * 100);
      }
    },
  };
}
